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
  const stride = Math.max(1, Math.floor(px.length / (4 * 40000)));

  for (let i = 0; i < px.length; i += 4 * stride) {
    r[Math.min(bins - 1, Math.floor((px[i] / 256) * bins))] += 1;
    g[Math.min(bins - 1, Math.floor((px[i + 1] / 256) * bins))] += 1;
    b[Math.min(bins - 1, Math.floor((px[i + 2] / 256) * bins))] += 1;
  }

  // El negro y el blanco puros pueden tener muchísimos píxeles: no deben aplastar el resto.
  const maxVal = Math.max(1, ...[r, g, b].flatMap((c) => c.slice(1, -1)));
  return {
    r: r.map((v) => Math.min(1, v / maxVal)),
    g: g.map((v) => Math.min(1, v / maxVal)),
    b: b.map((v) => Math.min(1, v / maxVal)),
  };
}
