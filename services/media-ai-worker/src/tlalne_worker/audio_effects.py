"""
Efectos de audio del panel Efectos.

Cada clip con efectos se procesa una vez y queda en un archivo: el monitor lo reproduce y la exportación lo usa
tal cual, así que suenan igual. `audio_effects.txt` tiene los nombres y ajustes; aquí está cómo suena cada uno:
filtros de FFmpeg, o funciones de NumPy para lo que FFmpeg no trae (reverberaciones y cancelar reverberación).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .media import CACHE_DIR, find_binary
from .models import EffectEntry, ExportRequest
from .shaders import Shader, load

RATE = 48000
AUDIO_FX_DIR = CACHE_DIR / "audio-fx"
MAX_CACHE_BYTES = 6 * 1024**3
# Cambiarlo cuando un efecto suene distinto, para no reusar archivos viejos.
VERSION = 2

Params = dict[str, Any]


@dataclass(frozen=True)
class Measured:
    """Cadena de filtros que depende de lo que se oye en el clip."""

    chain: Callable[[np.ndarray], str]


# Un paso es una cadena de filtros (con [in], [out] y @ si tiene ramas) o una función sobre las muestras.
Step = str | Measured | Callable[[np.ndarray, np.ndarray], None]


@lru_cache(maxsize=None)
def audio_effects() -> dict[str, Shader]:
    return load(Path(__file__).with_name("audio_effects.txt"))


def _db(v: float) -> float:
    return 10 ** (v / 20)


def _pan(ll: float, lr: float, rl: float, rr: float) -> str:
    return f"pan=stereo|c0={ll:.5f}*c0{lr:+.5f}*c1|c1={rl:.5f}*c0{rr:+.5f}*c1"


def _eq(f: float, q: float, g: float) -> str:
    return f"equalizer=f={f:.2f}:t=q:w={q:.3f}:g={g:.2f}" if abs(g) > 0.01 else "anull"


def _limit(ceiling_db: float, release: float = 50) -> str:
    return f"alimiter=limit={max(0.0625, _db(ceiling_db)):.5f}:attack=2:release={release:.1f}:level=disabled:latency=1"


def _mix(chain: str, dry: float, wet: float) -> str:
    """Suma el sonido original y el que sale de `chain`."""
    return (
        f"[in]asplit=2[d@][w@];[d@]volume={dry:.5f}[e@];[w@]{chain},volume={wet:.5f}[f@];"
        "[e@][f@]amix=inputs=2:duration=first:normalize=0[out]"
    )


def _bands(cuts: list[float], chains: list[str], order: str = "4th") -> str:
    """Separa por frecuencias, pasa cada zona por su cadena y las vuelve a sumar."""
    n = len(chains)
    split = "".join(f"[b{i}@]" for i in range(n))
    return ";".join([
        f"[in]acrossover=split={' '.join(f'{c:.1f}' for c in cuts)}:order={order}{split}",
        *(f"[b{i}@]{c}[c{i}@]" for i, c in enumerate(chains)),
        "".join(f"[c{i}@]" for i in range(n)) + f"amix=inputs={n}:duration=first:normalize=0[out]",
    ])  # fmt: skip


def _comp(threshold: float, ratio: float, attack: float, release: float, makeup: float = 0, knee: float = 2.8) -> str:
    return (
        f"acompressor=threshold={max(0.00098, _db(threshold)):.6f}:ratio={ratio:.2f}:attack={attack:.2f}:release={release:.2f}"
        f":knee={knee},volume={_db(makeup):.5f}"
    )


def _echoes(delay_ms: float, feedback: float) -> str:
    """Solo las repeticiones, sin el sonido original, hasta que dejan de oírse."""
    n = 1 if feedback < 0.01 else min(90, math.ceil(math.log(0.005) / math.log(feedback)) + 1)
    times = "|".join(f"{min(90000, delay_ms * (i + 1)):.1f}" for i in range(n))
    levels = "|".join(f"{max(feedback**i, 1e-4):.5f}" for i in range(n))
    return f"aecho=0:1:{times}:{levels}"


def _sections(kind: int, order: int, ripple: float) -> list[complex]:
    """Polos de un paso bajo analógico con el corte en 1 rad/s."""
    k = np.arange(1, order + 1)
    ring = np.exp(1j * np.pi * (2 * k + order - 1) / (2 * order))
    if kind == 1:
        mu = math.asinh(1 / math.sqrt(10 ** (ripple / 10) - 1)) / order
        return list(math.sinh(mu) * ring.real + 1j * math.cosh(mu) * ring.imag)
    if kind == 2:
        coefs = [math.factorial(2 * order - i) / (2 ** (order - i) * math.factorial(i) * math.factorial(order - i)) for i in range(order, -1, -1)]
        poles = np.roots(coefs)
        # Se busca dónde cae a -3 dB para que el corte signifique lo mismo que en los demás.
        lo, hi = 0.1, 20.0
        for _ in range(60):
            mid = (lo + hi) / 2
            loss = abs(np.prod(-poles) / np.prod(1j * mid - poles))
            lo, hi = (mid, hi) if loss > math.sqrt(0.5) else (lo, mid)
        return list(poles / lo)
    return list(ring)


def _cascade(kind: int, high: bool, order: int, freq: float, ripple: float) -> str:
    w = math.tan(math.pi * min(freq, RATE * 0.49) / RATE)
    out = []
    for p in _sections(kind, order, ripple):
        if p.imag < -1e-9:
            continue
        # s → s/w para paso bajo y s → w/s para paso alto, y de ahí a digital con la transformación bilineal.
        if abs(p.imag) < 1e-9:
            a, c = (1.0, -p.real * w) if not high else (-p.real, w)
            b = [c, c, 0] if not high else [-p.real, p.real, 0]
            coefs = [*b, a + c, c - a, 0]
        else:
            m, r = abs(p) ** 2, -2 * p.real
            a2, a1, a0 = (1.0, r * w, m * w * w) if not high else (m, r * w, w * w)
            b = [a0, 2 * a0, a0] if not high else [a2, -2 * a2, a2]
            coefs = [*b, a2 + a1 + a0, 2 * (a0 - a2), a2 - a1 + a0]
        out.append("biquad=" + ":".join(f"{n}={v / coefs[3]:.12g}" for n, v in zip(("b0", "b1", "b2", "a0", "a1", "a2"), coefs)))
    # Con orden par, Chebyshev empieza en el fondo de la ondulación.
    return ",".join(out) + (f",volume={_db(-ripple):.6f}" if kind == 1 and order % 2 == 0 else "")


# --- Reverberaciones -------------------------------------------------------------------------------------------

# Caída de graves y agudos en segundos, primeros rebotes, cuánto se abren en el tiempo (s) y banda que pasa (Hz).
SPACES = [
    (0.45, 0.25, 0.8, 0.02, 60, 14000),
    (0.9, 0.5, 0.7, 0.035, 60, 12000),
    (2.2, 1.2, 0.5, 0.07, 40, 12000),
    (6.0, 2.4, 0.3, 0.11, 30, 9000),
    (1.8, 1.9, 0.0, 0.005, 150, 18000),
    (0.9, 0.9, 0.9, 0.012, 120, 18000),
    (3.2, 1.0, 0.6, 0.09, 40, 7000),
    (0.05, 0.04, 0.6, 0.003, 400, 3200),
]


def _impulse(low_s: float, high_s: float, early: float, gap: float, band: tuple[float, float], width: float, diffusion: float = 1, predelay: float = 0) -> np.ndarray:
    """Respuesta de un espacio: rebotes sueltos al principio y ruido que se apaga, más rápido en los agudos."""
    rng = np.random.default_rng(7)
    n = int(RATE * min(12.0, max(low_s, high_s) * 1.1 + gap)) + 64
    t = np.arange(n) / RATE
    noise = np.fft.rfft(rng.standard_normal((n, 2)), axis=0)
    f = np.fft.rfftfreq(n, 1 / RATE)
    out = np.zeros((n, 2))
    edges = [0, 250, 500, 1000, 2000, 4000, 8000, RATE]
    for i, (a, b) in enumerate(zip(edges, edges[1:])):
        decay = max(0.02, low_s + (high_s - low_s) * i / (len(edges) - 2))
        out += np.fft.irfft(noise * ((f >= a) & (f < b))[:, None], n, axis=0) * np.exp(-6.91 * t / decay)[:, None]
    # La cola entra poco a poco; con poca difusión queda llena de huecos.
    out *= np.minimum(1, t / max(gap, 1e-4))[:, None] ** 0.5
    if diffusion < 1:
        out *= np.where(rng.random((n, 1)) < 0.02 + 0.98 * diffusion**2, 1, 0)
    tail = math.sqrt((out**2).sum() / 2) or 1
    out *= math.sqrt(max(0.0, 1 - early * 0.5)) / tail
    for i in range(12):
        at = int(RATE * gap * (0.25 + 2.2 * (i + rng.random()) / 12))
        if early > 0 and at < n:
            side = rng.uniform(-0.8, 0.8)
            out[at] += early * 0.42 * 0.86**i * np.array([1 - side, 1 + side]) * (1 if i % 2 else -1)
    spectrum = np.fft.rfft(out, axis=0)
    f = np.maximum(np.fft.rfftfreq(n, 1 / RATE), 1)
    spectrum *= (1 / np.sqrt(1 + (band[0] / f) ** 4) / np.sqrt(1 + (f / band[1]) ** 4))[:, None]
    out = np.fft.irfft(spectrum, n, axis=0)
    mid = out.mean(1, keepdims=True)
    out = mid + (out - mid) * width
    return np.concatenate([np.zeros((int(RATE * predelay), 2)), out])


def _convolve(ir: np.ndarray, dry: float, wet: float, center: float = 0) -> Step:
    def run(x: np.ndarray, y: np.ndarray) -> None:
        m = len(ir)
        size = 1 << max(16, (m * 2 - 1).bit_length())
        block = size - m + 1
        spectrum = np.fft.rfft(ir, size, axis=0)
        carry = np.zeros((m - 1, 2))
        for at in range(0, len(x), block):
            part = np.asarray(x[at : at + block], np.float64)
            source = part.mean(1, keepdims=True) * (1 - center) * 0.5 + part * (1 - (1 - center) * 0.5)
            full = np.fft.irfft(np.fft.rfft(source, size, axis=0) * spectrum, size, axis=0)
            full[: m - 1] += carry
            y[at : at + len(part)] = part * dry + full[: len(part)] * wet
            carry = full[len(part) : len(part) + m - 1].copy()

    return run


def _space(p: Params, size: float = 1, low: float = 0, high: float = 0, center: float = 0) -> Step:
    lo, hi, early, gap, a, b = SPACES[int(p["space"])]
    ir = _impulse(lo * size * (1 - 0.8 * low), hi * size * (1 - 0.8 * high), early, gap * size, (a, b * (1 - 0.7 * high)), p["width"], predelay=p["predelay"] / 1000)
    return _convolve(ir, 1 - p["mix"], 1.6 * p["mix"] * _db(p.get("gain", 0)), center)


def _dereverb(amount: float, tail: float) -> Step:
    """Resta, en cada frecuencia, la energía que debería quedar de lo que sonó hace un momento."""
    size, hop = 2048, 512
    window = np.sqrt(np.hanning(size + 1)[:-1])
    late = 5  # cuadros: unos 50 ms, lo que tarda el sonido directo en convertirse en cola
    fade = math.exp(-2 * 6.91 / tail * late * hop / RATE)

    def run(x: np.ndarray, y: np.ndarray) -> None:
        pad = size
        total = len(x) + 2 * pad
        past = np.zeros((late, size // 2 + 1, 2))
        smooth = np.zeros((size // 2 + 1, 2))
        gain = np.ones((size // 2 + 1, 2))
        out = np.zeros((size, 2))
        for i, at in enumerate(range(0, total - size, hop)):
            a, b = at - pad, at - pad + size
            frame = np.zeros((size, 2))
            lo, hi = max(a, 0), min(b, len(x))
            if hi > lo:
                frame[lo - a : hi - a] = x[lo:hi]
            spectrum = np.fft.rfft(frame * window[:, None], axis=0)
            power = np.abs(spectrum) ** 2
            smooth = 0.6 * smooth + 0.4 * power
            expected = fade * past[i % late]
            past[i % late] = smooth
            wanted = np.maximum(1 - amount * np.sqrt(np.minimum(1, 1.5 * expected / (power + 1e-12))), 1 - 0.95 * amount)
            gain = np.maximum(wanted, 0.5 * gain + 0.5 * wanted)
            out += np.fft.irfft(spectrum * gain, axis=0) * window[:, None] * 0.5
            lo, hi = max(a, 0), min(a + hop, len(x))
            if hi > lo:
                y[lo:hi] = out[lo - a : hi - a]
            out = np.concatenate([out[hop:], np.zeros((hop, 2))])

    return run


# --- Cadenas ---------------------------------------------------------------------------------------------------


@lru_cache(maxsize=None)
def _latency(chain: str) -> int:
    """Muestras que un filtro retrasa el sonido. Cambia según la versión de FFmpeg, así que se mide."""
    noise = np.random.default_rng(1).standard_normal((RATE // 2, 2)).astype(np.float32) * 0.1
    raw = ["-f", "f32le", "-ar", str(RATE), "-ac", "2"]
    cmd = [find_binary("ffmpeg") or "ffmpeg", "-v", "error", *raw, "-i", "-", "-af", chain, *raw, "-"]
    heard = np.frombuffer(subprocess.run(cmd, input=noise.tobytes(), capture_output=True, check=True).stdout, np.float32).reshape(-1, 2)
    size = 1 << 17
    match = np.fft.irfft(np.fft.rfft(heard[:, 0], size) * np.conj(np.fft.rfft(noise[:, 0], size)), size)
    at = int(np.argmax(np.abs(match)))
    return at if at < RATE // 4 else 0


def aligned(chain: str, probe: str) -> str:
    """La cadena sin su retraso. `probe` es la misma cadena con ajustes que dejan pasar el sonido casi igual."""
    n = _latency(probe)
    return f"apad=pad_len={n},{chain},asetpts=N/SR/TB,atrim=start_sample={n},asetpts=N/SR/TB" if n else chain


def denoise(amount: float, floor: float) -> str:
    return aligned(f"afftdn=nr={max(0.01, amount):.2f}:nf={min(-20, max(-80, floor)):.1f}", "afftdn=nr=0.01:nf=-80")


def _noise_floor(x: np.ndarray) -> float:
    """Nivel en dB de los momentos más callados del clip, sin contar el silencio absoluto."""
    step = RATE // 20
    levels = np.array([np.sqrt(np.mean(np.square(x[i : i + step], dtype=np.float64))) for i in range(0, max(1, len(x) - step), step)])
    levels = levels[levels > 1e-5]
    return 20 * math.log10(np.percentile(levels, 5)) if len(levels) else -80.0


def _graphic(p: Params) -> str:
    bands = [(float(k[1:].replace("_", ".")), v) for k, v in p.items() if k[0] == "b"]
    q = {10: 1.41, 20: 2.87, 30: 4.32}[len(bands)]
    return ",".join([*(_eq(f, q, g) for f, g in bands), f"volume={_db(p['master']):.5f}"])


def _parametric(p: Params) -> str:
    return ",".join([
        f"highpass=f={p['hp']}" if p["hpOn"] else "anull",
        f"lowshelf=f={p['lsf']}:t=q:w=0.707:g={p['lsg']}",
        *(_eq(p[f"f{i}"], p[f"q{i}"], p[f"g{i}"]) for i in range(1, 6)),
        f"highshelf=f={p['hsf']}:t=q:w=0.707:g={p['hsg']}",
        f"lowpass=f={p['lp']}" if p["lpOn"] else "anull",
        f"volume={_db(p['master']):.5f}",
    ])  # fmt: skip


def _fft_filter(p: Params) -> str:
    points = [(int(k[1:]), v) for k, v in p.items()]
    points = [(20, points[0][1]), *points, (22000, points[-1][1])]
    entries = ";".join(f"entry({f},{g:.1f})" for f, g in points)
    return aligned(f"firequalizer=gain_entry='{entries}':delay=0.05", "firequalizer=gain_entry='entry(0,0)':delay=0.05")


def _scientific(p: Params) -> str:
    kind, mode, order = int(p["kind"]), int(p["mode"]), int(p["order"])
    lo, hi = sorted((p["cutoff"], p["high"]))
    gain = f",volume={_db(p['gain']):.5f}"
    low, high = (lambda f: _cascade(kind, False, order, f, p["ripple"])), (lambda f: _cascade(kind, True, order, f, p["ripple"]))
    if mode < 2:
        return (high if mode else low)(p["cutoff"]) + gain
    if mode == 2:
        return f"{high(lo)},{low(hi)}{gain}"
    return f"[in]asplit=2[a@][b@];[a@]{low(lo)}[c@];[b@]{high(hi)}[d@];[c@][d@]amix=inputs=2:duration=first:normalize=0{gain}[out]"


def _dynamics(p: Params) -> str:
    chain = ["anull"]
    if p["gate"]:
        chain.append(f"agate=threshold={_db(p['gateThreshold']):.6f}:ratio=200:range=0:attack=2:release={p['gateRelease']}:knee=1.5")
    if p["expand"]:
        chain.append(f"agate=threshold={_db(p['expandThreshold']):.6f}:ratio={p['expandRatio']}:range=0.01:attack=5:release=150:knee=2.8")
    if p["comp"]:
        chain.append(_comp(p["compThreshold"], p["compRatio"], 10, 150, p["makeup"]))
    if p["limit"]:
        chain.append(_limit(p["ceiling"]))
    return ",".join(chain)


def _curve(p: Params) -> str:
    low, high = p["low"], max(p["high"], p["low"] + 1)
    floor = low + (-100 - low) * p["lowRatio"]
    top = high - high / p["highRatio"]
    return (
        f"compand=attacks={p['attack'] / 1000}:decays={p['release'] / 1000}:soft-knee=4"
        f":points=-100/{max(-300, floor):.2f}|{low}/{low}|{high}/{high}|0/{top:.2f},volume={_db(p['makeup']):.5f}"
    )


def _analog(p: Params) -> str:
    mode, trash = int(p["mode"]), p["trash"]
    chain = [_echoes(p["delay"], p["feedback"]), f"lowpass=f={600 + 13000 * (1 - trash) ** 2:.0f}", f"highpass=f={60 + 240 * trash:.0f}"]
    if mode < 2:
        chain.append(f"vibrato=f=0.8:d={0.02 + 0.12 * trash:.3f}")
    if mode > 0:
        drive = 1 + 5 * trash
        chain.append(f"volume={drive:.3f},asoftclip=type={'tanh' if mode == 1 else 'atan'},volume={1 / math.sqrt(drive):.3f}")
    chain.append(f"adelay=0|{max(0.03, 25 * p['spread']):.2f}")
    return _mix(",".join(chain), p["dry"], p["wet"])


def _multitap(p: Params) -> str:
    taps = [
        f"[t{i}@]adelay={p[f'd{i}']}|{p[f'd{i}']},{_pan(.5, .5, .5, .5)},{_pan(min(1, 1 - p[f'p{i}']) * p[f'l{i}'], 0, 0, min(1, 1 + p[f'p{i}']) * p[f'l{i}'])}[u{i}@]"
        for i in range(1, 5)
    ]
    return ";".join(["[in]asplit=5[t0@][t1@][t2@][t3@][t4@]", *taps, "[t0@][u1@][u2@][u3@][u4@]amix=inputs=5:duration=first:normalize=0[out]"])


def _chorus(p: Params) -> str:
    level = 0.2 + 0.7 * p["intensity"]
    if p["mode"] >= 1:
        return _mix(f"flanger=delay=1:depth={0.5 + 6 * p['width']:.2f}:regen={60 * p['intensity']:.1f}:width=100:speed={p['speed']}", 1 - 0.5 * level, level)
    voices = [(23, 0.9), (31, 1.0), (41, 1.13)]
    join = lambda values: "|".join(f"{v:.3f}" for v in values)  # noqa: E731
    chain = f"chorus=0.0001:1:{join(d for d, _ in voices)}:{join([0.55] * 3)}:{join(p['speed'] * k for _, k in voices)}:{join([0.5 + 5 * p['width']] * 3)}"
    return _mix(f"{chain},{_pan(1, -0.25 * p['width'], -0.25 * p['width'], 1)}", 1 - 0.3 * level, level)


def _hum(p: Params) -> str:
    return ",".join(
        _eq(p["frequency"] * n, p["q"], -p["reduction"] * (1 - p["slope"]) ** (n - 1)) for n in range(1, int(p["harmonics"]) + 1) if p["frequency"] * n < 20000
    )


def _distortion(p: Params) -> str:
    kind = ("tanh", "exp", "hard", "atan")[int(p["kind"])]
    drive = p["drive"]
    # La curva de válvula se corre un poco hacia un lado: así nacen los armónicos pares.
    shift = "dcshift=0.15," if p["kind"] == 1 else ""
    settle = ",highpass=f=12" if shift else ""
    chain = f"volume={_db(drive):.4f},{shift}asoftclip=type={kind}{settle},lowpass=f={p['tone']}"
    return f"{_mix(chain, 1 - p['mix'], p['mix'])}".replace("normalize=0[out]", f"normalize=0,volume={_db(p['level']):.5f}[out]")


def _mastering(p: Params) -> list[Step]:
    steps: list[Step] = [f"lowshelf=f=110:t=q:w=0.707:g={p['low']},{_eq(3200, 0.8, p['mid'])},highshelf=f=9000:t=q:w=0.707:g={p['high']}"]
    if p["reverb"] > 0.005:
        steps.append(_convolve(_impulse(1.3, 0.8, 0.5, 0.04, (150, 11000), 1), 1, 0.5 * p["reverb"]))
    w = p["width"]
    steps.append(
        f"aexciter=amount={0.01 + 3 * p['exciter']:.3f}:drive=8:freq=7000:ceil=16000,{_pan((1 + w) / 2, (1 - w) / 2, (1 - w) / 2, (1 + w) / 2)},"
        f"volume={_db(12 * p['loudness']):.5f},{_limit(-0.3, 80)}"
    )
    return steps


def _guitar(p: Params) -> str:
    drive = {0: 30, 1: 45, 2: 3}[int(p["kind"])] * p["amount"]
    clip = {0: "tanh", 1: "hard", 2: "tanh"}[int(p["kind"])]
    cabinet = [
        "highpass=f=150,equalizer=f=1000:t=q:w=1:g=4,lowpass=f=4500,lowpass=f=6000",
        "highpass=f=75,equalizer=f=120:t=q:w=1:g=4,equalizer=f=2600:t=q:w=1:g=4,lowpass=f=5000,lowpass=f=6500",
        "highpass=f=400,highpass=f=300,lowpass=f=2800,lowpass=f=3200",
        "anull",
    ][int(p["cabinet"])]
    chain = (
        f"{_comp(-12 - 20 * p['compress'], 1 + 5 * p['compress'], 8, 120, 8 * p['compress'])},"
        f"{_eq(p['filter_'], 0.7 + 4 * p['resonance'], 2 + 10 * p['resonance'])},"
        f"volume={_db(drive):.4f},asoftclip=type={clip},volume={_db(-drive * 0.3 - 3):.4f},{cabinet}"
    )
    return _mix(chain, 1 - p["mix"], p["mix"])


def _vocal(p: Params) -> str:
    k = p["amount"]
    if p["mode"] >= 2:
        return f"{_eq(2500, 0.7, -7 * k)},{_eq(400, 0.8, -2 * k)},bass=g={1.5 * k}:f=90,treble=g={1.5 * k}:f=9000"
    low = p["mode"] < 1
    return (
        f"highpass=f={80 if low else 120},{_eq(250 if low else 400, 1, -4 * k)},{_eq(3000 if low else 4500, 0.9, 5 * k)},"
        f"highshelf=f={9000 if low else 11000}:t=q:w=0.707:g={3 * k},{_comp(-22, 1 + 2.5 * k, 8, 140, 4 * k)},{_limit(-0.5)}"
    )


def _pitch(p: Params) -> str:
    ratio = 2 ** ((p["semitones"] + p["cents"] / 100) / 12)
    if abs(ratio - 1) < 1e-4:
        return "anull"
    tempo = f"atempo={1 / ratio:.6f}" if 1 / ratio >= 0.5 else f"atempo=0.5,atempo={2 / ratio:.6f}"
    return f"asetrate={RATE * ratio:.0f},aresample={RATE},{tempo}"


def _expander(p: Params) -> str:
    left, right, side = min(1, 1 - p["center"]), min(1, 1 + p["center"]), p["expand"]
    return _pan((left + side) / 2, (left - side) / 2, (right - side) / 2, (right + side) / 2)


def _studio(p: Params) -> Step:
    gap = p["size"] / 343
    high = p["decay"] * min(1.0, 0.3 + p["high"] / 20000)
    ir = _impulse(p["decay"], high, p["early"], gap, (p["low"], p["high"]), p["width"], p["diffusion"], predelay=gap * 0.3)
    return _convolve(ir, p["dry"], 1.6 * p["wet"])


def _ambi_pan(p: Params) -> str:
    # Fuente puntual W,Y,Z,X proyectada sobre dos micrófonos cardioides a ±60°.
    az, el = math.radians(p["azimuth"]), math.radians(p["elevation"])
    gain = 1 / (3 * max(1, p["distance"]))
    left, right = [gain * (1 + math.cos(el) * math.cos(az + side * math.pi / 3)) for side in (1, -1)]
    return _pan(left, left, right, right)


def _ambix_input(p: Params) -> str:
    # AmbiX ACN/SN3D. Girar la escucha antes de descartar los canales de altura y profundidad.
    yaw, pitch = math.radians(p["yaw"]), math.radians(p["pitch"])
    rows = []
    for i, side in enumerate((1, -1)):
        angle = yaw + side * math.pi / 3
        y, z, x = math.sin(angle), math.sin(pitch) * math.cos(angle), math.cos(pitch) * math.cos(angle)
        rows.append(f"c{i}=0.5*c0{0.5*y:+.6f}*c1{0.5*z:+.6f}*c2{0.5*x:+.6f}*c3")
    return "pan=stereo|" + "|".join(rows)


def _binaural(p: Params) -> Step:
    # Modelo de cabeza sencillo. Cada oído recibe el altavoz opuesto atenuado, filtrado y con retraso.
    width = float(p["separation"])
    angle = math.radians(p["yaw"])
    tilt = math.cos(math.radians(p["pitch"]))
    direct = 0.73 + 0.27 * width
    bleed = 0.48 - 0.24 * width
    delay = round(RATE * 0.00063 * width)
    ll, rr = [direct * (0.74 + 0.26 * math.cos(angle) * tilt + s * 0.5 * math.sin(angle) * tilt) for s in (1, -1)]
    return (f"[in]asplit=2[a@][b@];[a@]{_pan(ll, 0, 0, rr)}[dry@];"
            f"[b@]{_pan(0, bleed, bleed, 0)},lowpass=f=1800,adelay={delay}S:all=1[far@];"
            "[dry@][far@]amix=inputs=2:duration=first:normalize=0[out]")


BUILD: dict[str, Callable[[Params], Step | list[Step]]] = {
    "ambiPanner": _ambi_pan,
    "ambiBinaural": _binaural,
    "amplify": lambda p: _pan(_db(p["left"]), 0, 0, _db(p["right"])),
    "audioChannelMixer": lambda p: _pan(p["ll"], p["lr"], p["rl"], p["rr"]),
    "singleCompressor": lambda p: _comp(p["threshold"], p["ratio"], p["attack"], p["release"], p["makeup"]),
    "tubeCompressor": lambda p: (
        f"{_comp(p['threshold'], p['ratio'], p['attack'], p['release'], p['makeup'], 8)},"
        f"volume={1 + 3 * p['drive']:.4f},asoftclip=type=tanh,volume={1 / (1 + 3 * p['drive']) ** 0.7:.4f}"
    ),
    "multibandCompressor": lambda p: _bands(
        [p["cross1"], p["cross2"], p["cross3"]], [_comp(p[f"t{i}"], p["ratio"], p["attack"], p["release"], p[f"g{i}"]) for i in range(1, 5)]
    ).replace("normalize=0[out]", f"normalize=0,{_limit(-0.3) if p['limiter'] else 'anull'}[out]"),
    "deEsser": lambda p: _bands(
        [max(200, p["frequency"] - p["width"] / 2), min(20000, p["frequency"] + p["width"] / 2)],
        ["volume=0" if p["listen"] else "anull", _comp(p["threshold"], p["ratio"], 1, 40), "volume=0" if p["listen"] else "anull"],
        "8th",
    ),
    "dynamics": _dynamics,
    "dynamicsProcessing": _curve,
    "hardLimiter": lambda p: f"volume={_db(p['boost']):.5f},{_limit(p['ceiling'], p['release'])}",
    "channelVolume": lambda p: _pan(_db(p["left"]), 0, 0, _db(p["right"])),
    "analogDelay": _analog,
    "delay": lambda p: _mix(_echoes(p["delay"], p["feedback"]), 1 - p["mix"], p["mix"]),
    "multitapDelay": _multitap,
    "treble": lambda p: f"treble=g={p['gain']}:f=4000:t=q:w=0.707",
    "bassBoost": lambda p: f"bass=g={p['gain']}:f=200:t=q:w=0.707",
    "graphicEq10": _graphic,
    "graphicEq20": _graphic,
    "graphicEq30": _graphic,
    "parametricEq": _parametric,
    "simpleParametricEq": lambda p: _eq(p["center"], p["q"], p["gain"]),
    "fftFilter": _fft_filter,
    "scientificFilter": _scientific,
    "notchFilter": lambda p: ",".join(_eq(p[f"f{i}"], (12, 30, 80)[int(p["width"])], -p[f"g{i}"]) for i in range(1, 5)),
    "simpleNotch": lambda p: f"bandreject=f={p['center']}:t=q:w={p['q']}",
    "lowPass": lambda p: f"lowpass=f={p['cutoff']}",
    "highPass": lambda p: f"highpass=f={p['cutoff']}",
    "bandPass": lambda p: f"bandpass=f={p['center']}:t=q:w={p['q']}",
    "phaser": lambda p: _mix(f"aphaser=in_gain=0.9:out_gain=0.9:delay={p['delay']}:decay={min(0.95, p['feedback'])}:speed={p['speed']}:type=s", 1 - p["mix"], p["mix"]),
    "flanger": lambda p: _mix(
        f"flanger=delay={p['delay']}:depth={p['depth']}:regen={95 * p['feedback']:.1f}:width=100:speed={p['speed']}:phase={100 * p['phase']:.1f}",
        1 - p["mix"], p["mix"],
    ),  # fmt: skip
    "chorusFlanger": _chorus,
    "clickRemover": lambda p: f"adeclick=window=55:overlap=75:arorder={p['complexity']}:threshold={p['threshold']}:burst=2",
    "deReverb": lambda p: _dereverb(p["amount"], p["tail"]),
    "deHummer": _hum,
    "deNoise": lambda p: Measured(lambda x: denoise(p["amount"], _noise_floor(x) + 5)) if p["auto"] else denoise(p["amount"], p["floor_"]),
    "convolutionReverb": lambda p: _space(p, p["size"], p["low"], p["high"]),
    "studioReverb": _studio,
    "surroundReverb": lambda p: _space(p, 1.1, center=1 - p["center"]),
    "swapChannels": lambda p: _pan(0, 1, 1, 0),
    "distortion": _distortion,
    "fillLeft": lambda p: _pan(0, 1, 0, 1),
    "fillRight": lambda p: _pan(1, 0, 1, 0),
    "invertPhase": lambda p: _pan(-1 if p["left"] else 1, 0, 0, -1 if p["right"] else 1),
    "mastering": _mastering,
    "guitarSuite": _guitar,
    "vocalEnhancer": _vocal,
    "stereoExpander": _expander,
    "pitchShifter": _pitch,
    "balance": lambda p: _pan(min(1, 1 - p["balance"]), 0, 0, min(1, 1 + p["balance"])),
    "mute": lambda p: _pan(0 if p["all_"] or p["left"] else 1, 0, 0, 0 if p["all_"] or p["right"] else 1),
    "volume": lambda p: f"volume={_db(p['level']):.5f}",
}


# --- Procesar y guardar ----------------------------------------------------------------------------------------


def active_audio(stack: list[EffectEntry] | None) -> list[tuple[str, Params]]:
    """Efectos de audio encendidos, con todos sus ajustes."""
    catalog = audio_effects()
    return [
        (e.type, {**catalog[e.type].defaults, **{k: v for k, v in e.params.items() if k in catalog[e.type].defaults}})
        for e in stack or []
        if e.enabled and e.type in catalog
    ]


def _graph(chains: list[str], samples: int) -> str:
    out, last = [], "0:a"
    for i, chain in enumerate(chains):
        chain = chain if chain.startswith("[in]") else f"[in]{chain}[out]"
        out.append(chain.replace("[in]", f"[{last}]").replace("@", f"_{i}").replace("[out]", f"[s{i}]"))
        last = f"s{i}"
    out.append(f"[{last}]aformat=sample_fmts=flt:channel_layouts=stereo:sample_rates={RATE},apad,atrim=end_sample={samples}[done]")
    return ";".join(out)


def _run(args: list[str]) -> None:
    done = subprocess.run([find_binary("ffmpeg") or "ffmpeg", "-y", "-v", "error", *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if done.returncode:
        raise RuntimeError(f"No se pudo aplicar el efecto de audio: {done.stderr[-600:]}")


def process(source: Path, start: float, end: float, effects: list[tuple[str, Params]], out: Path, work: Path) -> None:
    """Aplica los efectos, en orden, al tramo `start`-`end` del archivo y lo guarda en `out`."""
    samples = max(1, round((end - start) * RATE))
    raw = ["-f", "f32le", "-ar", str(RATE), "-ac", "2"]
    current = work / "0.raw"
    # Un archivo mono va completo a los dos lados, como al reproducirlo.
    channels = _channels(source, source.stat().st_mtime_ns)
    decode = f"pan=stereo|c0=c0|c1=c{1 if channels > 1 else 0}"
    if channels == 4 and effects and effects[0][0] == "ambiBinaural":
        kind, params = effects[0]
        decode = _ambix_input(params)
        effects = [(kind, {**params, "yaw": 0, "pitch": 0}), *effects[1:]]
    _run(["-ss", f"{start:.6f}", "-t", f"{end - start + 0.05:.6f}", "-i", str(source), "-map", "0:a:0", "-af",
          f"aformat=sample_fmts=flt:sample_rates={RATE},{decode},apad,atrim=end_sample={samples}", *raw, str(current)])  # fmt: skip
    steps: list[Step] = []
    for kind, params in effects:
        made = BUILD[kind](params)
        steps += made if isinstance(made, list) else [made]
    count = 0
    while steps:
        count += 1
        target = work / f"{count}.raw"
        if isinstance(steps[0], Measured):
            x = np.memmap(current, np.float32, "r", shape=(samples, 2))
            steps[0] = steps[0].chain(x)
            del x
        chains: list[str] = []
        while steps and isinstance(steps[0], str):
            chains.append(steps.pop(0))
        if chains:
            _run([*raw, "-i", str(current), "-filter_complex", _graph(chains, samples), "-map", "[done]", *raw, str(target)])
        else:
            x = np.memmap(current, np.float32, "r", shape=(samples, 2))
            y = np.memmap(target, np.float32, "w+", shape=(samples, 2))
            steps.pop(0)(x, y)
            y.flush()
            # En Windows no se puede borrar un archivo que sigue abierto.
            del x, y
        current.unlink()
        current = target
    _run([*raw, "-i", str(current), "-c:a", "pcm_f32le", "-rf64", "auto", "-f", "wav", str(out)])
    current.unlink()


@lru_cache(maxsize=256)
def _channels(source: Path, _mtime_ns: int) -> int:
    cmd = [find_binary("ffprobe") or "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0", str(source)]
    found = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True).stdout.strip().split(",")[0]
    return int(found) if found.isdigit() else 2


_locks: dict[str, threading.Lock] = {}
_guard = threading.Lock()


def _prune(keep: Path) -> None:
    files = sorted((f for f in AUDIO_FX_DIR.glob("*.wav") if f != keep), key=lambda f: f.stat().st_mtime, reverse=True)
    used = keep.stat().st_size
    for f in files:
        used += f.stat().st_size
        if used > MAX_CACHE_BYTES:
            try:
                f.unlink()
            except OSError:
                pass  # Lo está usando el monitor.


def loudness(path: Path) -> dict[str, Any]:
    """Medición EBU R128 del tramo procesado, antes del fader. Hasta 180 sectores de historia."""
    run = subprocess.run([find_binary("ffmpeg") or "ffmpeg", "-nostats", "-hide_banner", "-i", str(path),
                          "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True,
                         stdin=subprocess.DEVNULL, encoding="utf-8", errors="replace")
    frames, _, summary = run.stderr.rpartition("Summary:")
    if run.returncode or not summary:
        raise RuntimeError("No se pudo medir la sonoridad del clip.")
    def read(label: str) -> float | None:
        match = re.search(rf"^\s*{label}:\s*(-?[0-9.]+)", summary, re.MULTILINE)
        return float(match[1]) if match else None
    values = [float(v) for v in re.findall(r"\sM:\s*(-?[0-9.]+)", frames)]
    stride = max(1, math.ceil(len(values) / 180))
    return {"integrated": read("I"), "range": read("LRA"), "peak": read("Peak"),
            "history": [max(values[i:i + stride]) for i in range(0, len(values), stride)]}


def processed(source: Path, start: float, end: float, effects: list[tuple[str, Params]]) -> Path:
    """Archivo con el tramo ya procesado. Si nada cambió, es el mismo de la vez anterior."""
    stat = source.stat()
    start, end = round(max(0.0, start), 4), round(end, 4)
    key = hashlib.sha1(json.dumps([VERSION, str(source.resolve()), stat.st_mtime_ns, stat.st_size, start, end, effects], sort_keys=True).encode()).hexdigest()[:20]
    out = AUDIO_FX_DIR / f"{key}.wav"
    with _guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:
        if out.exists():
            os.utime(out)
            return out
        AUDIO_FX_DIR.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="tlalne_audio_", dir=AUDIO_FX_DIR) as folder:
            made = Path(folder) / "out.wav"
            process(source, start, end, effects, made, Path(folder))
            shutil.move(made, out)
        _prune(out)
    return out


def processed_file(key: str) -> Path | None:
    path = AUDIO_FX_DIR / f"{key}.wav"
    return path if key.isalnum() and path.exists() else None


def with_audio_effects(req: ExportRequest, path_of: Callable[[str], Path]) -> ExportRequest:
    """Cambia cada clip con efectos de audio por otro que usa el archivo ya procesado."""
    project = req.project
    assets = {a.id: a for a in project.assets}
    audible = {t.id for t in project.tracks if t.kind == "audio" and not t.muted}
    clips, extra = [], []
    for clip in project.clips:
        effects = active_audio(clip.effectStack) if clip.kind == "audio" and clip.trackId in audible and not clip.audio.muted else []
        if not effects:
            clips.append(clip)
            continue
        end = max(clip.sourceInSec + 0.05, clip.sourceOutSec)
        file = processed(path_of(clip.assetId), clip.sourceInSec, end, effects)
        new_id = f"{clip.assetId}#{clip.id}"
        extra.append(assets[clip.assetId].model_copy(update={"id": new_id, "sourcePath": str(file), "sequenceId": None}))
        clips.append(clip.model_copy(update={"assetId": new_id, "sourceInSec": 0.0, "sourceOutSec": end - max(0.0, clip.sourceInSec), "effectStack": None}))
    if not extra:
        return req
    return req.model_copy(update={"project": project.model_copy(update={"clips": clips, "assets": [*project.assets, *extra]})})
