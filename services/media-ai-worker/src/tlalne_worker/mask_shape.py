"""
Forma de las máscaras. Es el espejo de `maskShape.ts` y de `maskAt` en `clipRenderer.ts`:
si cambias una, cambia la otra.
"""
from __future__ import annotations

import math
import subprocess
from pathlib import Path
from typing import Any

from .media import find_binary

MASK_DEFAULTS: dict[str, Any] = {
    "maskShape": "ellipse", "maskX": 50.0, "maskY": 50.0, "maskW": 50.0, "maskH": 50.0, "maskRotation": 0.0,
    "maskFeather": 10.0, "maskExpansion": 0.0, "maskRadius": 0.0, "maskOpacity": 1.0, "maskInvert": False, "maskPoints": "",
}  # fmt: skip
MAX_POINTS = 32
# Una máscara animada se dibuja a este ancho y se amplía: el borde se suaviza un par de píxeles.
ANIMATED_WIDTH = 960


def parse_points(text: str) -> list[tuple[float, float]]:
    out = []
    for item in text.split(";"):
        try:
            x, y = (float(v) for v in item.split(","))
        except ValueError:
            continue
        if math.isfinite(x) and math.isfinite(y):
            out.append((x, y))
    return out[:MAX_POINTS]


def has_mask(params: dict[str, Any]) -> bool:
    shape = params.get("maskShape")
    points = str(params.get("maskPoints", ""))
    return bool(shape) and (shape != "path" or (points.endswith(";") and len(parse_points(points)) >= 3))


def mask_alpha(params: dict[str, Any], width: int, height: int, px: float):
    """Cobertura de 0 a 1. `px` es cuánto mide un píxel del proyecto en esta imagen."""
    import numpy as np

    m = {**MASK_DEFAULTS, **params}
    ex, ey = max(0.5 * px, m["maskW"] / 200 * width), max(0.5 * px, m["maskH"] / 200 * height)
    x = np.arange(width, dtype=np.float32)[None, :] + 0.5 - m["maskX"] / 100 * width
    y = np.arange(height, dtype=np.float32)[:, None] + 0.5 - m["maskY"] / 100 * height
    a = math.radians(m["maskRotation"])
    x, y = x * math.cos(a) + y * math.sin(a), y * math.cos(a) - x * math.sin(a)
    if m["maskShape"] == "rect":
        corner = min(max(0.0, m["maskRadius"]) * px, ex, ey)
        qx, qy = np.abs(x) - ex + corner, np.abs(y) - ey + corner
        d = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - corner
    elif m["maskShape"] == "path":
        pts = [(px_ * ex, py_ * ey) for px_, py_ in parse_points(str(m["maskPoints"]))]
        d = np.full(np.broadcast(x, y).shape, 1e18, np.float32)
        inside = np.zeros(d.shape, bool)
        for (ix, iy), (jx, jy) in zip(pts, [pts[-1], *pts[:-1]]):
            dx, dy, wx, wy = jx - ix, jy - iy, x - ix, y - iy
            t = np.clip((wx * dx + wy * dy) / max(dx * dx + dy * dy, 1e-9), 0, 1)
            d = np.minimum(d, (wx - dx * t) ** 2 + (wy - dy * t) ** 2)
            c1, c2, c3 = y >= iy, y < jy, dx * wy > dy * wx
            inside ^= (c1 & c2 & c3) | (~c1 & ~c2 & ~c3)
        d = np.sqrt(d) * np.where(inside, -1, 1)
    else:
        k0, k1 = np.hypot(x / ex, y / ey), np.hypot(x / ex**2, y / ey**2)
        d = np.where(k1 < 1e-9, -min(ex, ey), k0 * (k0 - 1) / np.maximum(k1, 1e-9))
    alpha = np.clip(0.5 - (d - m["maskExpansion"] * px) / (max(1.0, m["maskFeather"]) * px), 0, 1)
    return ((1 - alpha) if m["maskInvert"] else alpha) * m["maskOpacity"]


def write_mask(history: list[dict[str, Any]], size: tuple[int, int], px: float, fps: float, path: Path) -> tuple[Path, bool]:
    """Guarda la máscara como imagen o, si cambia, como video de un cuadro por elemento de `history`."""
    import cv2
    import numpy as np

    width, height = size

    def rgba(params: dict[str, Any], w: int, h: int, scale: float):
        gray = (mask_alpha(params, w, h, scale) * 255 + 0.5).astype(np.uint8)
        return np.dstack([gray] * 4)

    if all(h == history[0] for h in history):
        out = path.with_suffix(".png")
        cv2.imwrite(str(out), rgba(history[0], width, height, px))
        return out, False
    k = min(1.0, ANIMATED_WIDTH / width)
    w, h = max(2, round(width * k)), max(2, round(height * k))
    out = path.with_suffix(".mkv")
    cmd = [
        str(find_binary("ffmpeg")), "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", f"{fps:.3f}",
        "-i", "-", "-c:v", "ffv1", "-pix_fmt", "gray", str(out),
    ]  # fmt: skip
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdin
    previous, data = None, b""
    try:
        for params in history:
            if params != previous:
                data, previous = rgba(params, w, h, px * w / width)[:, :, 0].tobytes(), params
            proc.stdin.write(data)
        proc.stdin.close()
    except BrokenPipeError:
        pass
    if proc.wait() != 0:
        raise RuntimeError("No se pudo preparar la máscara animada")
    return out, True
