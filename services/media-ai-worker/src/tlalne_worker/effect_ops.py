"""
Efectos de un clip como lista ordenada de operaciones, y su traducción a FFmpeg.

`clip_ops` es el espejo de `apps/desktop/src/engine/effectOps.ts`, y cada operación
hace la misma cuenta que su sombreador en `clipRenderer.ts`. Si cambias una, cambia la otra.
"""
from __future__ import annotations

import math
from bisect import bisect_right
from dataclasses import dataclass, field
from itertools import groupby
from pathlib import Path
from typing import Any, Callable

from .animation import evaluate_track
from .luts import get_lut_path
from .mask_shape import MASK_DEFAULTS, has_mask, write_mask
from .models import EffectEntry, TimelineClip
from .shaders import effects as shader_effects
from .tone_curve import curve_cube

LUMA = (0.2126, 0.7152, 0.0722)


# Tipos de la pila de efectos y sus valores por omisión.
EFFECT_DEFAULTS: dict[str, dict[str, Any]] = {
    "chromaKey": {"color": "#00FF00", "similarity": 0.18, "blend": 0.08},
    "sharpen": {"amount": 0.5},
    "lut": {"lutId": "", "intensity": 1.0},
    "grade": {
        "temperature": 0.0, "tint": 0.0, "exposure": 0.0, "contrast": 1.0,
        "highlights": 0.0, "shadows": 0.0, "saturation": 1.0,
        "whites": 0.0, "blacks": 0.0, "vibrance": 0.0,
    },
    "colorWheels": {f"{zone}{axis}": 0.0 for zone in ("shadow", "mid", "light") for axis in "XYL"},
    "curves": {"master": "", "red": "", "green": "", "blue": ""},
    "aberration": {"shift": 4.0},
    "pixelArt": {"width": 360, "levels": 8},
    "vignette": {"amount": 0.4},
    "gaussianBlur": {"radius": 10.0, "direction": "both"},
    "mosaic": {"columns": 40.0, "rows": 24.0},
    "posterize": {"levels": 6.0},
    "invert": {"amount": 1.0},
    "brightnessContrast": {"brightness": 0.0, "contrast": 0.0},
    "rgbBalance": {"red": 1.0, "green": 1.0, "blue": 1.0},
    "levels": {"inBlack": 0.0, "inWhite": 1.0, "gamma": 1.0, "outBlack": 0.0, "outWhite": 1.0},
    "hue": {"hue": 0.0, "saturation": 1.0, "lightness": 0.0},
    "tint": {"black": "#000000", "white": "#FFFFFF", "amount": 1.0},
    "blackWhite": {"amount": 1.0},
    "leaveColor": {"color": "#FF0000", "tolerance": 0.12, "softness": 0.08, "amount": 1.0},
    "threshold": {"level": 0.5},
    "solarize": {"threshold": 0.5},
    "flipH": {},
    "flipV": {},
    "mirror": {"side": "left"},
    "lens": {"curvature": 0.3},
    "noise": {"amount": 0.2, "color": True},
    "glow": {"threshold": 0.6, "radius": 20.0, "intensity": 0.8},
    "findEdges": {"invert": True},
    "lumaKey": {"threshold": 0.2, "softness": 0.1, "invert": False},
    # La aplica gl_streams.py al componer el encuadre, no la cadena de filtros del clip.
    "trackMatte": {"matteTrack": "", "channel": "alpha", "invert": False},
    "mask": dict(MASK_DEFAULTS),
}  # fmt: skip

# Efectos que FFmpeg no puede cambiar a mitad del clip: usan el valor del inicio.
STATIC_EFFECTS = {"pixelArt", "glow", "noise", "mirror", "flipH", "flipV", "lut"}
# Filtros que alteran o llenan el canal alfa: se conserva el original.
KEEPS_NO_ALPHA = {"sharpen", "vignette", "noise", "glow", "findEdges", "lens"}

# Un parámetro animado se exporta en pasos: tantos como para que no se noten.
ANIMATION_STEPS = 48


