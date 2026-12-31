from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Callable

from .media import BASE_DIR

LUTS_DIR = Path(os.environ.get("TLALNE_LUTS_DIR", str(BASE_DIR / "luts")))
LUTS_DIR.mkdir(parents=True, exist_ok=True)


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else 1.0 if x > 1.0 else x


def _s_curve(x: float, strength: float) -> float:
    return _clamp01(x + strength * (x - 0.5) * (1.0 - abs(2.0 * x - 1.0)))


def _write_cube(path: Path, title: str, size: int, fn: Callable[[float, float, float], tuple[float, float, float]]) -> None:
    lines = [
        f'TITLE "{title}"',
        f"LUT_3D_SIZE {size}",
        "DOMAIN_MIN 0.0 0.0 0.0",
        "DOMAIN_MAX 1.0 1.0 1.0",
    ]
    denom = float(size - 1)
    # Formato estándar .cube: R varía más rápido, luego G, luego B
    for bi in range(size):
        b = bi / denom
        for gi in range(size):
            g = gi / denom
            for ri in range(size):
                r = ri / denom
                rr, gg, bb = fn(r, g, b)
                lines.append(f"{_clamp01(rr):.6f} {_clamp01(gg):.6f} {_clamp01(bb):.6f}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


BUILTIN_LUTS: dict[str, tuple[str, str, Callable[[float, float, float], tuple[float, float, float]]]] = {
    "dialektico_noche": (
        "Dialéktico Noche (Frío + Cian)",
        "Sombras azul-violeta Noche (#0F0912) con acentos cian (#3FE0D0).",
        lambda r, g, b: (
            _s_curve(r, 0.22) * 0.94 + 0.01,
            _s_curve(g, 0.18) * 1.00 + 0.012 * (1.0 - g),
            _s_curve(b, 0.24) * 1.06 + 0.025 * (1.0 - b),
        ),
    ),
    "dialektico_pergamino": (
        "Dialéktico Pergamino (Cálido Editorial)",
        "Tonos sepia y ámbar suaves inspirados en Pergamino (#E9D3B0).",
        lambda r, g, b: (
            _s_curve(r, 0.12) * 1.05 + 0.03,
            _s_curve(g, 0.10) * 0.98 + 0.02,
            _s_curve(b, 0.08) * 0.84 + 0.01,
        ),
    ),
    "dialektico_cine_rojo": (
        "Dialéktico Cine Rojo (#730303)",
        "Alto contraste cinematográfico que realza rojos profundos.",
        lambda r, g, b: (
            _s_curve(r, 0.32) * 1.07,
            _s_curve(g, 0.28) * 0.94,
            _s_curve(b, 0.30) * 0.93,
        ),
    ),
}


def ensure_builtin_luts() -> None:
    for lut_id, (title, _desc, fn) in BUILTIN_LUTS.items():
        path = LUTS_DIR / f"{lut_id}.cube"
        if not path.exists():
            _write_cube(path, title, 17, fn)


def list_luts() -> list[dict]:
    ensure_builtin_luts()
    items: list[dict] = []
    for p in sorted(LUTS_DIR.glob("*.cube")):
        lut_id = p.stem
        if lut_id in BUILTIN_LUTS:
            name, desc, _ = BUILTIN_LUTS[lut_id]
            builtin = True
        else:
            name = lut_id.replace("_", " ").title()
            desc = "LUT personalizado subido por el usuario."
            builtin = False
        items.append({
            "id": lut_id,
            "name": name,
            "description": desc,
            "builtin": builtin,
            "url": f"/api/luts/{lut_id}",
        })
    return items


def get_lut_path(lut_id: str) -> Path | None:
    ensure_builtin_luts()
    safe_id = "".join(c for c in lut_id if c.isalnum() or c in "-_")
    if not safe_id:
        return None
    path = LUTS_DIR / f"{safe_id}.cube"
    return path if path.exists() else None


def save_custom_lut(filename: str, content: bytes) -> dict:
    ensure_builtin_luts()
    text = content.decode("utf-8", errors="ignore")
    if "LUT_3D_SIZE" not in text:
        raise ValueError("El archivo no parece ser una LUT 3D .cube válida (falta LUT_3D_SIZE).")
    stem = "".join(c if c.isalnum() or c in "-_" else "_" for c in Path(filename).stem).strip("_") or "custom"
    lut_id = f"user_{stem}_{uuid.uuid4().hex[:6]}"
    target = LUTS_DIR / f"{lut_id}.cube"
    target.write_text(text, encoding="utf-8")
    return {
        "id": lut_id,
        "name": Path(filename).stem,
        "description": "LUT personalizado subido por el usuario.",
        "builtin": False,
        "url": f"/api/luts/{lut_id}",
    }
