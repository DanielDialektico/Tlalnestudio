import type { SubtitleCue, SubtitlePreset, SubtitleStyle } from '../types/project';

/**
 * Diseño de los subtítulos quemados, en píxeles del proyecto.
 * Es el espejo de `tlalne_worker/subtitle_layout.py`: si cambias una, cambia la otra.
 */
export interface SubtitleLook {
  font: string;
  background: string;
  bar: string;
}

export const SUBTITLE_LOOKS: Record<SubtitlePreset, SubtitleLook> = {
  'dialektico-classic': { font: 'Tlalne Rubik 600', background: 'rgba(15,9,18,0.78)', bar: '#E8B04B' },
  'dialektico-karaoke': { font: 'Tlalne Rubik 700', background: 'rgba(15,9,18,0.72)', bar: '#FF66CC' },
  'dialektico-pixel': { font: 'Determination', background: 'rgba(15,9,18,0.9)', bar: '#3FE0D0' },
};

export interface PlacedWord {
  text: string;
  x: number;
  index: number;
}

export interface SubtitleBox {
  x: number;
  y: number;
  width: number;
  height: number;
  bar: number;
  size: number;
  lines: { baseline: number; words: PlacedWord[] }[];
}

export function cueWords(cue: SubtitleCue, style: SubtitleStyle): string[][] {
  if (style.preset === 'dialektico-karaoke' && cue.words?.length) return [cue.words.map((w) => w.word.trim())];
  return cue.text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.split(/\s+/).filter(Boolean))
    .filter((words) => words.length > 0);
}

/** `measure` devuelve el ancho de un texto en em. */
export function layoutCue(
  paragraphs: string[][],
  style: SubtitleStyle,
  frameW: number,
  frameH: number,
  measure: (text: string) => number
): SubtitleBox | null {
  const size = style.fontSize;
  const padX = 0.55 * size;
  const padY = 0.2 * size;
  const lineH = 1.25 * size;
  const bar = Math.max(2, 0.12 * size);
  const limit = frameW * 0.84 - 2 * padX - bar;
  const space = measure(' ') * size;

  const rows: { words: PlacedWord[]; width: number }[] = [];
  let index = 0;
  for (const words of paragraphs) {
    let row: PlacedWord[] = [];
    let used = 0;
    for (const text of words) {
      const w = measure(text) * size;
      if (row.length > 0 && used + space + w > limit) {
        rows.push({ words: row, width: used });
        row = [];
        used = 0;
      }
      const x = row.length > 0 ? used + space : 0;
      row.push({ text, x, index });
      used = x + w;
      index += 1;
    }
    if (row.length > 0) rows.push({ words: row, width: used });
  }
  if (rows.length === 0) return null;

  const textW = Math.max(...rows.map((r) => r.width));
  const width = textW + 2 * padX + bar;
  const height = rows.length * lineH + 2 * padY;
  const x = (frameW - width) / 2;
  const y =
    style.position === 'top' ? frameH * 0.08 : style.position === 'center' ? (frameH - height) / 2 : frameH * 0.91 - height;

  return {
    x,
    y,
    width,
    height,
    bar,
    size,
    lines: rows.map((row, n) => {
      const left = x + bar + padX + (textW - row.width) / 2;
      return {
        baseline: y + padY + n * lineH + lineH / 2 + 0.35 * size,
        words: row.words.map((w) => ({ ...w, x: w.x + left })),
      };
    }),
  };
}

let ruler: CanvasRenderingContext2D | null = null;

/** Mide sin kerning, igual que al quemar el video. */
export function measureEm(font: string, text: string): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 0.55;
  ruler.font = `400 100px "${font}"`;
  ruler.fontKerning = 'none';
  return ruler.measureText(text).width / 100;
}

/** Subtítulos visibles en un instante: el final no se incluye, como en el video. */
export function activeCues(cues: SubtitleCue[], timeSec: number): SubtitleCue[] {
  return cues.filter((c) => timeSec >= c.startSec && timeSec < c.endSec);
}

export interface SubtitleText {
  text: string;
  x: number;
  baseline: number;
  color: string;
}

/** Textos con su color: uno por línea, o uno por palabra en karaoke. */
export function subtitleTexts(cue: SubtitleCue, style: SubtitleStyle, box: SubtitleBox, timeSec: number): SubtitleText[] {
  const timed = style.preset === 'dialektico-karaoke' && cue.words?.length ? cue.words : null;
  return box.lines.flatMap(({ baseline, words }) =>
    timed
      ? words.map((w) => ({
          text: w.text,
          x: w.x,
          baseline,
          color: timeSec >= timed[w.index].startSec ? style.highlightColor : '#FFFFFF',
        }))
      : [{ text: words.map((w) => w.text).join(' '), x: words[0].x, baseline, color: '#FFFFFF' }]
  );
}
