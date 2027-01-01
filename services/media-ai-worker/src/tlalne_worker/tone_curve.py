"""Curvas RGB. Espejo de `engine/toneCurve.ts`: si cambias una, cambia la otra."""

from __future__ import annotations

import math
from typing import Callable

MAX_CURVE_POINTS = 16
Points = list[tuple[float, float]]


def parse_curve(text: str) -> Points:
    found: Points = []
    for part in str(text).split(";"):
        try:
            x, y = (float(v) for v in part.split(","))
        except ValueError:
            continue
        if math.isfinite(x) and math.isfinite(y):
            found.append((min(1.0, max(0.0, x)), min(1.0, max(0.0, y))))
    found.sort(key=lambda p: p[0])
    points = [p for i, p in enumerate(found) if i == 0 or p[0] - found[i - 1][0] > 1e-4][:MAX_CURVE_POINTS]
    return points if len(points) >= 2 else [(0.0, 0.0), (1.0, 1.0)]


def curve_function(points: Points) -> Callable[[float], float]:
    """Cúbica monótona de Fritsch y Carlson: suave y sin pasarse de los puntos."""
    n = len(points)
    slope = [(b[1] - a[1]) / (b[0] - a[0]) for a, b in zip(points, points[1:])]
    m = [slope[0], *(0.0 if a * b <= 0 else (a + b) / 2 for a, b in zip(slope, slope[1:])), slope[-1]]
    for i, d in enumerate(slope):
        if d == 0:
            m[i] = m[i + 1] = 0.0
            continue
        size = math.hypot(m[i] / d, m[i + 1] / d)
        if size > 3:
            m[i] *= 3 / size
            m[i + 1] *= 3 / size

    def at(x: float) -> float:
        if x <= points[0][0]:
            return points[0][1]
        if x >= points[n - 1][0]:
            return points[n - 1][1]
        i = 0
        while x > points[i + 1][0]:
            i += 1
        h = points[i + 1][0] - points[i][0]
        t = (x - points[i][0]) / h
        t2, t3 = t * t, t * t * t
        y = (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * m[i + 1]
        return min(1.0, max(0.0, y))

    return at


def curve_cube(params: dict[str, str]) -> str:
    """Archivo .cube de una dimensión: primero la curva de cada canal y después la maestra."""
    master = curve_function(parse_curve(params["master"]))
    own = [curve_function(parse_curve(params[k])) for k in ("red", "green", "blue")]
    rows = [" ".join(f"{math.floor(master(f(i / 255)) * 255 + 0.5) / 255:.6f}" for f in own) for i in range(256)]
    return "LUT_1D_SIZE 256\n" + "\n".join(rows) + "\n"
