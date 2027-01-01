from __future__ import annotations

import math
import os
import subprocess
import tempfile
from pathlib import Path

from .media import BASE_DIR, find_binary
from .models import GraphicOverlay, TextStyle
from .shape_outline import render_shape

BRAND_DIR = BASE_DIR.parents[1] / "apps" / "desktop" / "public" / "brand"
CHARACTERS_DIR = BRAND_DIR / "characters"
TITLE_FONT = BRAND_DIR / "fonts" / "DeterminationMonoWeb.ttf"
SUBTITLE_FONT = BRAND_DIR / "fonts" / "Rubik-Regular.ttf"

CHAR_FILES = {
    "mmerf": "mmerf.png",
    "dialektico": "dialektico_1.png",
    "aelacor": "aelacor_1.png",
    "kagnadi": "kagnadi_1.png",
}


# Normal, negrita, cursiva y negrita cursiva. Espejo de `TEXT_FONTS` en `textLayout.ts`.
WINDOWS_FONTS = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
FONT_FILES: dict[str, tuple[str, ...]] = {
    "Arial": ("arial", "arialbd", "ariali", "arialbi"),
    "Comic Sans MS": ("comic", "comicbd", "comici", "comicz"),
    "Courier New": ("cour", "courbd", "couri", "courbi"),
    "Georgia": ("georgia", "georgiab", "georgiai", "georgiaz"),
    "Impact": ("impact",),
    "Segoe UI": ("segoeui", "segoeuib", "segoeuii", "segoeuiz"),
    "Times New Roman": ("times", "timesbd", "timesi", "timesbi"),
    "Trebuchet MS": ("trebuc", "trebucbd", "trebucit", "trebucbi"),
    "Verdana": ("verdana", "verdanab", "verdanai", "verdanaz"),
}


def _text_font(style: TextStyle) -> Path:
    if style.font == "Determination Mono":
        return TITLE_FONT
    names = FONT_FILES.get(style.font)
    if names:
        path = WINDOWS_FONTS / f"{names[(int(style.bold) + 2 * int(style.italic)) % len(names)]}.ttf"
        if path.exists():
            return path
    return SUBTITLE_FONT.with_name("Rubik-700.ttf") if style.bold else SUBTITLE_FONT


def _hex_to_bgra(hex_color: str, alpha: int = 255) -> tuple[int, int, int, int]:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return (3, 3, 115, alpha)  # Rojo Dialéktico #730303
    return (int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16), alpha)