@dataclass(frozen=True)
class EffectOp:
    type: str
    params: dict[str, Any] = field(default_factory=dict)
    # Segundo del clip en que se evalúa: la posterización temporal lo detiene para los efectos anteriores.
    time: float = 0.0


@dataclass(frozen=True)
class TimedOp:
    """Una operación y sus variantes en el tiempo. `enable` vacío significa todo el clip."""

    type: str
    variants: list[tuple[dict[str, Any], str]]
    # Máscara cuadro por cuadro; vacía si el efecto cubre toda la imagen.
    mask: list[dict[str, Any]] = field(default_factory=list)


def _split_mask(params: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    mask = {k: v for k, v in params.items() if k.startswith("mask")}
    return {k: v for k, v in params.items() if k not in mask}, mask


def timed_ops(clip: TimelineClip, start: float, frames: list[float], fps: float) -> list[TimedOp]:
    """Operaciones del clip con sus parámetros animados repartidos en tramos de cuadros."""
    first = clip_ops(clip, max(0.0, frames[0] - start))
    if not any(e.enabled and any(e.keyframes.values()) for e in clip.effectStack or []):
        out = []
        for op in first:
            params, mask = _split_mask(op.params)
            out.append(TimedOp(op.type, [(params, "")], [mask] if has_mask(mask) else []))
        return out

    by_frame = [clip_ops(clip, max(0.0, t - start)) for t in frames]
    out = []
    for n, op in enumerate(first):
        history, masks = zip(*(_split_mask(ops[n].params) for ops in by_frame))
        params = history[0]
        mask = list(masks) if has_mask(masks[0]) else []
        moving = [k for k, v in params.items() if any(h[k] != v for h in history)]
        steps = {}
        for k in moving:
            values = [h[k] for h in history]
            steps[k] = (max(values) - min(values)) / ANIMATION_STEPS
        # Algunos cambian el tamaño de la imagen o usan varias ramas: FFmpeg no los puede animar.
        if not moving or op.type in STATIC_EFFECTS:
            out.append(TimedOp(op.type, [(params, "")], mask))
            continue
        ranges: dict[tuple, list[str]] = {}
        index = 0
        for key, group in groupby(history, key=lambda h: tuple(round(h[k] / steps[k]) for k in moving)):
            count = len(list(group))
            begin, end = frames[index] - 0.5 / fps, frames[index + count - 1] + 0.5 / fps
            ranges.setdefault(key, []).append(f"gte(t,{begin:.4f})*lt(t,{end:.4f})")
            index += count
        out.append(
            TimedOp(op.type, [({**params, **{k: q * steps[k] for k, q in zip(moving, key)}}, "+".join(r)) for key, r in ranges.items()], mask)
        )
    return out


def effect_defaults(kind: str) -> dict[str, Any] | None:
    shader = shader_effects().get(kind)
    return shader.defaults if shader else EFFECT_DEFAULTS.get(kind)


def active_effects(clip: TimelineClip) -> list[EffectEntry]:
    return [e for e in clip.effectStack or [] if e.enabled and effect_defaults(e.type) is not None
            and (not e.params.get("maskShape") or has_mask(e.params))]


def _entry_params(e: EffectEntry, t: float) -> dict[str, Any]:
    def value(name: str, default: float) -> float:
        track = e.keyframes.get(name)
        if track and e.type == "stabilize" and name.startswith("cam"):
            index = bisect_right(track, t, key=lambda frame: frame.timeSec)
            track = track[max(0, index - 1):index + 1]
        return evaluate_track(track, 0.0 if e.type in STATIC_EFFECTS and not name.startswith("mask") else t, default)

    return {
        k: value(k, v)
        if isinstance(v, (int, float)) and not isinstance(v, bool)
        else v
        for k, v in {**(effect_defaults(e.type) or {}), **(MASK_DEFAULTS if e.params.get("maskShape") else {}), **e.params}.items()
    }


def held_times(clip: TimelineClip, local_t: float) -> tuple[list[float], float]:
    """Segundo que ve cada efecto y el que se toma del archivo: la posterización temporal detiene lo que tiene antes."""
    times: list[float] = []
    t = local_t
    for e in reversed(active_effects(clip)):
        if e.type == "posterizeTime":
            rate = max(0.1, _entry_params(e, t)["rate"])
            t = math.floor(t * rate + 1e-4) / rate
        times.append(t)
    return times[::-1], t


def clip_ops(clip: TimelineClip, local_t: float = 0.0) -> list[EffectOp]:
    """Operaciones activas en orden de aplicación, con sus parámetros en el instante `local_t`."""
    if clip.effectStack is not None:
        return [EffectOp(e.type, _entry_params(e, t), t) for e, t in zip(active_effects(clip), held_times(clip, local_t)[0])]
    fx, col = clip.effects, clip.color
    ops: list[EffectOp] = []
    if fx.chromaKey.enabled:
        key = fx.chromaKey
        ops.append(EffectOp("chromaKey", {"color": key.color, "similarity": key.similarity, "blend": key.blend}))
    if fx.sharpen > 0.05:
        ops.append(EffectOp("sharpen", {"amount": fx.sharpen}))
    if col.lutId and col.lutIntensity > 0:
        ops.append(EffectOp("lut", {"lutId": col.lutId, "intensity": col.lutIntensity}))
    grade = {
        "temperature": col.temperature,
        "tint": col.tint,
        "exposure": col.exposure,
        "contrast": col.contrast,
        "highlights": col.highlights,
        "shadows": col.shadows,
        "saturation": col.saturation,
        "whites": col.whites,
        "blacks": col.blacks,
        "vibrance": col.vibrance,
    }
    if any(abs(v - (1.0 if k in ("contrast", "saturation") else 0.0)) > 0.001 for k, v in grade.items()):
        ops.append(EffectOp("grade", grade))
    if fx.chromaticAberration > 0.2:
        ops.append(EffectOp("aberration", {"shift": fx.chromaticAberration}))
    if fx.pixelArt.enabled:
        ops.append(EffectOp("pixelArt", {"width": fx.pixelArt.targetWidth, "levels": fx.pixelArt.colorLevels}))
    if fx.vignette > 0.05:
        ops.append(EffectOp("vignette", {"amount": fx.vignette}))
    return ops


def escape_filter_path(path: Path) -> str:
    """Escapa rutas de Windows para las opciones de archivo de los filtros de FFmpeg."""
    return str(path.resolve()).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def _write_cube(path: Path, size: int, fn: Callable[[float, float, float], tuple[float, float, float]]) -> Path:
    top = size - 1
    rows = [f"LUT_3D_SIZE {size}"]
    for b in range(size):
        for g in range(size):
            for r in range(size):
                rows.append("{:.6f} {:.6f} {:.6f}".format(*fn(r / top, g / top, b / top)))
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")
    return path


def tone_curve(
    highlights: float, shadows: float, whites: float = 0.0, blacks: float = 0.0, vibrance: float = 0.0
) -> Callable[[float, float, float], tuple[float, float, float]]:
    """
    Altas luces y sombras mueven su zona de luminancia y dejan fijos el negro y el blanco; blancos y
    negros mueven esos extremos. La intensidad satura más los colores apagados.
    """

    def apply(r: float, g: float, b: float) -> tuple[float, float, float]:
        y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b
        d = 0.25 * 6.75 * (shadows * y * (1 - y) ** 2 + highlights * y * y * (1 - y))
        d += 0.25 * (whites * y**4 + blacks * (1 - y) ** 4)
        c = [min(1.0, max(0.0, v + d)) for v in (r, g, b)]
        gray = sum(k * v for k, v in zip(LUMA, c))
        k = 1 + vibrance * (1 - (max(c) - min(c)))
        return tuple(min(1.0, max(0.0, gray + (v - gray) * k)) for v in c)  # type: ignore[return-value]

    return apply


def _color_wheels(p: dict[str, float]) -> Callable[[float, float, float], tuple[float, float, float]]:
    """Cada rueda suma un color a su zona: el ángulo da el tono (rojo a la derecha) y la distancia, cuánto tiñe."""

    def offset(zone: str) -> list[float]:
        x, y, light = (p[f"{zone}{axis}"] for axis in "XYL")
        h = 0.8660254
        return [0.35 * v + 0.35 * light for v in (x, -0.5 * x + h * y, -0.5 * x - h * y)]

    low, mid, high = (offset(zone) for zone in ("shadow", "mid", "light"))

    def apply(r: float, g: float, b: float) -> tuple[float, float, float]:
        y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b
        weights = ((1 - y) ** 2, 2 * y * (1 - y), y * y)
        return tuple(  # type: ignore[return-value]
            min(1.0, max(0.0, c + weights[0] * low[i] + weights[1] * mid[i] + weights[2] * high[i])) for i, c in enumerate((r, g, b))
        )

    return apply


def _grade_filters(p: dict[str, float], cube_path: Path) -> list[str]:
    out: list[str] = []
    gains = (
        1.0 + 0.25 * p["temperature"],
        1.0 - 0.25 * p["tint"],
        1.0 - 0.25 * p["temperature"],
    )
    exposure, contrast, saturation = 1.0 + p["exposure"], p["contrast"], p["saturation"]
    if any(abs(g * exposure - 1.0) > 0.0005 for g in gains) or abs(contrast - 1.0) > 0.001:
        curves = [f"'clip((clip(val*{g * exposure:.5f},0,255)-127.5)*{contrast:.5f}+127.5,0,255)'" for g in gains]
        out.append(f"lutrgb=r={curves[0]}:g={curves[1]}:b={curves[2]}")
    tones = [p[k] for k in ("highlights", "shadows", "whites", "blacks", "vibrance")]
    if any(abs(v) > 0.001 for v in tones):
        _write_cube(cube_path, 33 if p["vibrance"] else 25, tone_curve(*tones))
        out.append(f"lut3d=file='{escape_filter_path(cube_path)}':interp=trilinear")
    if abs(saturation - 1.0) > 0.001:
        r, g, b = 0.213 * (1 - saturation), 0.715 * (1 - saturation), 0.072 * (1 - saturation)
        s = saturation
        out.append(
            f"colorchannelmixer=rr={r + s:.4f}:rg={g:.4f}:rb={b:.4f}"
            f":gr={r:.4f}:gg={g + s:.4f}:gb={b:.4f}:br={r:.4f}:bg={g:.4f}:bb={b + s:.4f}"
        )
    return out


def _read_cube(path: Path) -> tuple[int, list[tuple[float, float, float]]]:
    size, rows = 0, []
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        parts = raw.split()
        if not parts or parts[0].startswith("#"):
            continue
        if parts[0] == "LUT_3D_SIZE":
            size = int(parts[1])
        elif len(parts) >= 3:
            try:
                rows.append((float(parts[0]), float(parts[1]), float(parts[2])))
            except ValueError:
                continue
    return size, rows


def _lut_filter(lut_id: str, intensity: float, cube_path: Path) -> str | None:
    source = get_lut_path(lut_id)
    if source is None:
        return None
    if intensity < 0.999:
        # Mezclar la tabla con la identidad equivale a mezclar la imagen, y cuesta lo mismo que una LUT normal.
        size, rows = _read_cube(source)
        if size < 2 or len(rows) < size**3:
            return None
        top = size - 1

        def blended(r: float, g: float, b: float) -> tuple[float, float, float]:
            row = rows[(round(b * top) * size + round(g * top)) * size + round(r * top)]
            return tuple(c + (v - c) * intensity for c, v in zip((r, g, b), row))  # type: ignore[return-value]

        source = _write_cube(cube_path, size, blended)
    return f"lut3d=file='{escape_filter_path(source)}':interp=trilinear"


def _hex6(color: str) -> str:
    clean = color.lstrip("#")
    return clean if len(clean) == 6 and all(c in "0123456789abcdefABCDEF" for c in clean) else "00FF00"


def _rgb(color: str) -> tuple[float, float, float]:
    clean = _hex6(color)
    return tuple(int(clean[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def _round(v: float) -> int:
    """Redondeo de JavaScript: los medios siempre suben."""
    return math.floor(v + 0.5)


def _lutrgb(expr: str) -> str:
    return f"lutrgb=r='{expr}':g='{expr}':b='{expr}'"


def _mixer(rows: tuple[tuple[float, float, float], ...]) -> str:
    pairs = zip("rgb", rows)
    return "colorchannelmixer=" + ":".join(f"{o}{i}={max(-2.0, min(2.0, v)):.5f}" for o, row in pairs for i, v in zip("rgb", row))


def _gray_mix(amount: float, weights: tuple[float, float, float] = LUMA) -> str:
    """Mezcla cada canal con la luminancia: 1 deja la imagen sin color."""
    return _mixer(tuple(tuple(w * amount + (1 - amount) * (o == i) for i, w in enumerate(weights)) for o in range(3)))  # type: ignore[arg-type]


def _hue_filters(p: dict[str, Any]) -> list[str]:
    out = []
    w = (0.213, 0.715, 0.072)
    if abs(p["hue"]) > 0.01:
        c, s = math.cos(math.radians(p["hue"])), math.sin(math.radians(p["hue"]))
        turn = ((-0.213, -0.715, 0.928), (0.143, 0.140, -0.283), (-0.787, 0.715, 0.072))
        out.append(_mixer(tuple(tuple(w[i] + c * ((o == i) - w[i]) + s * turn[o][i] for i in range(3)) for o in range(3))))  # type: ignore[arg-type]
    if abs(p["saturation"] - 1) > 0.001:
        out.append(_gray_mix(1 - p["saturation"], w))
    if abs(p["lightness"]) > 0.001:
        out.append(_lutrgb(f"clip(val+{p['lightness'] * 255:.3f},0,255)"))
    return out


def _chroma(c: tuple[float, float, float]) -> tuple[float, float]:
    r, g, b = c
    return -0.148223 * r - 0.290993 * g + 0.439216 * b, 0.439216 * r - 0.367788 * g - 0.071427 * b


def _leave_color(p: dict[str, Any]) -> Callable[[float, float, float], tuple[float, float, float]]:
    ku, kv = _chroma(_rgb(p["color"]))

    def apply(r: float, g: float, b: float) -> tuple[float, float, float]:
        u, v = _chroma((r, g, b))
        away = min(1.0, max(0.0, (math.sqrt(((u - ku) ** 2 + (v - kv) ** 2) / 2) - p["tolerance"]) / max(p["softness"], 0.02))) * p["amount"]
        y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b
        return tuple(c + (y - c) * away for c in (r, g, b))  # type: ignore[return-value]

    return apply


def _tint(p: dict[str, Any]) -> Callable[[float, float, float], tuple[float, float, float]]:
    black, white = _rgb(p["black"]), _rgb(p["white"])

    def apply(r: float, g: float, b: float) -> tuple[float, float, float]:
        y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b
        return tuple(c + (k + (w - k) * y - c) * p["amount"] for c, k, w in zip((r, g, b), black, white))  # type: ignore[return-value]

    return apply


def _cube_filter(path: Path, size: int, fn: Callable[[float, float, float], tuple[float, float, float]]) -> str:
    return f"lut3d=file='{escape_filter_path(_write_cube(path, size, fn))}':interp=trilinear"


def _op_filters(kind: str, p: dict[str, Any], size: tuple[int, int], px: float, cube_path: Path) -> list[str]:
    """Filtros de una operación que no toca la transparencia."""
    width, height = size
    if kind == "sharpen":
        # unsharp usa un núcleo binomial: 5 muestras equivalen a 1 px de proyecto de desviación.
        taps = min(23, max(3, 2 * round(2 * px * px) + 1))
        return [f"unsharp={taps}:{taps}:{min(5.0, p['amount']):.3f}:{taps}:{taps}:0"]
    if kind == "lut":
        lut = _lut_filter(p["lutId"], p["intensity"], cube_path)
        return [lut] if lut else []
    if kind == "grade":
        return _grade_filters(p, cube_path)
    if kind == "colorWheels":
        return [_cube_filter(cube_path, 25, _color_wheels(p))]
    if kind == "curves":
        cube_path.write_text(curve_cube(p), encoding="utf-8")
        return [f"lut1d=file='{escape_filter_path(cube_path)}':interp=linear"]
    if kind == "aberration":
        shift = round(p["shift"] * px)
        return [f"rgbashift=rh={shift}:bh={-shift}"] if shift else []
    if kind == "pixelArt":
        small_w, small_h = pixel_art_size(p["width"], width, height)
        step = 255.0 / (max(4, min(32, int(p["levels"]))) - 1)
        q = f"'round(val/{step:.6f})*{step:.6f}'"
        return [
            f"scale={small_w}:{small_h}:flags=neighbor",
            f"scale={width}:{height}:flags=neighbor",
            f"lutrgb=r={q}:g={q}:b={q}",
        ]
    if kind == "vignette":
        return [f"vignette=angle={max(0.0, min(1.4, p['amount'] * 1.1)):.4f}"] if p["amount"] > 0.001 else []
    if kind == "gaussianBlur":
        sigma = min(1024.0, p["radius"] * px)
        if p["radius"] < 0.1:
            return []
        across, down = (0.0 if p["direction"] == "vertical" else sigma), (0.0 if p["direction"] == "horizontal" else sigma)
        return [f"gblur=sigma={across:.3f}:sigmaV={down:.3f}:steps=3"]
    if kind == "mosaic":
        block = [
            max(1, min(1024, _round(max(1, _round(side / px / max(1.0, n))) * px))) for side, n in ((width, p["columns"]), (height, p["rows"]))
        ]
        return [f"pixelize=w={block[0]}:h={block[1]}:mode=avg"]
    if kind == "posterize":
        step = 255.0 / (max(2, _round(p["levels"])) - 1)
        return [_lutrgb(f"round(val/{step:.6f})*{step:.6f}")]
    if kind == "invert":
        return [_lutrgb(f"val+(255-2*val)*{p['amount']:.5f}")]
    if kind == "brightnessContrast":
        gain = 1 + p["contrast"]
        return [_lutrgb(f"clip(val*{gain:.5f}+{(0.5 - 0.5 * gain + 0.5 * p['brightness']) * 255:.4f},0,255)")]
    if kind == "rgbBalance":
        r, g, b = (f"'clip(val*{p[k]:.5f},0,255)'" for k in ("red", "green", "blue"))
        return [f"lutrgb=r={r}:g={g}:b={b}"]
    if kind == "levels":
        low, span = p["inBlack"] * 255, max(p["inWhite"] - p["inBlack"], 0.001) * 255
        out_low, out_span = p["outBlack"] * 255, (p["outWhite"] - p["outBlack"]) * 255
        return [_lutrgb(f"clip({out_low:.4f}+pow(clip((val-{low:.4f})/{span:.4f},0,1),{1 / max(0.1, p['gamma']):.6f})*{out_span:.4f},0,255)")]
    if kind == "hue":
        return _hue_filters(p)
    if kind == "tint":
        return [_cube_filter(cube_path, 2, _tint(p))]
    if kind == "blackWhite":
        return [_gray_mix(p["amount"])]
    if kind == "leaveColor":
        return [_cube_filter(cube_path, 33, _leave_color(p))]
    if kind == "threshold":
        return [_gray_mix(1.0), _lutrgb(f"if(gte(val,{p['level'] * 255:.4f}),255,0)")]
    if kind == "solarize":
        return [_lutrgb(f"if(gt(val,{p['threshold'] * 255:.4f}),255-val,val)")]
    if kind in ("flipH", "flipV"):
        return ["hflip" if kind == "flipH" else "vflip"]
    if kind == "lens":
        return [f"lenscorrection=k1={max(-1.0, min(1.0, -p['curvature'])):.5f}:k2=0:i=bilinear"]
    if kind == "noise":
        strength = max(0, min(100, round(p["amount"] * 100)))
        return [f"noise=alls={strength}:allf=t+u:c0_seed=11:c1_seed=222:c2_seed=3333"] if strength else []
    if kind == "findEdges":
        return ["sobel=scale=1"] + ([_lutrgb("255-val")] if p["invert"] else [])
    return []


def _branch_graph(kind: str, p: dict[str, Any], size: tuple[int, int], px: float, source: str, out: str) -> str | None:
    """Efectos que combinan la imagen con otra versión de sí misma. Termina en la etiqueta `out`, sin formato."""
    width, height = size
    if kind == "glow":
        t = min(0.99, p["threshold"]) * 255
        bright = _lutrgb(f"clip((val-{t:.4f})/{255 - t:.4f},0,1)*{p['intensity'] * 255:.4f}")
        soft = f",gblur=sigma={p['radius'] * px:.3f}:steps=3" if p["radius"] >= 0.1 else ""
        return f"[{source}]split[{out}g0][{out}g1];[{out}g1]{bright}{soft}[{out}g2];[{out}g0][{out}g2]blend=all_mode=screen[{out}]"
    if kind == "noise" and not p["color"] and p["amount"] > 0:
        # El mismo grano en los tres canales: se dibuja sobre un gris y se suma.
        grain = f"extractplanes=g,lut=128,noise=alls={max(1, min(100, round(p['amount'] * 100)))}:allf=t+u"
        return (
            f"[{source}]split[{out}n0][{out}n1];[{out}n1]{grain},split=3[{out}n2][{out}n3][{out}n4];"
            f"[{out}n2][{out}n3][{out}n4]mergeplanes=0x001020:gbrp[{out}n5];"
            f"[{out}n0]format=gbrp[{out}n6];[{out}n6][{out}n5]blend=all_mode=grainmerge[{out}]"
        )
    if kind == "mirror":
        across = p["side"] in ("left", "right")
        first = p["side"] in ("left", "top")
        side = width if across else height
        # Con un lado impar, la mitad que se conserva se queda con el píxel del centro.
        keep, rest = (side + 1) // 2, side // 2
        kept, copied = (0, 0) if first else (side - keep, side - rest)
        crop = (lambda n, at: f"crop={n}:{height}:{at}:0") if across else (lambda n, at: f"crop={width}:{n}:0:{at}")
        flip, stack = ("hflip", "hstack") if across else ("vflip", "vstack")
        order = f"[{out}m2][{out}m3]" if first else f"[{out}m3][{out}m2]"
        return (
            f"[{source}]split[{out}m0][{out}m1];[{out}m0]{crop(keep, kept)}[{out}m2];"
            f"[{out}m1]{crop(rest, copied)},{flip}[{out}m3];{order}{stack}[{out}]"
        )
    return None


def build_effects(
    ops: list[TimedOp],
    source: str,
    prefix: str,
    size: tuple[int, int],
    px: float,
    has_alpha: bool,
    work_dir: Path,
    fps: float = 30.0,
    start: float = 0.0,
) -> tuple[list[str], str, bool]:
    """
    Aplica `ops` a la etiqueta `source` (gbrap o gbrp del tamaño `size`).

    `px` es cuánto mide un píxel del proyecto en esta imagen y `start` el instante de su primer cuadro.
    Devuelve las partes del grafo, la etiqueta final y si la imagen tiene transparencia.
    """
    parts: list[str] = []
    label = source
    width, height = size

    def timed(filters: list[str], enable: str) -> list[str]:
        return [f"{f}:enable='{enable}'" for f in filters] if enable else filters

    def multiply_alpha(out: str, gray: str) -> None:
        """Multiplica la transparencia de `label` por la imagen gris `gray` y deja el resultado en `out`."""
        nonlocal label, has_alpha
        if has_alpha:
            parts.append(f"[{label}]format=gbrap,split=2[{out}c2][{out}p]")
            parts.append(f"[{out}p]format=gbrap,alphaextract[{out}q]")
            parts.append(f"[{gray}][{out}q]blend=all_mode=multiply,format=gray[{out}m]")
            parts.append(f"[{out}c2][{out}m]alphamerge,format=gbrap[{out}]")
        else:
            parts.append(f"[{label}]format=gbrap[{out}g]")
            parts.append(f"[{out}g][{gray}]alphamerge,format=gbrap[{out}]")
        label, has_alpha = out, True

    def load_mask(history: list[dict[str, Any]], n: int, out: str, fmt: str) -> None:
        path, moves = write_mask(history, size, px, fps, work_dir / f"{prefix}_{n}_mask")
        chain = [f"movie=filename='{escape_filter_path(path)}'"]
        if moves:
            chain.append(f"scale={width}:{height}:flags=bilinear")
        chain.append(f"format=rgba,{'format=gbrap,extractplanes=g' if fmt == 'gray' else 'format=' + fmt}")
        if moves:
            chain.append(f"setpts=PTS-STARTPTS+{max(0.0, start - 0.5 / fps):.6f}/TB")
        # Los filtros que la usan repiten su último cuadro, así que basta con la imagen y el grafo termina con el clip.
        parts.append(f"{','.join(chain)}[{out}]")

    for n, op in enumerate(ops):
        if op.type == "trackMatte":
            continue
        out = f"{prefix}e{n}"
        if op.type == "mask":
            if op.mask:
                load_mask(op.mask, n, f"{out}k", "gray")
                multiply_alpha(out, f"{out}k")
            continue
        base = label
        if op.mask:
            parts.append(f"[{label}]split=2[{out}base][{out}in]")
            base, label = f"{out}base", f"{out}in"
        before, had_alpha = label, has_alpha

        if op.type == "chromaKey":
            keys = ",".join(
                key
                for p, enable in op.variants
                for key in timed(
                    [f"chromakey=0x{_hex6(p['color'])}:{max(0.00001, p['similarity']):.4f}:{max(0.0, p['blend']):.4f}"], enable
                )
            )
            parts.append(f"[{label}]split=2[{out}c][{out}s]")
            parts.append(f"[{out}s]format=yuva444p,{keys},alphaextract,format=gray[{out}k]")
            label = f"{out}c"
            multiply_alpha(out, f"{out}k")
        elif op.type == "lumaKey":
            curves = []
            for p, enable in op.variants:
                soft = max(0.004, p["softness"]) * 255
                ramp = f"clip((val-{p['threshold'] * 255:.4f})/{soft:.4f}+0.5,0,1)*255"
                curves += timed([_lutrgb(f"255-{ramp}" if p["invert"] else ramp)], enable)
            parts.append(f"[{label}]split=2[{out}c][{out}s]")
            parts.append(f"[{out}s]format=gbrp,{_gray_mix(1.0)},{','.join(curves)},extractplanes=g[{out}k]")
            label = f"{out}c"
            multiply_alpha(out, f"{out}k")
        else:
            fmt = "gbrap" if has_alpha else "gbrp"
            restore = has_alpha and op.type in KEEPS_NO_ALPHA
            if restore:
                # El formato va escrito en cada rama: así no depende del orden en que FFmpeg los elige.
                parts.append(f"[{label}]format=gbrap,split=2[{out}cc][{out}s]")
                parts.append(f"[{out}s]format=gbrap,alphaextract[{out}a]")
                parts.append(f"[{out}cc]format=gbrap,scale,format=gbrp[{out}c]")
            image = f"{out}c" if restore else label
            done = f"{out}f" if restore else out
            graph = _branch_graph(op.type, op.variants[0][0], size, px, image, f"{out}x")
            if graph:
                parts.extend([*graph.split(";"), f"[{out}x]format={fmt}[{done}]"])
            else:
                filters: list[str] = []
                for v, (p, enable) in enumerate(op.variants):
                    filters += timed(_op_filters(op.type, p, size, px, work_dir / f"{prefix}_{n}_{v}.cube"), enable)
                parts.append(f"[{image}]{','.join(filters or ['null'])},format={fmt}[{done}]")
            if restore:
                parts.append(f"[{done}][{out}a]alphamerge,format=gbrap[{out}]")
            label = out

        if op.mask and label != before:
            fmt = "gbrap" if has_alpha else "gbrp"
            load_mask(op.mask, n, f"{out}k2", fmt)
            if has_alpha and not had_alpha:
                parts.append(f"[{base}]format=gbrap[{out}b2]")
                base = f"{out}b2"
            parts.append(f"[{base}][{label}][{out}k2]maskedmerge,format={fmt}[{out}z]")
            label = f"{out}z"
    return parts, label, has_alpha


def pixel_art_size(target_width: float, width: int, height: int) -> tuple[int, int]:
    small_w = max(180, min(720, int(target_width)))
    return small_w, max(2, math.floor(small_w * height / width + 0.5))
