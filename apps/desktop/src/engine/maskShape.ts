/**
 * Forma de una máscara. Medidas en % de la imagen del clip; desvanecido y radio, en píxeles del proyecto.
 * Un efecto con `maskShape` solo actúa dentro de la forma. Es el espejo de `mask_shape.py`.
 */
export interface MaskParams {
  maskShape: string;
  maskX: number;
  maskY: number;
  maskW: number;
  maskH: number;
  maskRotation: number;
  maskFeather: number;
  maskExpansion: number;
  maskRadius: number;
  maskOpacity: number;
  maskInvert: boolean;
  /** Vértices de la pluma: "x,y;x,y", con -1 y 1 en los bordes de la caja de la máscara. */
  maskPoints: string;
}

export const MASK_DEFAULTS: MaskParams = {
  maskShape: 'ellipse',
  maskX: 50,
  maskY: 50,
  maskW: 50,
  maskH: 50,
  maskRotation: 0,
  maskFeather: 10,
  maskExpansion: 0,
  maskRadius: 0,
  maskOpacity: 1,
  maskInvert: false,
  maskPoints: '',
};

export const MAX_MASK_POINTS = 32;

export function parseMaskPoints(text: string): [number, number][] {
  return text
    .split(';')
    .map((p) => p.split(',').map((v) => v.trim() ? Number(v) : NaN) as [number, number])
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
    .slice(0, MAX_MASK_POINTS);
}

export const formatMaskPoints = (points: [number, number][]): string => points.map((p) => p.map((v) => Number(v.toFixed(4))).join(',')).join(';');

/** El punto y coma final distingue un polígono cerrado de un borrador de la pluma. */
export function isDraftPath(op: Partial<MaskParams>): boolean {
  return op.maskShape === 'path' && (typeof op.maskPoints !== 'string' || !op.maskPoints.endsWith(';') || parseMaskPoints(op.maskPoints).length < 3);
}

/** Valores para los sombreadores; `null` si la operación no lleva máscara o la pluma no cierra una forma. */
export function maskUniforms(op: Partial<MaskParams>, size: [number, number]): Record<string, number | number[]> | null {
  if (!op.maskShape || isDraftPath(op)) return null;
  const m = { ...MASK_DEFAULTS, ...op };
  const half: [number, number] = [Math.max(0.5, (m.maskW / 200) * size[0]), Math.max(0.5, (m.maskH / 200) * size[1])];
  const points = m.maskShape === 'path' ? parseMaskPoints(m.maskPoints) : [];
  const flat = new Array<number>(MAX_MASK_POINTS * 2).fill(0);
  points.forEach(([x, y], i) => {
    flat[i * 2] = x * half[0];
    flat[i * 2 + 1] = y * half[1];
  });
  return {
    shape: m.maskShape === 'rect' ? 1 : m.maskShape === 'path' ? 2 : 0,
    center: [(m.maskX / 100) * size[0], (m.maskY / 100) * size[1]],
    extent: half,
    angle: (m.maskRotation * Math.PI) / 180,
    feather: Math.max(1, m.maskFeather),
    expansion: m.maskExpansion,
    corner: Math.min(Math.max(0, m.maskRadius), half[0], half[1]),
    amount: m.maskOpacity,
    invert: m.maskInvert ? 1 : 0,
    count: points.length,
    pts: flat,
  };
}
