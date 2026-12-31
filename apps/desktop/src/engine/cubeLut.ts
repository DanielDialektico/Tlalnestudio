export interface CubeLutData {
  size: number;
  data: Float32Array; // size^3 * 3
}

export function parseCubeLut(content: string): CubeLutData | null {
  let size = 0;
  const values: number[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('TITLE') || line.startsWith('DOMAIN_')) {
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      const n = Number(line.split(/\s+/)[1]);
      if (Number.isFinite(n) && n >= 2 && n <= 65) size = n;
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size <= 0 || values.length < size * size * size * 3) {
    return null;
  }
  return { size, data: new Float32Array(values.slice(0, size * size * size * 3)) };
}

/**
 * Aplica una LUT 3D por vecino más cercano sobre ImageData (rápido para preview en vivo).
 */
export function applyLutToImageData(img: ImageData, lut: CubeLutData, intensity = 1): void {
  const { size, data } = lut;
  const maxIdx = size - 1;
  const px = img.data;
  const mix = Math.min(1, Math.max(0, intensity));

  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255;
    const g = px[i + 1] / 255;
    const b = px[i + 2] / 255;
    const ri = Math.round(r * maxIdx);
    const gi = Math.round(g * maxIdx);
    const bi = Math.round(b * maxIdx);
    const offset = ((bi * size + gi) * size + ri) * 3;
    const lr = data[offset] * 255;
    const lg = data[offset + 1] * 255;
    const lb = data[offset + 2] * 255;
    px[i] = px[i] + (lr - px[i]) * mix;
    px[i + 1] = px[i + 1] + (lg - px[i + 1]) * mix;
    px[i + 2] = px[i + 2] + (lb - px[i + 2]) * mix;
  }
}

export interface RgbHistogram {
  r: number[];
  g: number[];
  b: number[];
}

export function computeRgbHistogram(img: ImageData, bins = 32): RgbHistogram {
  const r = new Array<number>(bins).fill(0);
  const g = new Array<number>(bins).fill(0);
  const b = new Array<number>(bins).fill(0);
  const px = img.data;
  const stride = Math.max(1, Math.floor(px.length / (4 * 2500)));

  for (let i = 0; i < px.length; i += 4 * stride) {
    r[Math.min(bins - 1, Math.floor((px[i] / 256) * bins))] += 1;
    g[Math.min(bins - 1, Math.floor((px[i + 1] / 256) * bins))] += 1;
    b[Math.min(bins - 1, Math.floor((px[i + 2] / 256) * bins))] += 1;
  }

  const maxVal = Math.max(1, ...r, ...g, ...b);
  return {
    r: r.map((v) => v / maxVal),
    g: g.map((v) => v / maxVal),
    b: b.map((v) => v / maxVal),
  };
}