def _apply_stepped_notch(img, notch_w: int, notch_h: int) -> None:
    """Recorta la muesca escalonada oficial Dialéktico en la esquina superior derecha."""
    h, w = img.shape[:2]
    nw = min(notch_w, w // 6)
    nh = min(notch_h, h // 4)
    img[0:nh, w - nw : w, 3] = 0
    img[nh : nh * 2, w - (nw // 2) : w, 3] = 0


def _paste_rgba(dst, src, x: int, y: int) -> None:
    dh, dw = dst.shape[:2]
    sh, sw = src.shape[:2]
    if x >= dw or y >= dh or x + sw <= 0 or y + sh <= 0:
        return
    sx0 = max(0, -x)
    sy0 = max(0, -y)
    dx0 = max(0, x)
    dy0 = max(0, y)
    cw = min(sw - sx0, dw - dx0)
    ch = min(sh - sy0, dh - dy0)
    if cw <= 0 or ch <= 0:
        return

    src_crop = src[sy0 : sy0 + ch, sx0 : sx0 + cw].astype("float32")
    dst_crop = dst[dy0 : dy0 + ch, dx0 : dx0 + cw].astype("float32")
    a = src_crop[:, :, 3:4] / 255.0
    dst_crop[:, :, :3] = src_crop[:, :, :3] * a + dst_crop[:, :, :3] * (1.0 - a)
    dst_crop[:, :, 3:4] = (a * 255.0 + dst_crop[:, :, 3:4] * (1.0 - a)).clip(0, 255)
    dst[dy0 : dy0 + ch, dx0 : dx0 + cw] = dst_crop.astype("uint8")


def _filter_path(path: Path) -> str:
    return str(path.resolve()).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def _draw_texts(png: Path, texts: list[tuple[str, Path, float, str, int, int]]) -> bool:
    """Escribe (texto, fuente, tamaño, color, x, línea base) con FFmpeg, que sí admite acentos y las fuentes de marca."""
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg or not all(font.exists() for _, font, *_ in texts):
        return False
    with tempfile.TemporaryDirectory(prefix="tlalne_text_") as tmp:
        filters = []
        for n, (text, font, size, color, x, baseline) in enumerate(texts):
            text_file = Path(tmp) / f"{n}.txt"
            text_file.write_text(text, encoding="utf-8")
            filters.append(
                f"drawtext=fontfile='{_filter_path(font)}':textfile='{_filter_path(text_file)}':expansion=none"
                f":fontsize={size:.2f}:fontcolor={color}:x={x}:y={baseline}-max_glyph_a"
            )
        result = Path(tmp) / "out.png"
        cmd = [ffmpeg, "-y", "-v", "error", "-i", str(png), "-vf", ",".join(filters), "-frames:v", "1", "-update", "1", str(result)]
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30, check=False)
        if res.returncode != 0 or not result.exists():
            return False
        png.write_bytes(result.read_bytes())
    return True


def _text_mask(lines: list[tuple[str, float]], font: Path, size: float, x: str, border: int, w: int, h: int, tmp: Path):
    """Cobertura (0 a 1) de las líneas (texto, línea base), con su contorno si `border` es mayor que 0."""
    import cv2
    import numpy as np

    filters = []
    for n, (text, baseline) in enumerate(lines):
        text_file = tmp / f"{n}.txt"
        text_file.write_text(text, encoding="utf-8")
        filters.append(
            f"drawtext=fontfile='{_filter_path(font)}':textfile='{_filter_path(text_file)}':expansion=none:fontsize={size:.2f}"
            f":fontcolor=white:borderw={border}:bordercolor=white:x={x}:y={round(baseline)}-max_glyph_a"
        )
    out = tmp / "mask.png"
    out.unlink(missing_ok=True)
    cmd = [str(find_binary("ffmpeg")), "-y", "-v", "error", "-f", "lavfi", "-i", f"color=black:s={w}x{h}:d=1,format=gbrp"]
    subprocess.run([*cmd, "-vf", ",".join(filters), "-frames:v", "1", "-update", "1", str(out)], stdin=subprocess.DEVNULL, capture_output=True, timeout=60, check=True)
    return cv2.imread(str(out), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255.0


def _render_text(overlay: GraphicOverlay, frame_w: int, frame_h: int, out_path: Path, k: float) -> Path:
    """Texto libre. La posición es la misma que calcula `computeTextLayout` en `textLayout.ts`."""
    import cv2
    import numpy as np

    st = overlay.textStyle or TextStyle()
    size = st.size * overlay.scale * k
    step = size * st.lineHeight
    anchor_x = frame_w / 2 + overlay.x * k
    texts = overlay.title.replace("\r", "").split("\n")
    first = frame_h / 2 + overlay.y * k - (len(texts) - 1) * step / 2 + size * 0.35
    lines = [(text, first + i * step) for i, text in enumerate(texts) if text.strip()]
    shift = {"left": 0.0, "center": 0.5, "right": 1.0}[st.align]

    rgb = np.zeros((frame_h, frame_w, 3), np.float32)
    alpha = np.zeros((frame_h, frame_w), np.float32)

    def paint(coverage, color: str) -> None:
        nonlocal rgb, alpha
        out = coverage + alpha * (1 - coverage)
        ink = np.array(_hex_to_bgra(color)[:3], np.float32)
        rgb = (ink * coverage[..., None] + rgb * (alpha * (1 - coverage))[..., None]) / np.maximum(out, 1e-6)[..., None]
        alpha = out

    if lines:
        font = _text_font(st)
        x = f"{anchor_x:.2f}-text_w*{shift}"
        with tempfile.TemporaryDirectory(prefix="tlalne_text_") as tmp:
            fill = _text_mask(lines, font, size, x, 0, frame_w, frame_h, Path(tmp))
            border = round(st.strokeWidth * overlay.scale * k)
            body = _text_mask(lines, font, size, x, border, frame_w, frame_h, Path(tmp)) if border else fill
            if st.backgroundOpacity > 0:
                # El ancho se mide aparte para que el fondo no se corte si el texto se sale del cuadro.
                width = max(_line_width(text, font, size, Path(tmp)) for text, _ in lines)
                pad = size * 0.25
                x0, y0 = anchor_x - width * shift - pad, first - size * 0.75 - pad
                x1, y1 = x0 + width + pad * 2, y0 + (len(texts) - 1) * step + size * 0.95 + pad * 2
                box = np.zeros_like(alpha)
                box[max(0, round(y0)) : max(0, round(y1)), max(0, round(x0)) : max(0, round(x1))] = st.backgroundOpacity
                paint(box, st.backgroundColor)
            if st.shadowOpacity > 0:
                angle, distance = math.radians(st.shadowAngle), st.shadowDistance * overlay.scale * k
                move = np.float32([[1, 0, math.sin(angle) * distance], [0, 1, -math.cos(angle) * distance]])
                paint(cv2.warpAffine(body, move, (frame_w, frame_h)) * st.shadowOpacity, st.shadowColor)
            if border:
                paint(body, st.strokeColor)
            paint(fill, st.color)

    cv2.imwrite(str(out_path), np.dstack([rgb, alpha * 255.0]).round().clip(0, 255).astype(np.uint8))
    return out_path


def _line_width(text: str, font: Path, size: float, tmp: Path) -> float:
    """Ancho de una línea completa, medido en un lienzo donde siempre cabe."""
    import numpy as np

    canvas_w = min(16000, int(len(text) * size * 1.3 + size * 2))
    mask = _text_mask([(text, size * 1.5)], font, size, "0", 0, canvas_w, int(size * 2.5), tmp)
    columns = np.flatnonzero(mask.max(axis=0) > 0.5)
    return float(columns[-1] + 1 + columns[0]) if len(columns) else 0.0


def render_overlay_png(
    overlay: GraphicOverlay, frame_w: int, frame_h: int, out_path: Path, offset_scale: float = 1.0
) -> Path:
    """
    La geometría es la misma que usa el monitor en `apps/desktop/src/engine/overlayLayout.ts`.
    `offset_scale` convierte x e y de píxeles del proyecto a píxeles de salida.

    Genera una placa gráfica RGBA Códice Pixel con la muesca oficial de Dialéktico,
    tipografía legible y sprite pixel art de Griseam opcional.
    """
    import cv2
    import numpy as np

    if overlay.kind == "text":
        return _render_text(overlay, frame_w, frame_h, out_path, offset_scale)
    if overlay.kind == "shape":
        return render_shape(overlay, frame_w, frame_h, out_path, offset_scale)

    canvas = np.zeros((frame_h, frame_w, 4), dtype=np.uint8)
    accent_bgra = _hex_to_bgra(overlay.accentColor, 255)
    panel_bgra = (32, 18, 27, 236)  # Panel #1B1220
    noche_bgra = (18, 9, 15, 240)   # Noche #0F0912
    white_bgra = (255, 255, 255, 255)
    perg_bgra = (176, 211, 233, 255)  # Pergamino #E9D3B0

    sc = max(0.4, float(frame_w) / 1280.0) * max(0.5, overlay.scale)
    ox = overlay.x * offset_scale
    oy = overlay.y * offset_scale

    if overlay.kind == "title-card":
        pw = min(frame_w - 40, int(round(760 * sc)))
        ph = min(frame_h - 40, int(round(190 * sc)))
        px = int(round((frame_w - pw) / 2 + ox))
        py = int(round((frame_h - ph) / 2 + oy))
    elif overlay.kind == "chapter-badge":
        pw = min(frame_w - 40, int(round(360 * sc)))
        ph = min(frame_h - 40, int(round(76 * sc)))
        px = int(round(48 * sc + ox))
        py = int(round(44 * sc + oy))
    elif overlay.kind == "outro-dialektico":
        pw = min(frame_w - 40, int(round(640 * sc)))
        ph = min(frame_h - 40, int(round(160 * sc)))
        px = int(round((frame_w - pw) / 2 + ox))
        py = int(round((frame_h - ph) / 2 + oy))
    elif overlay.kind == "rpg-dialog":
        pw = min(frame_w - 40, int(round(820 * sc)))
        ph = min(frame_h - 40, int(round(148 * sc)))
        px = int(round((frame_w - pw) / 2 + ox))
        py = int(round(frame_h - ph - 52 * sc + oy))
    else:  # lower-third
        pw = min(frame_w - 40, int(round(520 * sc)))
        ph = min(frame_h - 40, int(round(108 * sc)))
        px = int(round(52 * sc + ox))
        py = int(round(frame_h - ph - 68 * sc + oy))

    pw = max(120, pw)
    ph = max(48, ph)
    card = np.zeros((ph, pw, 4), dtype=np.uint8)
    card[:, :] = noche_bgra if overlay.kind == "title-card" else panel_bgra

    bar_w = max(4, int(round(8 * sc)))
    card[:, 0:bar_w] = accent_bgra
    bar_h = max(4, int(round(6 * sc)))
    card[ph - bar_h : ph, :] = accent_bgra
    _apply_stepped_notch(card, max(12, int(round(18 * sc))), max(6, int(round(9 * sc))))

    text_x = bar_w + int(round(22 * sc))
    if overlay.character != "none" and overlay.character in CHAR_FILES:
        char_path = CHARACTERS_DIR / CHAR_FILES[overlay.character]
        if char_path.exists():
            sprite = cv2.imread(str(char_path), cv2.IMREAD_UNCHANGED)
            if sprite is not None:
                if sprite.shape[2] == 3:
                    sprite = cv2.cvtColor(sprite, cv2.COLOR_BGR2BGRA)
                target_sh = max(32, ph - int(round(24 * sc)))
                ratio = target_sh / max(1, sprite.shape[0])
                target_sw = max(24, int(round(sprite.shape[1] * ratio)))
                sprite_rs = cv2.resize(sprite, (target_sw, target_sh), interpolation=cv2.INTER_NEAREST)
                _paste_rgba(card, sprite_rs, bar_w + int(round(10 * sc)), (ph - target_sh) // 2)
                text_x = bar_w + target_sw + int(round(26 * sc))

    big = overlay.kind in ("title-card", "outro-dialektico")
    title_size = (30 if big else 23) * sc
    sub_size = 15 * sc
    title_y = int(round(ph * (0.46 if overlay.subtitle else 0.58)))
    sub_y = min(ph - bar_h - 8, title_y + int(round(34 * sc)))
    title, subtitle = overlay.title[:46], overlay.subtitle[:68]

    texts = []
    if title:
        texts.append((title, TITLE_FONT, title_size, "white", px + text_x, py + title_y))
    if subtitle:
        texts.append((subtitle, SUBTITLE_FONT, sub_size, "0xE9D3B0", px + text_x, py + sub_y))

    _paste_rgba(canvas, card, px, py)
    cv2.imwrite(str(out_path), canvas)
    if texts and not _draw_texts(out_path, texts):
        # Sin drawtext en FFmpeg: letra básica de OpenCV, que no tiene acentos.
        font = cv2.FONT_HERSHEY_SIMPLEX
        for text, _, size, color, x, baseline in texts:
            bgra = white_bgra if color == "white" else perg_bgra
            cv2.putText(canvas, text, (x, baseline), font, size / 31.0, bgra, max(1, int(round(1.6 * sc))), cv2.LINE_AA)
        cv2.imwrite(str(out_path), canvas)
    return out_path
