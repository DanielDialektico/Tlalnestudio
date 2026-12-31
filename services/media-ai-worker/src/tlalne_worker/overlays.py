from __future__ import annotations

from pathlib import Path

from .media import BASE_DIR
from .models import GraphicOverlay

CHARACTERS_DIR = BASE_DIR.parents[1] / "apps" / "desktop" / "public" / "brand" / "characters"

CHAR_FILES = {
    "mmerf": "mmerf.png",
    "dialektico": "dialektico_1.png",
    "aelacor": "aelacor_1.png",
    "kagnadi": "kagnadi_1.png",
}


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


def render_overlay_png(overlay: GraphicOverlay, frame_w: int, frame_h: int, out_path: Path) -> Path:
    """
    Genera una placa gráfica RGBA Códice Pixel con la muesca oficial de Dialéktico,
    tipografía legible y sprite pixel art de Griseam opcional.
    """
    import cv2
    import numpy as np

    canvas = np.zeros((frame_h, frame_w, 4), dtype=np.uint8)
    accent_bgra = _hex_to_bgra(overlay.accentColor, 255)
    panel_bgra = (32, 18, 27, 236)  # Panel #1B1220
    noche_bgra = (18, 9, 15, 240)   # Noche #0F0912
    white_bgra = (255, 255, 255, 255)
    perg_bgra = (176, 211, 233, 255)  # Pergamino #E9D3B0

    sc = max(0.4, float(frame_w) / 1280.0) * max(0.5, overlay.scale)
    font = cv2.FONT_HERSHEY_SIMPLEX

    if overlay.kind == "title-card":
        pw = min(frame_w - 40, int(round(760 * sc)))
        ph = min(frame_h - 40, int(round(190 * sc)))
        px = int(round((frame_w - pw) / 2 + overlay.x))
        py = int(round((frame_h - ph) / 2 + overlay.y))
    elif overlay.kind == "chapter-badge":
        pw = min(frame_w - 40, int(round(360 * sc)))
        ph = min(frame_h - 40, int(round(76 * sc)))
        px = int(round(48 * sc + overlay.x))
        py = int(round(44 * sc + overlay.y))
    elif overlay.kind == "outro-dialektico":
        pw = min(frame_w - 40, int(round(640 * sc)))
        ph = min(frame_h - 40, int(round(160 * sc)))
        px = int(round((frame_w - pw) / 2 + overlay.x))
        py = int(round((frame_h - ph) / 2 + overlay.y))
    elif overlay.kind == "rpg-dialog":
        pw = min(frame_w - 40, int(round(820 * sc)))
        ph = min(frame_h - 40, int(round(148 * sc)))
        px = int(round((frame_w - pw) / 2 + overlay.x))
        py = int(round(frame_h - ph - 52 * sc + overlay.y))
    else:  # lower-third
        pw = min(frame_w - 40, int(round(520 * sc)))
        ph = min(frame_h - 40, int(round(108 * sc)))
        px = int(round(52 * sc + overlay.x))
        py = int(round(frame_h - ph - 68 * sc + overlay.y))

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

    title_scale = max(0.5, 0.95 * sc) if overlay.kind in ("title-card", "outro-dialektico") else max(0.45, 0.72 * sc)
    sub_scale = max(0.35, 0.48 * sc)
    title_y = int(round(ph * (0.46 if overlay.subtitle else 0.58)))
    cv2.putText(card, overlay.title[:46], (text_x, title_y), font, title_scale, white_bgra, max(1, int(round(2 * sc))), cv2.LINE_AA)
    if overlay.subtitle:
        sub_y = min(ph - bar_h - 8, title_y + int(round(34 * sc)))
        cv2.putText(card, overlay.subtitle[:68], (text_x, sub_y), font, sub_scale, perg_bgra, max(1, int(round(1.4 * sc))), cv2.LINE_AA)

    _paste_rgba(canvas, card, px, py)
    cv2.imwrite(str(out_path), canvas)
    return out_path
