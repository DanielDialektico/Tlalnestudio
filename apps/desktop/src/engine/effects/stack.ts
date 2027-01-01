import { DEFAULT_COLOR, DEFAULT_EFFECTS, type EffectEntry, type Keyframe, type TimelineClip } from '../../types/project';
import { clipOps, effectDefaults, EFFECT_DEFAULTS } from '../effectOps';
import { cameraValue, evaluateTrackValue, setKeyframeValue } from '../keyframes';
import { MASK_DEFAULTS } from '../maskShape';

type Params = EffectEntry['params'];
export type MakeId = (prefix: string) => string;
/** Instante donde se escribe un valor que ya tiene keyframes. */
export interface At {
  sec: number;
  tolerance: number;
}

/**
 * La pestaña Color y Propiedades escriben en `clip.color` y `clip.effects`. Mientras el clip tenga pila,
 * esos campos reflejan el primer efecto de cada tipo, y al cambiarlos se actualiza ese efecto.
 */
const LEGACY_TYPES = ['chromaKey', 'sharpen', 'lut', 'grade', 'aberration', 'pixelArt', 'vignette'] as const;
type LegacyType = (typeof LEGACY_TYPES)[number];

/** Parámetros de un tipo según los campos del clip; `null` si ahí está apagado o en su valor neutro. */
function legacyParams(clip: TimelineClip, type: LegacyType): { params: Params; active: boolean } {
  const { effects: fx, color: c } = clip;
  switch (type) {
    case 'chromaKey':
      return { params: { color: fx.chromaKey.color, similarity: fx.chromaKey.similarity, blend: fx.chromaKey.blend }, active: fx.chromaKey.enabled };
    case 'sharpen':
      return { params: { amount: fx.sharpen }, active: fx.sharpen > 0 };
    case 'lut':
      return { params: { lutId: c.lutId ?? '', intensity: c.lutIntensity }, active: Boolean(c.lutId) };
    case 'grade': {
      const { temperature, tint, exposure, contrast, highlights, shadows, saturation, whites = 0, blacks = 0, vibrance = 0 } = c;
      const params = { temperature, tint, exposure, contrast, highlights, shadows, saturation, whites, blacks, vibrance };
      return { params, active: Object.entries(params).some(([k, v]) => v !== EFFECT_DEFAULTS.grade[k as keyof typeof params]) };
    }
    case 'aberration':
      return { params: { shift: fx.chromaticAberration }, active: fx.chromaticAberration > 0 };
    case 'pixelArt':
      return { params: { width: fx.pixelArt.targetWidth, levels: fx.pixelArt.colorLevels }, active: fx.pixelArt.enabled };
    case 'vignette':
      return { params: { amount: fx.vignette }, active: fx.vignette > 0 };
  }
}

function mirrorToLegacy(clip: TimelineClip): TimelineClip {
  const params = <T extends LegacyType>(type: T) => {
    const entry = clip.effectStack?.find((e) => e.type === type);
    return entry && ({ ...EFFECT_DEFAULTS[type], ...entry.params } as (typeof EFFECT_DEFAULTS)[T]);
  };
  const key = params('chromaKey');
  const pixel = params('pixelArt');
  const lut = params('lut');
  return {
    ...clip,
    effects: {
      ...clip.effects,
      chromaKey: key ? { enabled: true, color: key.color, similarity: key.similarity, blend: key.blend } : { ...DEFAULT_EFFECTS.chromaKey },
      pixelArt: pixel ? { enabled: true, targetWidth: pixel.width, colorLevels: pixel.levels } : { ...DEFAULT_EFFECTS.pixelArt },
      sharpen: params('sharpen')?.amount ?? 0,
      vignette: params('vignette')?.amount ?? 0,
      chromaticAberration: params('aberration')?.shift ?? 0,
    },
    color: { ...DEFAULT_COLOR, ...params('grade'), lutId: lut?.lutId || null, lutIntensity: lut?.intensity ?? DEFAULT_COLOR.lutIntensity },
  };
}

