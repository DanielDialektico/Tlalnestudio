"""
Catálogo de efectos y transiciones escritos en GLSL.

`effects.glsl` y `transitions.glsl` son la única definición: el monitor los compila en WebGL y la
exportación en OpenGL. `apps/desktop/src/engine/shaders.ts` lee los mismos archivos con las mismas reglas.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

_DIR = Path(__file__).parent
_UNIFORM = re.compile(r"^(?:uniform )?(float|vec3) (\w+);\s*//#\s*(.+)$", re.M)


@dataclass(frozen=True)
class Shader:
    id: str
    code: str
    defaults: dict[str, Any]
    flags: frozenset[str] = field(default_factory=frozenset)
    passes: int = 1


def _default(kind: str, spec: str) -> Any:
    parts = [p.strip() for p in spec.split("|")]
    if kind == "vec3":
        return parts[1]
    if parts[1] == "toggle":
        return parts[2] == "1"
    return float(parts[2]) if len(parts) == 3 else float(parts[4])


def load(path: Path) -> dict[str, Shader]:
    out = {}
    for block in path.read_text(encoding="utf-8").split("\n//@ ")[1:]:
        header, code = block.split("\n", 1)
        parts = [p.strip() for p in header.split("|")]
        flags = [f.strip() for f in parts[5].split(",")] if len(parts) > 5 else []
        passes = next((int(f[7:]) for f in flags if f.startswith("passes=")), 1)
        out[parts[0]] = Shader(
            parts[0], code, {m[2]: _default(m[1], m[3]) for m in _UNIFORM.finditer(code)}, frozenset(flags), passes
        )
    return out


@lru_cache(maxsize=None)
def effects() -> dict[str, Shader]:
    return load(_DIR / "effects.glsl")


@lru_cache(maxsize=None)
def transitions() -> dict[str, Shader]:
    return load(_DIR / "transitions.glsl")


@lru_cache(maxsize=None)
def part(name: str) -> str:
    return (_DIR / f"{name}.glsl").read_text(encoding="utf-8")
