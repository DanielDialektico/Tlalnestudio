import { DEFAULT_TEXT_STYLE, type GraphicOverlay, type TextStyle } from '../types/project';

export interface TextFont {
  name: string;
  bold: boolean;
  italic: boolean;
}

/** Fuentes que el monitor y la exportación encuentran por igual. Espejo de `FONT_FILES` en `overlays.py`. */
export const TEXT_FONTS: TextFont[] = [
  { name: 'Rubik', bold: true, italic: false },
  { name: 'Determination Mono', bold: false, italic: false },
  ...['Arial', 'Comic Sans MS', 'Courier New', 'Georgia', 'Segoe UI', 'Times New Roman', 'Trebuchet MS', 'Verdana'].map((name) => ({ name, bold: true, italic: true })),
  { name: 'Impact', bold: false, italic: false },
];

export const cssFamily = (font: string): string => (font === 'Determination Mono' ? 'var(--font-pixel)' : `"${font}", Rubik, sans-serif`);

export function textStyleOf(ov: GraphicOverlay): TextStyle {
  const style = { ...DEFAULT_TEXT_STYLE, ...ov.textStyle };
  const font = TEXT_FONTS.find((f) => f.name === style.font) ?? TEXT_FONTS[0];
  return { ...style, font: font.name, bold: style.bold && font.bold, italic: style.italic && font.italic };
}

export interface TextLayout {
  style: TextStyle;
  size: number;
  stroke: number;
  anchorX: number;
  lines: { text: string; baseline: number }[];
  shadow: { x: number; y: number };
  /** Caja del fondo y de la selección. */
  box: { x: number; y: number; width: number; height: number };
}

/**
 * Posición del texto libre en píxeles del proyecto; (x, y) es la distancia del punto de anclaje al centro.
 * Es el espejo de `_render_text` en `tlalne_worker/overlays.py`: si cambias una, cambia la otra.
 * `lineWidth` mide una línea con el tamaño dado.
 */
export function computeTextLayout(
  ov: GraphicOverlay,
  frameW: number,
  frameH: number,
  lineWidth: (text: string, size: number, style: TextStyle) => number
): TextLayout {
  const style = textStyleOf(ov);
  const size = style.size * ov.scale;
  const step = size * style.lineHeight;
  const anchorX = frameW / 2 + ov.x;
  const centerY = frameH / 2 + ov.y;
  const texts = ov.title.split('\n');
  const first = centerY - ((texts.length - 1) * step) / 2 + size * 0.35;
  const lines = texts.map((text, i) => ({ text, baseline: first + i * step }));
  const width = Math.max(...texts.map((text) => (text.trim() ? lineWidth(text, size, style) : 0)), size * 0.3);
  const pad = size * 0.25;
  const shift = { left: 0, center: 0.5, right: 1 }[style.align];
  const angle = (style.shadowAngle * Math.PI) / 180;
  const distance = style.shadowDistance * ov.scale;
  return {
    style,
    size,
    stroke: style.strokeWidth * ov.scale,
    anchorX,
    lines,
    shadow: { x: Math.sin(angle) * distance, y: -Math.cos(angle) * distance },
    box: {
      x: anchorX - width * shift - pad,
      y: first - size * 0.75 - pad,
      width: width + pad * 2,
      height: (texts.length - 1) * step + size * 0.95 + pad * 2,
    },
  };
}
