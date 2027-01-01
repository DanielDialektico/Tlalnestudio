import type { AnimationPresetId, EasingType, Keyframe, KeyframeableProp, TimelineClip } from '../types/project';

const NAMED_BEZIERS: Record<Exclude<EasingType, 'linear' | 'hold' | 'cubic-bezier'>, [number, number, number, number]> = {
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

function cubicCoord(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

function cubicDeriv(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * p1 + 6 * inv * u * (p2 - p1) + 3 * u * u * (1 - p2);
}

/**
 * Resuelve y(x) de una curva cubic-bezier(x1, y1, x2, y2) mediante Newton-Raphson.
 */
export function solveCubicBezier(x: number, x1: number, y1: number, x2: number, y2: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let u = x;
  for (let i = 0; i < 8; i++) {
    const err = cubicCoord(u, x1, x2) - x;
    if (Math.abs(err) < 1e-5) break;
    const d = cubicDeriv(u, x1, x2);
    if (Math.abs(d) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - err / d));
  }
  return cubicCoord(u, y1, y2);
}

export function applyEasing(t: number, easing: EasingType, bezier?: [number, number, number, number]): number {
  const clamped = Math.min(1, Math.max(0, t));
  if (easing === 'linear') return clamped;
  if (easing === 'hold') return 0;
  if (easing === 'cubic-bezier') {
    const [x1, y1, x2, y2] = bezier ?? [0.42, 0, 0.58, 1];
    return solveCubicBezier(clamped, x1, y1, x2, y2);
  }
  const [x1, y1, x2, y2] = NAMED_BEZIERS[easing];
  return solveCubicBezier(clamped, x1, y1, x2, y2);
}

/** Las pistas de cámara se generan ordenadas, con una muestra por fotograma. */
export function cameraValue(track: Keyframe[] | undefined, sec: number, fallback: number): number {
  if (!track?.length) return fallback;
  let lo = 0, hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (track[mid].timeSec <= sec) lo = mid;
    else hi = mid;
  }
  return evaluateTrackValue([track[lo], track[hi]], sec, fallback);
}

export function evaluateTrackValue(
  keyframes: Keyframe[] | undefined,
  localTimeSec: number,
  fallback: number
): number {
  if (!keyframes || keyframes.length === 0) return fallback;
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (localTimeSec <= sorted[0].timeSec) return sorted[0].value;
  if (localTimeSec >= sorted[sorted.length - 1].timeSec) return sorted[sorted.length - 1].value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (localTimeSec >= k0.timeSec && localTimeSec <= k1.timeSec) {
      if (k0.easing === 'hold') return k0.value;
      const span = Math.max(1e-6, k1.timeSec - k0.timeSec);
      const rawT = (localTimeSec - k0.timeSec) / span;
      const eased = applyEasing(rawT, k0.easing, k0.bezier);
      return k0.value + (k1.value - k0.value) * eased;
    }
  }
  return fallback;
}

/** Cambia el keyframe que hay en ese instante o crea uno que hereda la curva del tramo donde cae. */
export function setKeyframeValue(
  track: Keyframe[],
  timeSec: number,
  value: number,
  toleranceSec: number,
  makeId: (prefix: string) => string
): Keyframe[] {
  const hit = track.find((k) => Math.abs(k.timeSec - timeSec) <= toleranceSec);
  if (hit) return track.map((k) => (k === hit ? { ...k, value } : k));
  const before = track.filter((k) => k.timeSec < timeSec).sort((a, b) => b.timeSec - a.timeSec)[0];
  const added: Keyframe = {
    id: makeId('kf'),
    timeSec,
    value,
    easing: before?.easing ?? 'linear',
    bezier: before?.bezier,
  };
  return [...track, added].sort((a, b) => a.timeSec - b.timeSec);
}

export interface EvaluatedClipState {
  x: number;
  y: number;
  scale: number;
  scaleY: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  opacity: number;
  volumeDb: number;
  /** Recorte en % de la imagen. */
  cropLeft: number;
  cropTop: number;
  cropRight: number;
  cropBottom: number;
  /** Progreso 0..1 de transición de entrada (1 = completada) */
  inProgress: number;
  /** Progreso 0..1 de transición de salida (1 = aún no empieza, 0 = salida completa) */
  outProgress: number;
}

export function isUniformScale(clip: TimelineClip): boolean {
  return clip.transform.scaleY == null && !clip.keyframes?.scaleY?.length;
}

