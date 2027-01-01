"""Formas (rectángulo, elipse y polígono). Espejo de `engine/shapeOutline.ts`: si cambias uno, cambia el otro."""

from __future__ import annotations

import math
from pathlib import Path

from .models import GraphicOverlay, ShapeStyle

# Se dibuja a mayor tamaño y se reduce, para que el borde quede suave.
OVERSAMPLE = 3


def shape_outline(shape: ShapeStyle) -> list[tuple[float, float]]:
    """Puntos en píxeles del proyecto, desde el centro de la forma."""
    w, h = shape.width / 2, shape.height / 2
    local: list[tuple[float, float]] = []
    if shape.type == "ellipse":
        local = [(w * math.cos(i * math.pi / 60), h * math.sin(i * math.pi / 60)) for i in range(120)]
    elif shape.type == "polygon":
        sides = min(12, max(3, math.floor(shape.sides + 0.5)))
        local = [(w * math.sin(i * 2 * math.pi / sides), -h * math.cos(i * 2 * math.pi / sides)) for i in range(sides)]
    else:
        r = min(max(0.0, shape.radius), w, h)
        for cx, cy, start in ((w - r, h - r, 0), (r - w, h - r, 90), (r - w, r - h, 180), (w - r, r - h, 270)):
            for i in range(17 if r > 0 else 1):
                a = math.radians(start + i * 90 / 16)
                local.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    a = math.radians(shape.rotation)
    return [(x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)) for x, y in local]


def render_shape(overlay: GraphicOverlay, frame_w: int, frame_h: int, out_path: Path, k: float) -> Path:
    import cv2
    import numpy as np

    s = overlay.shape or ShapeStyle()
    scale = OVERSAMPLE * k
    cx, cy = (frame_w / 2 + overlay.x * k) * OVERSAMPLE, (frame_h / 2 + overlay.y * k) * OVERSAMPLE
    # El centro del primer píxel está en 0.5: OpenCV lo cuenta en 0. Se usan 4 bits de fracción.
    points = np.array([[(cx + x * scale - 0.5) * 16, (cy + y * scale - 0.5) * 16] for x, y in shape_outline(s)])
    points = np.round(points).astype(np.int32).reshape(-1, 1, 2)
    big = (frame_h * OVERSAMPLE, frame_w * OVERSAMPLE)

    def cover(draw) -> np.ndarray:
        mask = np.zeros(big, np.uint8)
        draw(mask)
        return cv2.resize(mask, (frame_w, frame_h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255

    def color(hex_color: str) -> np.ndarray:
        h = hex_color.lstrip("#").ljust(6, "0")
        return np.array([int(h[i : i + 2], 16) for i in (4, 2, 0)], np.float32)

    alpha = cover(lambda m: cv2.fillPoly(m, [points], 255, cv2.LINE_8, 4)) * s.fillOpacity
    rgb = np.broadcast_to(color(s.fill), (*alpha.shape, 3))
    if s.strokeWidth > 0:
        line = cover(lambda m: cv2.polylines(m, [points], True, 255, max(1, round(s.strokeWidth * scale)), cv2.LINE_8, 4))
        total = line + alpha * (1 - line)
        rgb = (color(s.strokeColor) * line[..., None] + rgb * (alpha * (1 - line))[..., None]) / np.maximum(total, 1e-6)[..., None]
        alpha = total
    image = np.dstack([rgb, alpha * 255])
    out_path.write_bytes(cv2.imencode(".png", np.round(image).clip(0, 255).astype(np.uint8))[1].tobytes())
    return out_path
