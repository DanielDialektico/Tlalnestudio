"""Efectos de audio: cada uno hace lo que dice, sin retraso, y el monitor y la exportación usan el mismo archivo."""
from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from tlalne_worker.audio_effects import BUILD, RATE, active_audio, audio_effects, process, processed
from tlalne_worker.main import app
from tlalne_worker.models import EffectEntry

from test_preview_parity import FFMPEG, _clip, _export, assets  # noqa: F401

SEC = np.arange(RATE * 2) / RATE


def _save(path: Path, x: np.ndarray) -> Path:
    channels = 1 if x.ndim == 1 else x.shape[1]
    subprocess.run(
        [FFMPEG, "-y", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", str(channels), "-i", "-", "-c:a", "pcm_f32le", str(path)],
        input=x.astype(np.float32).tobytes(), check=True,
    )  # fmt: skip
    return path


def _load(path: Path) -> np.ndarray:
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-map", "0:a", "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-"], capture_output=True, check=True)
    return np.frombuffer(raw.stdout, np.float32).reshape(-1, 2)


@pytest.fixture
def heard(tmp_path):
    def run(x: np.ndarray, effect: str, **params) -> np.ndarray:
        source = _save(tmp_path / "in.wav", x)
        effects = active_audio([EffectEntry(id="f", type=effect, params=params)])
        process(source, 0, len(x) / RATE, effects, tmp_path / "out.wav", tmp_path)
        return _load(tmp_path / "out.wav")

    return run


def _tone(f: float, level: float = 0.25) -> np.ndarray:
    return level * np.sin(2 * np.pi * f * SEC)


def _db(x: np.ndarray, f: float | None = None) -> float:
    """Nivel en dB; con `f`, solo el de esa frecuencia."""
    x = x[RATE // 2 :, 0] if x.ndim == 2 else x[RATE // 2 :]
    if f is None:
        return 20 * np.log10(np.sqrt(np.mean(x**2)) + 1e-9)
    t = np.arange(len(x)) / RATE
    return 20 * np.log10(abs(np.mean(x * np.hanning(len(x)) * np.exp(-2j * np.pi * f * t))) * 2**0.5 * 2 + 1e-9)


def test_spatial_audio(heard):
    tone = _tone(400)
    l = heard(tone, "ambiPanner", azimuth=-60)
    r = heard(tone, "ambiPanner", azimuth=60)
    assert np.std(l[:, 0]) > 3 * np.std(l[:, 1])
    assert np.allclose(l[:, ::-1], r, atol=1e-5)
    # La señal solo está en Z y X. Un recorte a los dos primeros canales daría silencio.
    zeros = np.zeros_like(tone)
    foa = np.column_stack([zeros, zeros, tone, tone])
    front = heard(foa, "ambiBinaural")
    down = heard(foa, "ambiBinaural", pitch=-45)
    assert np.std(front) > 0.02 and np.std(down) < 0.0001


def test_loudness_measures_processed_range(tmp_path):
    source = _save(tmp_path / "tone.wav", np.r_[_tone(1000), _tone(1000) * 0.1])
    client = TestClient(app)
    def measure(start, effects):
        response = client.post("/api/audio/loudness", json=dict(assetId="test-meter", sourcePath=str(source),
                               startSec=start, endSec=start+2, effects=effects))
        assert response.status_code == 200, response.text
        return response.json()
    first = measure(0, [])
    last = measure(2, [dict(id="f", type="volume", params=dict(level=-6))])
    assert len(first["history"]) == 20
    assert first["peak"] == pytest.approx(-12, abs=0.2)
    assert first["integrated"] - last["integrated"] == pytest.approx(26, abs=0.2)


def test_every_effect_is_audible_aligned_and_finite(tmp_path):
    assert set(BUILD) == set(audio_effects())
    rng = np.random.default_rng(3)
    saw = ((SEC * 140) % 1 - 0.5) * (0.2 + 0.8 * (np.sin(2 * np.pi * 1.3 * SEC) > -0.2))
    x = np.stack([0.4 * saw + rng.normal(0, 0.01, len(SEC)), 0.25 * np.roll(saw, 50) + rng.normal(0, 0.02, len(SEC))], 1)
    source = _save(tmp_path / "in.wav", x)
    for kind, shader in audio_effects().items():
        process(source, 0, 2, [(kind, shader.defaults)], tmp_path / "out.wav", tmp_path)
        y = _load(tmp_path / "out.wav")
        assert len(y) == len(x) and np.isfinite(y).all(), kind
        assert np.abs(y - x).mean() > 0.01 * np.abs(x).mean(), kind
        if kind in ("pitchShifter", "mute"):
            continue
        size = 1 << 18
        match = np.fft.irfft(np.fft.rfft(y.sum(1), size) * np.conj(np.fft.rfft(x.sum(1), size)), size)
        lag = int(np.argmax(np.abs(match)))
        assert min(lag, size - lag) < 100, (kind, lag)


@pytest.mark.parametrize("kind", [0, 1, 2])
def test_scientific_filters_cut_where_they_say(heard, kind):
    for mode, passes, stops in ((0, 200, 6000), (1, 6000, 200)):
        out = {f: _db(heard(_tone(f), "scientificFilter", kind=kind, mode=mode, order=5, cutoff=1000)) - _db(_tone(f)) for f in (passes, 1000, stops)}
        assert abs(out[passes]) < 1.1 and out[stops] < -45
        assert out[1000] == pytest.approx(-1 if kind == 1 else -3, abs=0.3)
    band = heard(_tone(1000) + _tone(60) + _tone(12000), "scientificFilter", kind=kind, mode=2, cutoff=500, high=2000)
    gap = heard(_tone(1000) + _tone(60) + _tone(12000), "scientificFilter", kind=kind, mode=3, cutoff=300, high=4000)
    assert _db(band, 1000) - _db(band, 60) > 40 and _db(band, 1000) - _db(band, 12000) > 40
    assert _db(gap, 60) - _db(gap, 1000) > 20 and _db(gap, 12000) - _db(gap, 1000) > 20


def test_restoration(heard):
    voice = _tone(700)
    hum = heard(voice + _tone(60) + _tone(120), "deHummer", reduction=40, slope=0)
    assert _db(hum, 60) < -45 and _db(hum, 700) == pytest.approx(_db(voice, 700), abs=0.5)

    noise = np.random.default_rng(2).normal(0, 0.004, len(SEC))
    assert _db(heard(noise, "deNoise", amount=24)) < _db(noise) - 10

    clicks = voice.copy()
    clicks[RATE // 2 + 137 :: 9001] += 0.9
    assert np.abs(heard(clicks, "clickRemover")[RATE // 2 :]).max() < 0.5 < np.abs(clicks).max()

    bursts = np.random.default_rng(4).normal(0, 0.2, len(SEC)) * (SEC % 1 < 0.15)
    wet = heard(bursts, "studioReverb", decay=0.8, wet=0.8, dry=1)
    dry = heard(wet, "deReverb", amount=1, tail=0.8)
    tail, hit = slice(int(1.35 * RATE), int(1.6 * RATE)), slice(int(1.0 * RATE), int(1.15 * RATE))
    change = lambda part: 20 * np.log10(dry[part].std() / wet[part].std())  # noqa: E731
    assert change(tail) < -6 and change(hit) > -3.5


def test_dynamics_and_pitch(heard):
    loud = _tone(440, 0.9)
    assert np.abs(heard(loud, "hardLimiter", boost=12, ceiling=-6)[RATE // 4 :]).max() == pytest.approx(0.501, abs=0.02)
    quiet, normal = _db(heard(_tone(440, 0.01), "dynamicsProcessing", makeup=0)), _db(heard(_tone(440, 0.05), "dynamicsProcessing", makeup=0))
    assert normal == pytest.approx(_db(_tone(440, 0.05)), abs=1.5) and quiet == pytest.approx(_db(_tone(440, 0.01)), abs=2.5)
    assert _db(heard(loud, "dynamicsProcessing", makeup=0)) < _db(loud) - 8
    up = heard(_tone(440), "pitchShifter", semitones=12)
    assert _db(up, 880) > _db(up, 440) + 30
    s = _tone(7000, 0.3)
    assert _db(heard(s, "deEsser")) < _db(s) - 8 and _db(heard(_tone(500), "deEsser")) == pytest.approx(_db(_tone(500)), abs=0.3)


def test_order_range_and_cache(tmp_path):
    ramp = np.stack([0.5 * SEC / 2, np.zeros(len(SEC))], 1)
    source = _save(tmp_path / "in.wav", ramp)
    stack = lambda *kinds: active_audio([EffectEntry(id=k, type=k) for k in kinds])  # noqa: E731
    swapped = _load(processed(source, 0.5, 1.5, stack("swapChannels")))
    assert len(swapped) == RATE and swapped[:, 0].max() == 0
    assert swapped[0, 1] == pytest.approx(0.125, abs=1e-3) and swapped[-1, 1] == pytest.approx(0.375, abs=1e-3)
    # El orden importa: llenar con un lado vacío no es lo mismo antes que después de cambiarlos.
    assert _load(processed(source, 0, 1, stack("swapChannels", "fillLeft"))).max() > 0.2
    assert _load(processed(source, 0, 1, stack("fillLeft", "swapChannels"))).max() == 0
    first = processed(source, 0.5, 1.5, stack("swapChannels"))
    assert first == processed(source, 0.5, 1.5, stack("swapChannels"))
    assert active_audio([EffectEntry(id="a", type="volume", enabled=False), EffectEntry(id="b", type="otro")]) == []


def test_a_mono_file_keeps_its_level(tmp_path):
    source = _save(tmp_path / "mono.wav", _tone(300))
    out = _load(processed(source, 0, 2, active_audio([EffectEntry(id="v", type="volume", params={"level": 0})])))
    assert np.abs(out - _tone(300)[:, None]).max() < 1e-3


def test_the_monitor_hears_what_is_exported(assets, tmp_path):  # noqa: F811
    source = _save(tmp_path / "voz.wav", np.stack([_tone(300), _tone(500)], 1))
    assets = [*assets, {"id": "voz", "name": "voz", "kind": "audio", "sourcePath": str(source)}]
    effects = [{"id": "a", "type": "swapChannels"}, {"id": "b", "type": "studioReverb", "params": {"wet": 0.5}}]
    client = TestClient(app)
    url = client.post("/api/audio/process", json={"assetId": "voz", "sourcePath": str(source), "startSec": 0.5, "endSec": 1.5, "effects": effects}).json()["url"]
    (tmp_path / "monitor.wav").write_bytes(client.get(url).content)
    monitor = _load(tmp_path / "monitor.wav")
    clip = _clip("voz", "a1", sourceInSec=0.5, sourceOutSec=1.5, durationSec=1.0, startSec=0.25, effectStack=effects)
    exported = _load(_export(assets, [clip], format="wav"))
    at = RATE // 4
    assert np.abs(exported[at : at + RATE - 100] - monitor[: RATE - 100]).max() < 2e-3
    assert client.get("/api/audio/file/..%2Fx").status_code == 404
