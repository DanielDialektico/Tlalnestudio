"""
Dibuja en la tarjeta gráfica, sin ventana, los mismos sombreadores que usa el monitor.

Un contexto de OpenGL solo sirve en el hilo que lo creó: todo pasa por un hilo propio que dura lo que el worker.
"""
from __future__ import annotations

import sys
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, TypeVar

from .mask_shape import MASK_DEFAULTS, has_mask, parse_points
from .shaders import Shader, effects, part, transitions

T = TypeVar("T")
_THREAD = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tlalne-gl")
_VERTEX = "#version 330 core\nin vec2 pos; out vec2 uv; uniform float grow_uv;\nvoid main() { uv = pos * 0.5 * grow_uv + 0.5; gl_Position = vec4(pos, 0.0, 1.0); }"
_COPY = "in vec2 uv; out vec4 color; uniform sampler2D image; uniform vec2 px;\nvoid main() { color = texture(image, uv); if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) color.a = 0.0; }"
_MASK_MIX = "void main() { vec2 p = (uv - 0.5) / grow + 0.5; color = mix(texture(before, p), texture(image, p), maskAt(uv)); }"


class GlUnavailable(RuntimeError):
    pass


class _Gpu:
    def __init__(self) -> None:
        try:
            import moderngl

            self.ctx = moderngl.create_context(standalone=True, **({} if sys.platform in ("win32", "darwin") else {"backend": "egl"}))
        except Exception as exc:  # noqa: BLE001
            raise GlUnavailable(f"La exportación de este efecto necesita OpenGL 3.3 y no se pudo abrir: {exc}") from exc
        import struct

        self.ctx.disable(moderngl.BLEND)
        self.quad = self.ctx.buffer(struct.pack("6f", -1, -1, 3, -1, -1, 3))
        self.programs: dict[str, tuple[Any, Any]] = {}
        self.size = (0, 0)
        self.targets: list[tuple[Any, Any]] = []
        self.inputs: dict[int, Any] = {}

    def program(self, key: str, code: Callable[[], str]) -> tuple[Any, Any]:
        if key not in self.programs:
            program = self.ctx.program(vertex_shader=_VERTEX, fragment_shader="#version 330 core\n" + code())
            self.programs[key] = program, self.ctx.vertex_array(program, [(self.quad, "2f", "pos")])
        return self.programs[key]

    def prepare(self, size: tuple[int, int]) -> None:
        if size == self.size:
            return
        for texture, frame in self.targets:
            frame.release()
            texture.release()
        self.size, self.targets = size, []
        for _ in range(4):
            texture = self._texture(size)
            self.targets.append((texture, self.ctx.framebuffer(color_attachments=[texture])))

    def _texture(self, size: tuple[int, int]) -> Any:
        texture = self.ctx.texture(size, 4)
        texture.repeat_x = texture.repeat_y = False
        return texture

    def upload(self, slot: int, size: tuple[int, int], pixels: bytes | memoryview) -> Any:
        texture = self.inputs.get(slot)
        if texture is None or texture.size != size:
            if texture is not None:
                texture.release()
            texture = self.inputs[slot] = self._texture(size)
        texture.write(pixels)
        return texture

    def draw(self, key: str, code: Callable[[], str], uniforms: dict[str, Any], textures: dict[str, Any], held: set[int]) -> Any:
        program, vertices = self.program(key, code)
        busy = {id(t) for t in textures.values()} | held
        texture, frame = next(t for t in self.targets if id(t[0]) not in busy)
        for unit, (name, source) in enumerate(textures.items()):
            if name in program:
                source.use(unit)
                program[name].value = unit
        for name, value in uniforms.items():
            if name in program:
                program[name].value = value
        frame.use()
        self.ctx.viewport = (0, 0, *self.size)
        vertices.render()
        return texture

    def read(self, texture: Any) -> bytes:
        return next(f for t, f in self.targets if t is texture).read(components=4, alignment=1)


_gpu: _Gpu | None = None


def on_gpu(work: Callable[[_Gpu], T]) -> T:
    def run() -> T:
        global _gpu
        if _gpu is None:
            _gpu = _Gpu()
        return work(_gpu)

    return _THREAD.submit(run).result()


