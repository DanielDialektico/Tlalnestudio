import type { EffectEntry, TimelineClip } from '../types/project';
import type { MaskParams } from './maskShape';
import { isDraftPath, MASK_DEFAULTS } from './maskShape';
import { cameraValue, evaluateTrackValue } from './keyframes';
import { AUDIO_EFFECTS, SHADER_EFFECTS } from './shaders';

/** Tipos de la pila de efectos y sus valores por omisión, iguales a `EFFECT_DEFAULTS` en Python. */
export const EFFECT_DEFAULTS = {
  chromaKey: { color: '#00FF00', similarity: 0.18, blend: 0.08 },
  sharpen: { amount: 0.5 },
  lut: { lutId: '', intensity: 1 },
  grade: { temperature: 0, tint: 0, exposure: 0, contrast: 1, highlights: 0, shadows: 0, saturation: 1, whites: 0, blacks: 0, vibrance: 0 },
  colorWheels: { shadowX: 0, shadowY: 0, shadowL: 0, midX: 0, midY: 0, midL: 0, lightX: 0, lightY: 0, lightL: 0 },
  curves: { master: '', red: '', green: '', blue: '' },
  aberration: { shift: 4 },
  pixelArt: { width: 360, levels: 8 },
  vignette: { amount: 0.4 },
  gaussianBlur: { radius: 10, direction: 'both' },
  mosaic: { columns: 40, rows: 24 },
  posterize: { levels: 6 },
  invert: { amount: 1 },
  brightnessContrast: { brightness: 0, contrast: 0 },
  rgbBalance: { red: 1, green: 1, blue: 1 },
  levels: { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 },
  hue: { hue: 0, saturation: 1, lightness: 0 },
  tint: { black: '#000000', white: '#FFFFFF', amount: 1 },
  blackWhite: { amount: 1 },
  leaveColor: { color: '#FF0000', tolerance: 0.12, softness: 0.08, amount: 1 },
  threshold: { level: 0.5 },
  solarize: { threshold: 0.5 },
  flipH: {},
  flipV: {},
  mirror: { side: 'left' },
  lens: { curvature: 0.3 },
  noise: { amount: 0.2, color: true },
  glow: { threshold: 0.6, radius: 20, intensity: 0.8 },
  findEdges: { invert: true },
  lumaKey: { threshold: 0.2, softness: 0.1, invert: false },
  /** La aplica quien compone el encuadre (`trackMatte.ts`), no la cadena de efectos del clip. */
  trackMatte: { matteTrack: '', channel: 'alpha', invert: false },
  /** Máscara de opacidad: solo se ve lo que queda dentro de la forma. */
  mask: { ...MASK_DEFAULTS },
};

/** Efectos que FFmpeg no puede cambiar a mitad del clip: sus parámetros no llevan keyframes (su máscara sí). */
export const STATIC_EFFECTS = new Set<string>(['pixelArt', 'glow', 'noise', 'mirror', 'flipH', 'flipV', 'lut']);

export type EffectType = keyof typeof EFFECT_DEFAULTS;

/** Una operación de imagen con sus parámetros ya resueltos. */
export type EffectOp = ({ [T in EffectType]: { type: T } & (typeof EFFECT_DEFAULTS)[T] }[EffectType] | ShaderOp) & Partial<MaskParams>;

/** Efecto escrito en GLSL (`shaders.ts`). `time` es el segundo del clip en que se dibuja. */
export interface ShaderOp {
  type: 'shader';
  shader: string;
  params: Record<string, number | string | boolean>;
  time: number;
  duration: number;
}

export function effectDefaults(type: string): Record<string, number | string | boolean> | undefined {
  return (SHADER_EFFECTS.get(type) ?? AUDIO_EFFECTS.get(type))?.defaults ?? EFFECT_DEFAULTS[type as EffectType];
}

const activeEffects = (clip: TimelineClip): EffectEntry[] =>
  (clip.effectStack ?? []).filter((e) => e.enabled && effectDefaults(e.type) && !isDraftPath(e.params));

