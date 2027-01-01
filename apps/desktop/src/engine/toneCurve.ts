/** Curvas RGB. Espejo de `tone_curve.py`: si cambias una, cambia la otra. */
export type CurvePoint = [number, number];
export const MAX_CURVE_POINTS = 16;

export function parseCurve(text: string): CurvePoint[] {
  const points = text
    .split(';')
    .map((p) => p.split(',').map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
    .map(([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] as CurvePoint)
    .sort((a, b) => a[0] - b[0])
    .filter((p, i, all) => i === 0 || p[0] - all[i - 1][0] > 1e-4)
    .slice(0, MAX_CURVE_POINTS);
  return points.length >= 2 ? points : [[0, 0], [1, 1]];
}

export const formatCurve = (points: CurvePoint[]) => points.map((p) => p.map((v) => Number(v.toFixed(4))).join(',')).join(';');

/** Curva suave que nunca se pasa de sus puntos (cúbica monótona de Fritsch y Carlson). */
export function curveFunction(points: CurvePoint[]): (x: number) => number {
  const n = points.length;
  const slope = points.slice(1).map((p, i) => (p[1] - points[i][1]) / (p[0] - points[i][0]));
  const m = points.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2));
  slope.forEach((d, i) => {
    if (d === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      return;
    }
    const size = Math.hypot(m[i] / d, m[i + 1] / d);
    if (size > 3) {
      m[i] *= 3 / size;
      m[i + 1] *= 3 / size;
    }
  });
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i += 1;
    const h = points[i + 1][0] - points[i][0];
    const t = (x - points[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * m[i + 1];
    return Math.min(1, Math.max(0, y));
  };
}

/** Tabla de 256 colores: primero la curva de cada canal y después la maestra. */
export function curveTable(op: { master: string; red: string; green: string; blue: string }): Uint8Array {
  const master = curveFunction(parseCurve(op.master));
  const out = new Uint8Array(256 * 4).fill(255);
  [op.red, op.green, op.blue].forEach((text, ch) => {
    const own = curveFunction(parseCurve(text));
    for (let i = 0; i < 256; i += 1) out[i * 4 + ch] = Math.floor(master(own(i / 255)) * 255 + 0.5);
  });
  return out;
}
