import type { ClipTransform, MediaAsset } from '../types/project';

/** Geometría de los tiradores del Monitor de Programa. Todo se mide en píxeles del proyecto. */
export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export type Pose = Pick<ClipTransform, 'x' | 'y' | 'scale' | 'scaleY' | 'rotation' | 'anchorX' | 'anchorY'>;

export const MIN_SCALE = 0.01;
/** Un clip mayor obligaría a la exportación a manejar cuadros de varios cientos de MB. */
export const MAX_SCALE = 5;

export const clampScale = (v: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(v * 1000) / 1000));

/** Tamaño que ocupa el medio con escala 1: completo dentro del encuadre, sin deformarse. */
export function mediaSizeInFrame(asset: Pick<MediaAsset, 'width' | 'height'> | null | undefined, frame: Size): Size {
  if (!asset?.width || !asset?.height) return { width: frame.width, height: frame.height };
  const k = Math.min(frame.width / asset.width, frame.height / asset.height);
  return { width: asset.width * k, height: asset.height * k };
}

/** Escala que cubre todo el encuadre sin dejar franjas. */
export function fillScale(media: Size, frame: Size): number {
  return clampScale(Math.max(frame.width / media.width, frame.height / media.height));
}

function rotate(p: Point, deg: number): Point {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
}

/** Punto de anclaje en el encuadre: de ahí parten la escala y el giro. */
export function poseCenter(pose: Pose, frame: Size): Point {
  return { x: frame.width / 2 + pose.x, y: frame.height / 2 + pose.y };
}

/** Punto del clip en el encuadre; `u` y `v` van de -1 (izquierda, arriba) a 1 (derecha, abajo). */
export function posePoint(pose: Pose, media: Size, frame: Size, u: number, v: number): Point {
  const c = poseCenter(pose, frame);
  const r = rotate(
    {
      x: ((u * media.width) / 2 - (pose.anchorX ?? 0)) * pose.scale,
      y: ((v * media.height) / 2 - (pose.anchorY ?? 0)) * (pose.scaleY ?? pose.scale),
    },
    pose.rotation
  );
  return { x: c.x + r.x, y: c.y + r.y };
}

/** Píxel de la imagen a escala 1, desde su centro, que está bajo un punto del encuadre. */
export function localPoint(pose: Pose, frame: Size, p: Point): Point {
  const c = poseCenter(pose, frame);
  const local = rotate({ x: p.x - c.x, y: p.y - c.y }, -pose.rotation);
  return { x: local.x / pose.scale + (pose.anchorX ?? 0), y: local.y / (pose.scaleY ?? pose.scale) + (pose.anchorY ?? 0) };
}

export function poseContains(pose: Pose, media: Size, frame: Size, p: Point): boolean {
  const { x, y } = localPoint(pose, frame, p);
  return Math.abs(x) <= media.width / 2 && Math.abs(y) <= media.height / 2;
}

/**
 * Escala desde el punto de anclaje. Con escala uniforme, o en una esquina, crece en proporción;
 * con escala libre, un tirador de lado cambia solo su eje.
 */
export function scaleByHandle(pose: Pose, frame: Size, from: Point, to: Point, axis: 'x' | 'y' | null = null): Pick<ClipTransform, 'scale' | 'scaleY'> {
  const c = poseCenter(pose, frame);
  const a = rotate({ x: from.x - c.x, y: from.y - c.y }, -pose.rotation);
  const b = rotate({ x: to.x - c.x, y: to.y - c.y }, -pose.rotation);
  const scaleY = pose.scaleY ?? pose.scale;
  const uniform = pose.scaleY == null;
  if (!uniform && axis) {
    const factor = Math.abs(a[axis]) < 1e-3 ? 1 : b[axis] / a[axis];
    return axis === 'x' ? { scale: clampScale(pose.scale * factor), scaleY } : { scale: pose.scale, scaleY: clampScale(scaleY * factor) };
  }
  const len2 = a.x * a.x + a.y * a.y;
  const factor = len2 < 1e-6 ? 1 : (b.x * a.x + b.y * a.y) / len2;
  return uniform ? { scale: clampScale(pose.scale * factor) } : { scale: clampScale(pose.scale * factor), scaleY: clampScale(scaleY * factor) };
}

/** Mueve el ancla sin que la imagen cambie de lugar. `to` es el punto nuevo en el encuadre. */
export function moveAnchor(pose: Pose, frame: Size, to: Point): Required<Pick<ClipTransform, 'x' | 'y' | 'anchorX' | 'anchorY'>> {
  const c = poseCenter(pose, frame);
  const local = rotate({ x: to.x - c.x, y: to.y - c.y }, -pose.rotation);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    x: r2(to.x - frame.width / 2),
    y: r2(to.y - frame.height / 2),
    anchorX: r2((pose.anchorX ?? 0) + local.x / pose.scale),
    anchorY: r2((pose.anchorY ?? 0) + local.y / (pose.scaleY ?? pose.scale)),
  };
}

/** Grados que gira el puntero alrededor del centro, entre -180 y 180. */
export function angleBetween(pose: Pose, frame: Size, from: Point, to: Point): number {
  const c = poseCenter(pose, frame);
  const deg = ((Math.atan2(to.y - c.y, to.x - c.x) - Math.atan2(from.y - c.y, from.x - c.x)) * 180) / Math.PI;
  return deg > 180 ? deg - 360 : deg <= -180 ? deg + 360 : deg;
}

export interface MoveResult {
  x: number;
  y: number;
  /** Líneas del encuadre a las que se pegó el clip. */
  guideX: number | null;
  guideY: number | null;
}

/** Mueve el clip; con `snapPx` > 0 se pega al centro y a los bordes del encuadre. */
export function movePose(pose: Pose, media: Size, frame: Size, delta: Point, opts: { axisLock?: boolean; snapPx?: number } = {}): MoveResult {
  let { x: dx, y: dy } = delta;
  if (opts.axisLock) {
    if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
    else dx = 0;
  }
  const c = poseCenter(pose, frame);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => posePoint(pose, media, frame, u, v));
  const bounds = (values: number[]): [number, number] => [Math.min(...values), Math.max(...values)];
  const [left, right] = bounds(corners.map((p) => p.x - c.x));
  const [top, bottom] = bounds(corners.map((p) => p.y - c.y));
  const snap = (offset: number, low: number, high: number, size: number): [number, number | null] => {
    let best: [number, number | null] = [Math.round(offset), null];
    let dist = opts.snapPx ?? 0;
    // Primero el centro: si el clip llena el encuadre, centro y bordes coinciden.
    for (const [target, line] of [[-(low + high) / 2, size / 2], [-low - size / 2, 0], [size / 2 - high, size]] as const) {
      if (Math.abs(offset - target) < dist) {
        dist = Math.abs(offset - target);
        best = [Math.round(target * 100) / 100 + 0, line];
      }
    }
    return best;
  };
  const [x, guideX] = dx === 0 ? [pose.x, null] : snap(pose.x + dx, left, right, frame.width);
  const [y, guideY] = dy === 0 ? [pose.y, null] : snap(pose.y + dy, top, bottom, frame.height);
  return { x, y, guideX, guideY };
}
