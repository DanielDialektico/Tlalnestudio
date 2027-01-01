"""
Diseño de los subtítulos quemados: caja, barra de color y texto.

Es el espejo de `apps/desktop/src/engine/subtitleLayout.ts`. El monitor dibuja estas
mismas medidas en SVG y aquí se convierten en eventos ASS con posición exacta.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Callable

from .models import SubtitleCue, SubtitleStyle
from .overlays import BRAND_DIR

FONTS_DIR = BRAND_DIR / "fonts"


@dataclass(frozen=True)
class SubtitleLook:
    font: str
    file: str
    background_alpha: float
    bar: str


LOOKS: dict[str, SubtitleLook] = {
    "dialektico-classic": SubtitleLook("Tlalne Rubik 600", "Rubik-600.ttf", 0.78, "#E8B04B"),
    "dialektico-karaoke": SubtitleLook("Tlalne Rubik 700", "Rubik-700.ttf", 0.72, "#FF66CC"),
    "dialektico-pixel": SubtitleLook("Determination Mono Web", "DeterminationMonoWeb.ttf", 0.9, "#3FE0D0"),
}
BACKGROUND = "#0F0912"


class FontMetrics:
    """Lo mínimo de un TTF: ancho de avance de cada carácter y descenso."""

    def __init__(self, path: Path) -> None:
        data = path.read_bytes()
        tables = {}
        for i in range(struct.unpack_from(">H", data, 4)[0]):
            tag, _, offset, _ = struct.unpack_from(">4sIII", data, 12 + 16 * i)
            tables[tag.decode("latin-1")] = offset
        self.units = struct.unpack_from(">H", data, tables["head"] + 18)[0]
        # libass toma la altura de línea de usWinAscent y usWinDescent.
        self.ascent, self.descent = struct.unpack_from(">HH", data, tables["OS/2"] + 74)
        count = struct.unpack_from(">H", data, tables["hhea"] + 34)[0]
        self._advances = struct.unpack_from(">" + "Hh" * count, data, tables["hmtx"])[::2]
        self._glyphs = self._read_cmap(data, tables["cmap"])

    @staticmethod
    def _read_cmap(data: bytes, base: int) -> dict[int, int]:
        for i in range(struct.unpack_from(">H", data, base + 2)[0]):
            platform, _, offset = struct.unpack_from(">HHI", data, base + 4 + 8 * i)
            at = base + offset
            if platform not in (0, 3) or struct.unpack_from(">H", data, at)[0] != 4:
                continue
            seg = struct.unpack_from(">H", data, at + 6)[0] // 2
            ends = struct.unpack_from(f">{seg}H", data, at + 14)
            starts = struct.unpack_from(f">{seg}H", data, at + 16 + 2 * seg)
            deltas = struct.unpack_from(f">{seg}H", data, at + 16 + 4 * seg)
            ranges_at = at + 16 + 6 * seg
            ranges = struct.unpack_from(f">{seg}H", data, ranges_at)
            glyphs: dict[int, int] = {}
            for s in range(seg):
                for code in range(starts[s], min(ends[s], 0xFFFE) + 1):
                    if ranges[s] == 0:
                        glyph = (code + deltas[s]) & 0xFFFF
                    else:
                        glyph = struct.unpack_from(">H", data, ranges_at + 2 * s + ranges[s] + 2 * (code - starts[s]))[0]
                        glyph = (glyph + deltas[s]) & 0xFFFF if glyph else 0
                    if glyph:
                        glyphs[code] = glyph
            return glyphs
        return {}

    def width(self, text: str) -> float:
        """Ancho en em."""
        total = 0
        for ch in text:
            glyph = self._glyphs.get(ord(ch), 0)
            total += self._advances[min(glyph, len(self._advances) - 1)]
        return total / self.units


@lru_cache(maxsize=8)
def font_metrics(file: str) -> FontMetrics:
    return FontMetrics(FONTS_DIR / file)


@dataclass
class PlacedWord:
    text: str
    x: float
    index: int


@dataclass
class PlacedLine:
    baseline: float
    words: list[PlacedWord] = field(default_factory=list)


@dataclass
class SubtitleBox:
    x: float
    y: float
    width: float
    height: float
    bar: float
    size: float
    lines: list[PlacedLine]


def cue_words(cue: SubtitleCue, style: SubtitleStyle) -> list[list[str]]:
    """Palabras por párrafo. El karaoke usa las palabras con tiempo; el resto, el texto."""
    if style.preset == "dialektico-karaoke" and cue.words:
        return [[w.word.strip() for w in cue.words]]
    return [line.split() for line in cue.text.replace("\r", "").split("\n") if line.split()]


def layout_cue(
    paragraphs: list[list[str]], style: SubtitleStyle, frame_w: float, frame_h: float, measure: Callable[[str], float]
) -> SubtitleBox | None:
    """Coloca un subtítulo en un encuadre de `frame_w` x `frame_h`. `measure` devuelve anchos en em."""
    size = float(style.fontSize)
    pad_x, pad_y, line_h, bar = 0.55 * size, 0.2 * size, 1.25 * size, max(2.0, 0.12 * size)
    limit = frame_w * 0.84 - 2 * pad_x - bar
    space = measure(" ") * size

    rows: list[tuple[list[PlacedWord], float]] = []
    index = 0
    for words in paragraphs:
        row: list[PlacedWord] = []
        used = 0.0
        for word in words:
            w = measure(word) * size
            if row and used + space + w > limit:
                rows.append((row, used))
                row, used = [], 0.0
            x = used + space if row else 0.0
            row.append(PlacedWord(word, x, index))
            used = x + w
            index += 1
        if row:
            rows.append((row, used))
    if not rows:
        return None

    text_w = max(w for _, w in rows)
    width = text_w + 2 * pad_x + bar
    height = len(rows) * line_h + 2 * pad_y
    x = (frame_w - width) / 2
    if style.position == "top":
        y = frame_h * 0.08
    elif style.position == "center":
        y = (frame_h - height) / 2
    else:
        y = frame_h * 0.91 - height

    lines = []
    for n, (row, w) in enumerate(rows):
        left = x + bar + pad_x + (text_w - w) / 2
        for word in row:
            word.x += left
        lines.append(PlacedLine(y + pad_y + n * line_h + line_h / 2 + 0.35 * size, row))
    return SubtitleBox(x, y, width, height, bar, size, lines)


def _ass_time(seconds: float) -> str:
    cs = int(round(max(0.0, seconds) * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def _ass_color(hex_color: str) -> str:
    h = hex_color.lstrip("#")
    return f"&H{h[4:6]}{h[2:4]}{h[0:2]}&".upper()


def _ass_text(text: str) -> str:
    return text.replace("{", "(").replace("}", ")").replace("\\", "/")


def generate_burn_ass(
    cues: list[SubtitleCue], style: SubtitleStyle, width: int, height: int, project_size: tuple[int, int]
) -> str:
    unit = min(width / project_size[0], height / project_size[1])
    look = LOOKS.get(style.preset, LOOKS["dialektico-classic"])
    metrics = font_metrics(look.file)
    alpha = f"&H{round((1 - look.background_alpha) * 255):02X}&"
    events: list[str] = []

    def event(layer: int, start: float, end: float, body: str) -> None:
        if end - start >= 0.005:
            events.append(f"Dialogue: {layer},{_ass_time(start)},{_ass_time(end)},Text,,0,0,0,,{body}")

    def rect(x: float, y: float, w: float, h: float, color: str, a: str) -> str:
        # \\p4 dibuja en octavos de píxel.
        x0, y0, x1, y1 = (round(v * unit * 8) for v in (x, y, x + w, y + h))
        path = f"m {x0} {y0} l {x1} {y0} l {x1} {y1} l {x0} {y1}"
        return f"{{\\an7\\pos(0,0)\\1c{_ass_color(color)}\\1a{a}\\p4}}{path}"

    for cue in sorted(cues, key=lambda c: (c.startSec, c.endSec)):
        box = layout_cue(cue_words(cue, style), style, width / unit, height / unit, metrics.width)
        if box is None:
            continue
        event(0, cue.startSec, cue.endSec, rect(box.x + box.bar, box.y, box.width - box.bar, box.height, BACKGROUND, alpha))
        event(1, cue.startSec, cue.endSec, rect(box.x, box.y, box.bar, box.height, look.bar, "&H00&"))
        font_size = box.size * unit * (metrics.ascent + metrics.descent) / metrics.units
        drop = box.size * unit * metrics.descent / metrics.units

        def text(content: str, x: float, baseline: float, color: str) -> str:
            pos = f"\\pos({x * unit:.2f},{baseline * unit + drop:.2f})"
            return f"{{\\an1{pos}\\fs{font_size:.2f}\\1c{_ass_color(color)}}}{_ass_text(content)}"

        karaoke = style.preset == "dialektico-karaoke" and bool(cue.words)
        for line in box.lines:
            if not karaoke:
                event(2, cue.startSec, cue.endSec, text(" ".join(w.text for w in line.words), line.words[0].x, line.baseline, "#FFFFFF"))
                continue
            for word in line.words:
                switch = min(cue.endSec, max(cue.startSec, cue.words[word.index].startSec))
                event(2, cue.startSec, switch, text(word.text, word.x, line.baseline, "#FFFFFF"))
                event(2, switch, cue.endSec, text(word.text, word.x, line.baseline, style.highlightColor))

    return f"""[Script Info]
ScriptType: v4.00+
YCbCr Matrix: None
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes
Kerning: no

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Text,{look.font},40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + "\n".join(events) + "\n"