/** Clip con su pila; si no tenía, la crea con los efectos que ya se veían. */
export function withStack(clip: TimelineClip): TimelineClip & { effectStack: EffectEntry[] } {
  if (clip.effectStack) return clip as TimelineClip & { effectStack: EffectEntry[] };
  // Identificadores fijos: el panel puede mostrar la pila antes de que exista en el clip.
  return { ...clip, effectStack: clipOps(clip).map(({ type, ...params }) => ({ id: `fx-${type}`, type, enabled: true, params: params as unknown as Params })) };
}

const setStack = (clip: TimelineClip, effectStack: EffectEntry[]): TimelineClip => mirrorToLegacy({ ...clip, effectStack });

function writeParams(entry: EffectEntry, patch: Params, at: At, makeId: MakeId): EffectEntry {
  const params = { ...entry.params };
  const keyframes = { ...entry.keyframes };
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value === 'number' && keyframes[key]?.length) keyframes[key] = setKeyframeValue(keyframes[key], at.sec, value, at.tolerance, makeId);
    else params[key] = value;
  }
  return { ...entry, params, keyframes };
}

/** Lleva a la pila lo que cambió en `color` y `effects` respecto a `before`. */
export function syncStack(before: TimelineClip, clip: TimelineClip, at: At, makeId: MakeId): TimelineClip {
  if (!clip.effectStack) return clip;
  let stack = clip.effectStack;
  for (const type of LEGACY_TYPES) {
    const prev = legacyParams(before, type);
    const next = legacyParams(clip, type);
    const changed = Object.fromEntries(Object.entries(next.params).filter(([k, v]) => prev.params[k] !== v));
    if (prev.active === next.active && Object.keys(changed).length === 0) continue;
    const entry = stack.find((e) => e.type === type);
    if (!next.active && (type === 'chromaKey' || type === 'pixelArt' || type === 'lut')) stack = stack.filter((e) => e !== entry);
    else if (entry) stack = stack.map((e) => (e === entry ? writeParams(e, changed, at, makeId) : e));
    else if (next.active) stack = [...stack, { id: makeId('fx'), type, enabled: true, params: next.params }];
  }
  return stack === clip.effectStack ? clip : { ...clip, effectStack: stack };
}

export function addEffect(clip: TimelineClip, type: string, params: Params, makeId: MakeId): TimelineClip {
  const base = withStack(clip);
  return setStack(base, [...base.effectStack, { id: makeId('fx'), type, enabled: true, params }]);
}

export function removeEffect(clip: TimelineClip, effectId: string): TimelineClip {
  return setStack(clip, withStack(clip).effectStack.filter((e) => e.id !== effectId));
}

export function moveEffect(clip: TimelineClip, effectId: string, to: number): TimelineClip {
  const stack = [...withStack(clip).effectStack];
  const from = stack.findIndex((e) => e.id === effectId);
  if (from < 0) return clip;
  const [entry] = stack.splice(from, 1);
  stack.splice(Math.min(stack.length, Math.max(0, to)), 0, entry);
  return setStack(clip, stack);
}

export function duplicateEffect(clip: TimelineClip, effectId: string, makeId: MakeId): TimelineClip {
  const stack = withStack(clip).effectStack;
  const at = stack.findIndex((e) => e.id === effectId);
  if (at < 0) return clip;
  return setStack(clip, [...stack.slice(0, at + 1), { ...stack[at], id: makeId('fx') }, ...stack.slice(at + 1)]);
}

const mapEffect = (clip: TimelineClip, effectId: string, change: (e: EffectEntry) => EffectEntry): TimelineClip =>
  setStack(clip, withStack(clip).effectStack.map((e) => (e.id === effectId ? change(e) : e)));

export const toggleEffect = (clip: TimelineClip, effectId: string): TimelineClip => mapEffect(clip, effectId, (e) => ({ ...e, enabled: !e.enabled }));