export function evaluateClipStateAtTime(clip: TimelineClip, localTimeSec: number): EvaluatedClipState {
  const kfs = clip.keyframes ?? {};
  const x = evaluateTrackValue(kfs.x, localTimeSec, clip.transform.x);
  const y = evaluateTrackValue(kfs.y, localTimeSec, clip.transform.y);
  const scale = evaluateTrackValue(kfs.scale, localTimeSec, clip.transform.scale);
  const scaleY = evaluateTrackValue(kfs.scaleY, localTimeSec, clip.transform.scaleY ?? scale);
  const anchorX = evaluateTrackValue(kfs.anchorX, localTimeSec, clip.transform.anchorX ?? 0);
  const anchorY = evaluateTrackValue(kfs.anchorY, localTimeSec, clip.transform.anchorY ?? 0);
  const crop = clip.effects?.crop;
  const side = (track: Keyframe[] | undefined, value = 0) => Math.min(100, Math.max(0, evaluateTrackValue(track, localTimeSec, value)));
  const rotation = evaluateTrackValue(kfs.rotation, localTimeSec, clip.transform.rotation);
  const opacity = Math.min(1, Math.max(0, evaluateTrackValue(kfs.opacity, localTimeSec, clip.transform.opacity)));
  const volumeDb = evaluateTrackValue(kfs.volumeDb, localTimeSec, clip.audio.volumeDb);

  const tin = clip.transitionIn;
  const tout = clip.transitionOut;
  let inProgress = 1;
  let outProgress = 1;

  if (tin && tin.type !== 'none' && tin.durationSec > 0.02) {
    const d = Math.min(tin.durationSec, clip.durationSec * 0.5);
    if (localTimeSec < d) {
      inProgress = Math.min(1, Math.max(0, localTimeSec / d));
    }
  }

  if (tout && tout.type !== 'none' && tout.durationSec > 0.02) {
    const d = Math.min(tout.durationSec, clip.durationSec * 0.5);
    const rem = clip.durationSec - localTimeSec;
    if (rem < d) {
      outProgress = Math.min(1, Math.max(0, rem / d));
    }
  }

  return {
    x, y, scale, scaleY, rotation, anchorX, anchorY, opacity, volumeDb,
    cropLeft: side(kfs.cropLeft, crop?.left),
    cropTop: side(kfs.cropTop, crop?.top),
    cropRight: side(kfs.cropRight, crop?.right),
    cropBottom: side(kfs.cropBottom, crop?.bottom),
    inProgress,
    outProgress,
  };
}

function mkKf(prefix: string, timeSec: number, value: number, easing: EasingType = 'ease-in-out'): Keyframe {
  return {
    id: `kf_${prefix}_${Math.round(timeSec * 1000)}`,
    timeSec: Math.round(Math.max(0, timeSec) * 1000) / 1000,
    value,
    easing,
  };
}

export function buildAnimationPreset(
  clip: TimelineClip,
  preset: AnimationPresetId
): Partial<Record<KeyframeableProp, Keyframe[]>> {
  const dur = Math.max(0.5, clip.durationSec);
  const fade = Math.min(0.6, dur * 0.25);

  switch (preset) {
    case 'fade-in-out':
      return {
        opacity: [
          mkKf('fi', 0, 0, 'ease-out'),
          mkKf('f1', fade, 1, 'linear'),
          mkKf('f2', Math.max(fade, dur - fade), 1, 'ease-in'),
          mkKf('fo', dur, 0, 'linear'),
        ],
      };
    case 'zoom-in-smooth':
      return {
        scale: [mkKf('zs0', 0, 1.0, 'ease-in-out'), mkKf('zs1', dur, 1.18, 'linear')],
      };
    case 'slide-up-in':
      return {
        y: [mkKf('su0', 0, 120, 'ease-out'), mkKf('su1', fade, 0, 'linear')],
        opacity: [mkKf('so0', 0, 0, 'ease-out'), mkKf('so1', fade * 0.8, 1, 'linear')],
      };
    case 'pop-in':
      return {
        scale: [
          mkKf('p0', 0, 0.35, 'ease-out'),
          mkKf('p1', fade * 0.65, 1.1, 'ease-in-out'),
          mkKf('p2', fade, 1.0, 'linear'),
        ],
        opacity: [mkKf('po0', 0, 0, 'ease-out'), mkKf('po1', fade * 0.4, 1, 'linear')],
      };
    case 'camera-shake':
      return {
        x: [
          mkKf('sx0', 0, 0, 'linear'),
          mkKf('sx1', 0.1, 14, 'linear'),
          mkKf('sx2', 0.2, -12, 'linear'),
          mkKf('sx3', 0.3, 9, 'linear'),
          mkKf('sx4', 0.4, -6, 'linear'),
          mkKf('sx5', 0.5, 0, 'linear'),
        ],
        rotation: [
          mkKf('sr0', 0, 0, 'linear'),
          mkKf('sr1', 0.12, 1.4, 'linear'),
          mkKf('sr2', 0.26, -1.2, 'linear'),
          mkKf('sr3', 0.42, 0.5, 'linear'),
          mkKf('sr4', 0.5, 0, 'linear'),
        ],
      };
  }
}
