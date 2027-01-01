"""
Estado animado de un clip en cada instante.

Es el espejo en Python de `apps/desktop/src/engine/keyframes.ts` y
`apps/desktop/src/engine/presentation.ts`: el monitor y la exportación deben
usar las mismas fórmulas. Si cambias una, cambia la otra.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

from .models import Keyframe, TimelineClip
from .shaders import transitions

NAMED_BEZIERS: dict[str, tuple[float, float, float, float]] = {
    "ease-in": (0.42, 0.0, 1.0, 1.0),
    "ease-out": (0.0, 0.0, 0.58, 1.0),
    "ease-in-out": (0.42, 0.0, 0.58, 1.0),
}

# Las amplitudes de glitch y pixelize se definen sobre un encuadre de 640 px de ancho.
TRANSITION_BASE_WIDTH = 640.0


def _cubic_coord(u: float, p1: float, p2: float) -> float:
    inv = 1.0 - u
    return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u


def _cubic_deriv(u: float, p1: float, p2: float) -> float:
    inv = 1.0 - u
    return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2)


def solve_cubic_bezier(x: float, x1: float, y1: float, x2: float, y2: float) -> float:
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    u = x
    for _ in range(8):
        err = _cubic_coord(u, x1, x2) - x
        if abs(err) < 1e-5:
            break
        d = _cubic_deriv(u, x1, x2)
        if abs(d) < 1e-6:
            break
        u = min(1.0, max(0.0, u - err / d))
    return _cubic_coord(u, y1, y2)


def apply_easing(t: float, easing: str, bezier: list[float] | None = None) -> float:
    t = min(1.0, max(0.0, t))
    if easing == "linear":
        return t
    if easing == "hold":
        return 0.0
    if easing == "cubic-bezier":
        points = bezier if bezier and len(bezier) == 4 else (0.42, 0.0, 0.58, 1.0)
        return solve_cubic_bezier(t, *points)
    return solve_cubic_bezier(t, *NAMED_BEZIERS[easing])


def evaluate_track(kfs: list[Keyframe] | None, local_t: float, fallback: float) -> float:
    if not kfs:
        return fallback
    ordered = sorted(kfs, key=lambda k: k.timeSec)
    if local_t <= ordered[0].timeSec:
        return ordered[0].value
    if local_t >= ordered[-1].timeSec:
        return ordered[-1].value
    for k0, k1 in zip(ordered, ordered[1:]):
        if k0.timeSec <= local_t <= k1.timeSec:
            if k0.easing == "hold":
                return k0.value
            span = max(1e-6, k1.timeSec - k0.timeSec)
            eased = apply_easing((local_t - k0.timeSec) / span, k0.easing, k0.bezier)
            return k0.value + (k1.value - k0.value) * eased
    return fallback


@dataclass(frozen=True)
class ClipState:
    """Valores de un clip en un instante. x, y y blur van en píxeles del proyecto."""

    x: float
    y: float
    scale: float
    rotation: float
    opacity: float
    brightness: float  # 1 normal, 0 negro (dip-to-black)
    blur: float  # desenfoque añadido por la transición
    hide_left: float  # fracción del encuadre oculta por wipe
    hide_right: float
    scale_y: float
    anchor_x: float  # px del proyecto a escala 1, desde el centro de la imagen
    anchor_y: float
    crop: tuple[float, float, float, float]  # izquierda, arriba, derecha, abajo, en % de la imagen

    @property
    def center(self) -> tuple[float, float]:
        """Centro de la imagen respecto al del encuadre, después de escalar y girar sobre el ancla."""
        a = math.radians(self.rotation)
        dx, dy = -self.anchor_x * self.scale, -self.anchor_y * self.scale_y
        return (
            self.x + dx * math.cos(a) - dy * math.sin(a),
            self.y + dx * math.sin(a) + dy * math.cos(a),
        )


def evaluate_clip_state(clip: TimelineClip, local_t: float, project_width: float) -> ClipState:
    kfs = clip.keyframes
    tr = clip.transform
    x = evaluate_track(kfs.get("x"), local_t, tr.x)
    y = evaluate_track(kfs.get("y"), local_t, tr.y)
    scale = evaluate_track(kfs.get("scale"), local_t, tr.scale)
    scale_y = evaluate_track(kfs.get("scaleY"), local_t, scale if tr.scaleY is None else tr.scaleY)
    anchor_x = evaluate_track(kfs.get("anchorX"), local_t, tr.anchorX)
    anchor_y = evaluate_track(kfs.get("anchorY"), local_t, tr.anchorY)
    base = clip.effects.crop
    left, top, right, bottom = (
        min(100.0, max(0.0, evaluate_track(kfs.get(name), local_t, value)))
        for name, value in (("cropLeft", base.left), ("cropTop", base.top), ("cropRight", base.right), ("cropBottom", base.bottom))
    )
    rotation = evaluate_track(kfs.get("rotation"), local_t, tr.rotation)
    opacity = min(1.0, max(0.0, evaluate_track(kfs.get("opacity"), local_t, tr.opacity)))
    brightness = 1.0
    blur = hide_left = hide_right = 0.0
    unit = project_width / TRANSITION_BASE_WIDTH
    full = clip.fullDurationSec or clip.durationSec

    for direction, transition, elapsed in (
        ("in", clip.transitionIn, local_t),
        ("out", clip.transitionOut, full - local_t),
    ):
        if transition.type == "none" or transition.durationSec <= 0.02:
            continue
        d = min(transition.durationSec, full * 0.5)
        p = min(1.0, max(0.0, elapsed / d))
        if p >= 1.0:
            continue
        rest = 1.0 - p
        entering = direction == "in"
        kind = transition.type
        # Una capa de ajuste no tiene imagen propia que barrer o girar: sus efectos aparecen poco a poco.
        if kind == "cross-dissolve" or (clip.adjustment and kind in transitions()):
            opacity *= p
        elif kind == "dip-to-black":
            brightness *= p
        elif kind == "slide-left":
            x += (rest if entering else -rest) * project_width
        elif kind in ("wipe-left", "wipe-right"):
            if (kind == "wipe-left") == entering:
                hide_right = max(hide_right, rest)
            else:
                hide_left = max(hide_left, rest)
        elif kind == "zoom-in":
            zoom = (0.65 + 0.35 * p) if entering else (1.0 + rest * 0.25)
            scale *= zoom
            scale_y *= zoom
            opacity *= p
        elif kind == "pixelize":
            blur += rest * 8.0 * unit
            opacity *= min(1.0, p * 1.4)
        elif kind == "glitch":
            x += (1.0 if entering else -1.0) * math.sin(p * 40.0) * rest * 28.0 * unit
            opacity *= min(1.0, p * 1.6)

    return ClipState(
        x, y, scale, rotation, opacity, brightness, blur, hide_left, hide_right,
        scale_y, anchor_x, anchor_y, (left, top, right, bottom),
    )  # fmt: skip


def _simplify(points: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    """Douglas-Peucker vertical: menos puntos sin desviarse más de `tol` en ninguna muestra."""
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi - lo < 2:
            continue
        t0, v0 = points[lo]
        t1, v1 = points[hi]
        slope = (v1 - v0) / (t1 - t0)
        worst, idx = 0.0, -1
        for i in range(lo + 1, hi):
            err = abs(points[i][1] - (v0 + slope * (points[i][0] - t0)))
            if err > worst:
                worst, idx = err, i
        if worst > tol:
            keep.add(idx)
            stack.extend(((lo, idx), (idx, hi)))
    return [points[i] for i in sorted(keep)]


def samples_to_expr(points: list[tuple[float, float]], tol: float) -> str:
    """Expresión FFmpeg en función de `t` que pasa por las muestras (árbol binario de tramos)."""
    values = [v for _, v in points]
    if max(values) - min(values) <= tol:
        return f"{values[0]:.5f}"
    pts = _simplify(points, tol)

    def segment(i: int) -> str:
        (t0, v0), (t1, v1) = pts[i], pts[i + 1]
        slope = (v1 - v0) / (t1 - t0)
        if abs(slope) < 1e-9:
            return f"{v0:.5f}"
        return f"({v0:.5f}+({slope:.6f})*(t-{t0:.6f}))"

    def tree(lo: int, hi: int) -> str:
        if hi - lo == 1:
            return segment(lo)
        mid = (lo + hi) // 2
        return f"if(lt(t,{pts[mid][0]:.6f}),{tree(lo, mid)},{tree(mid, hi)})"

    first_t, first_v = pts[0]
    last_t, last_v = pts[-1]
    return f"if(lt(t,{first_t:.6f}),{first_v:.5f},if(gt(t,{last_t:.6f}),{last_v:.5f},{tree(0, len(pts) - 1)}))"


def sample(fn: Callable[[float], float], times: list[float]) -> list[tuple[float, float]]:
    return [(t, fn(t)) for t in times]