export const setEffectParams = (clip: TimelineClip, effectId: string, patch: Params, at: At, makeId: MakeId): TimelineClip =>
  mapEffect(clip, effectId, (e) => writeParams(e, patch, at, makeId));

/** Restablece los valores del efecto; su máscara se conserva. */
export const resetEffect = (clip: TimelineClip, effectId: string, params: Params): TimelineClip =>
  mapEffect(clip, effectId, (e) => ({
    ...e,
    params: e.type === 'mask' ? { ...MASK_DEFAULTS, maskShape: e.params.maskShape, maskPoints: e.params.maskPoints,
      ...(e.params.maskShape === 'path' ? { maskW: 100, maskH: 100 } : {}) }
      : { ...params, ...Object.fromEntries(Object.entries(e.params).filter(([k]) => k.startsWith('mask'))) },
    keyframes: e.type === 'mask' ? {} : Object.fromEntries(Object.entries(e.keyframes ?? {}).filter(([k]) => k.startsWith('mask'))),
  }));

export const removeMask = (clip: TimelineClip, effectId: string): TimelineClip =>
  mapEffect(clip, effectId, (e) => ({
    ...e,
    params: Object.fromEntries(Object.entries(e.params).filter(([k]) => !k.startsWith('mask'))),
    keyframes: Object.fromEntries(Object.entries(e.keyframes ?? {}).filter(([k]) => !k.startsWith('mask'))),
  }));

/** Valores del efecto en un instante, con los que faltan completados. */
export function effectValues(entry: EffectEntry, localSec: number): Params {
  const params: Params = { ...effectDefaults(entry.type), ...(entry.params.maskShape ? MASK_DEFAULTS : {}), ...entry.params };
  for (const [key, value] of Object.entries(params)) {
    const evaluate = entry.type === 'stabilize' && key.startsWith('cam') ? cameraValue : evaluateTrackValue;
    if (typeof value === 'number') params[key] = evaluate(entry.keyframes?.[key], localSec, value);
  }
  return params;
}

/** Ruta de una propiedad con keyframes: una del clip ("scale") o de un efecto ("idEfecto/parámetro"). */
export type TrackPath = string;

export function trackAt(clip: TimelineClip, path: TrackPath): Keyframe[] {
  const [effectId, param] = path.split('/');
  if (param) return clip.effectStack?.find((e) => e.id === effectId)?.keyframes?.[param] ?? [];
  return clip.keyframes?.[path as keyof TimelineClip['keyframes']] ?? [];
}

export function withTrack(clip: TimelineClip, path: TrackPath, track: Keyframe[]): TimelineClip {
  const [effectId, param] = path.split('/');
  if (param) return mapEffect(clip, effectId, (e) => ({ ...e, keyframes: { ...e.keyframes, [param]: track } }));
  return { ...clip, keyframes: { ...clip.keyframes, [path]: track } };
}

/** Cronómetro de un parámetro: crea el primer keyframe, o los borra y conserva el valor visible. */
export function toggleParamAnimation(clip: TimelineClip, effectId: string, key: string, at: At, makeId: MakeId): TimelineClip {
  return mapEffect(clip, effectId, (e) => {
    const value = effectValues(e, at.sec)[key];
    if (typeof value !== 'number') return e;
    const track: Keyframe[] = e.keyframes?.[key]?.length ? [] : [{ id: makeId('kf'), timeSec: at.sec, value, easing: 'linear' }];
    return { ...e, params: { ...e.params, [key]: value }, keyframes: { ...e.keyframes, [key]: track } };
  });
}

export const removeCrop = (clip: TimelineClip): TimelineClip => ({
  ...clip,
  effects: { ...clip.effects, crop: { ...DEFAULT_EFFECTS.crop } },
  keyframes: { ...clip.keyframes, cropLeft: [], cropTop: [], cropRight: [], cropBottom: [] },
});