export function hasAnimatedEffects(clip: TimelineClip): boolean {
  return activeEffects(clip).some((e) => SHADER_EFFECTS.get(e.type)?.flags.has('time') || Object.values(e.keyframes ?? {}).some((k) => k.length > 0));
}

function entryParams(e: EffectEntry, sec: number): Record<string, number | string | boolean> {
  const params: Record<string, number | string | boolean> = { ...effectDefaults(e.type), ...(e.params.maskShape ? MASK_DEFAULTS : {}), ...e.params };
  for (const [name, value] of Object.entries(params)) {
    const at = STATIC_EFFECTS.has(e.type) && !name.startsWith('mask') ? 0 : sec;
    const evaluate = e.type === 'stabilize' && name.startsWith('cam') ? cameraValue : evaluateTrackValue;
    if (typeof value === 'number') params[name] = evaluate(e.keyframes?.[name], at, value);
  }
  return params;
}

/**
 * Segundo del clip que ve cada efecto, y el que se toma del archivo: la posterización temporal detiene lo que tiene antes.
 * Es el espejo de `held_times` en Python.
 */
export function heldTimes(clip: TimelineClip, localSec: number): { times: number[]; source: number } {
  const times: number[] = [];
  let t = localSec;
  for (const e of activeEffects(clip).reverse()) {
    if (e.type === 'posterizeTime') {
      const rate = Math.max(0.1, Number(entryParams(e, t).rate));
      t = Math.floor(t * rate + 1e-4) / rate;
    }
    times.unshift(t);
  }
  return { times, source: t };
}

/**
 * Efectos activos de un clip, en orden de aplicación.
 * Es el espejo de `clip_ops` en `tlalne_worker/effect_ops.py`: si cambias una, cambia la otra.
 */
export function clipOps(clip: TimelineClip, localSec = 0): EffectOp[] {
  if (clip.effectStack) {
    const { times } = heldTimes(clip, localSec);
    return activeEffects(clip).map((e, i) => {
      const params = entryParams(e, times[i]);
      if (!SHADER_EFFECTS.has(e.type)) return { type: e.type, ...params } as EffectOp;
      const mask = Object.fromEntries(Object.entries(params).filter(([name]) => name.startsWith('mask')));
      return { type: 'shader', shader: e.type, params, time: times[i], duration: clip.durationSec, ...mask } as EffectOp;
    });
  }
  const fx = clip.effects;
  const col = clip.color;
  const ops: EffectOp[] = [];
  if (fx.chromaKey.enabled) {
    ops.push({ type: 'chromaKey', color: fx.chromaKey.color, similarity: fx.chromaKey.similarity, blend: fx.chromaKey.blend });
  }
  if (fx.sharpen > 0.05) ops.push({ type: 'sharpen', amount: fx.sharpen });
  if (col.lutId && col.lutIntensity > 0) ops.push({ type: 'lut', lutId: col.lutId, intensity: col.lutIntensity });
  const { temperature, tint, exposure, contrast, highlights, shadows, saturation, whites = 0, blacks = 0, vibrance = 0 } = col;
  const shifted = [temperature, tint, exposure, contrast - 1, highlights, shadows, saturation - 1, whites, blacks, vibrance];
  if (shifted.some((v) => Math.abs(v) > 0.001)) {
    ops.push({ type: 'grade', temperature, tint, exposure, contrast, highlights, shadows, saturation, whites, blacks, vibrance });
  }
  if (fx.chromaticAberration > 0.2) ops.push({ type: 'aberration', shift: fx.chromaticAberration });
  if (fx.pixelArt.enabled) ops.push({ type: 'pixelArt', width: fx.pixelArt.targetWidth, levels: fx.pixelArt.colorLevels });
  if (fx.vignette > 0.05) ops.push({ type: 'vignette', amount: fx.vignette });
  return ops;
}