def shader_values(shader: Shader, params: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, default in shader.defaults.items():
        value = params.get(key, default)
        if isinstance(default, str):
            clean = str(value).lstrip("#")
            clean = clean if len(clean) == 6 and all(c in "0123456789abcdefABCDEF" for c in clean) else default[1:]
            out[key] = tuple(int(clean[i : i + 2], 16) / 255 for i in (0, 2, 4))
        else:
            out[key] = float(value)
    return out


def mask_uniforms(params: dict[str, Any], size: tuple[float, float]) -> dict[str, Any] | None:
    """Espejo de `maskUniforms` en maskShape.ts. `size` es el tamaño del clip en píxeles del proyecto."""
    if not has_mask(params):
        return None
    m = {**MASK_DEFAULTS, **params}
    half = (max(0.5, m["maskW"] / 200 * size[0]), max(0.5, m["maskH"] / 200 * size[1]))
    points = parse_points(str(m["maskPoints"])) if m["maskShape"] == "path" else []
    import math

    flat = [(x * half[0], y * half[1]) for x, y in points]
    return {
        "shape": {"rect": 1.0, "path": 2.0}.get(m["maskShape"], 0.0), "center": (m["maskX"] / 100 * size[0], m["maskY"] / 100 * size[1]),
        "extent": half, "angle": math.radians(m["maskRotation"]), "feather": max(1.0, m["maskFeather"]), "expansion": m["maskExpansion"],
        "corner": min(max(0.0, m["maskRadius"]), *half), "amount": m["maskOpacity"], "invert": float(bool(m["maskInvert"])),
        "count": float(len(points)), "pts": flat + [(0.0, 0.0)] * (32 - len(flat)),
    }  # fmt: skip


def effect_code(shader: Shader) -> str:
    return part("common") + part("effect_head") + shader.code + part("effect_tail")


def transition_code(shader: Shader) -> str:
    return part("common") + part("transition_head") + shader.code + part("transition_tail")


def render_effects(
    pixels: bytes | memoryview,
    size: tuple[int, int],
    out_size: tuple[int, int],
    project_size: tuple[float, float],
    grow: float,
    ops: list[tuple[str, dict[str, Any], float]],
    duration: float,
) -> bytes:
    """Aplica `ops` (tipo, parámetros, segundo del clip) a una imagen RGBA. `out_size` mide `grow` veces `size`."""
    catalog = effects()

    def work(gpu: _Gpu) -> bytes:
        gpu.prepare(out_size)
        base = {"px": (1 / project_size[0], 1 / project_size[1]), "duration": max(duration, 1e-3), "grow_uv": grow, "grow": grow}
        image = gpu.draw("copy", lambda: _COPY, base, {"image": gpu.upload(0, size, pixels)}, set())
        for kind, params, time in ops:
            shader, before = catalog[kind], image
            values = {**base, **shader_values(shader, params), "time": time}
            for n in range(shader.passes):
                image = gpu.draw(f"fx:{kind}", lambda: effect_code(shader), {**values, "stage": float(n)}, {"image": image, "original": before}, {id(before)})
            mask = mask_uniforms(params, project_size)
            if mask:
                code = "in vec2 uv; out vec4 color; uniform sampler2D image, before; uniform vec2 px; uniform float grow;\n" + part("mask") + _MASK_MIX
                image = gpu.draw("mask", lambda: code, {**base, **mask}, {"image": image, "before": before}, {id(before)})
        return gpu.read(image)

    return on_gpu(work)


def render_transition(
    kind: str, params: dict[str, Any], progress: float, a: bytes | None, b: bytes | None, size: tuple[int, int], project_size: tuple[float, float], time: float, duration: float
) -> bytes:
    """Mezcla dos imágenes RGBA con la opacidad ya multiplicada. Sin una de ellas, ese lado es transparente."""
    shader = transitions()[kind]

    def work(gpu: _Gpu) -> bytes:
        gpu.prepare(size)
        empty = bytes(size[0] * size[1] * 4) if a is None or b is None else b""
        textures = {"imageA": gpu.upload(1, size, a or empty), "imageB": gpu.upload(2, size, b or empty)}
        uniforms = {
            **shader_values(shader, params), "px": (1 / project_size[0], 1 / project_size[1]), "grow_uv": 1.0,
            "progress": progress, "time": time, "duration": max(duration, 1e-3),
        }  # fmt: skip
        return gpu.read(gpu.draw(f"tr:{kind}", lambda: transition_code(shader), uniforms, textures, set()))

    return on_gpu(work)
