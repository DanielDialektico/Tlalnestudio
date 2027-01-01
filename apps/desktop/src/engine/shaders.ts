import type { EffectEntry, TimelineClip } from '../types/project';
import { isDraftPath } from './maskShape';
import type { StackParam } from './effects/stackEffects';
import common from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/common.glsl?raw';
import mask from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/mask.glsl?raw';
import effectHead from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/effect_head.glsl?raw';
import effectTail from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/effect_tail.glsl?raw';
import effectSource from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/effects.glsl?raw';
import transitionHead from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/transition_head.glsl?raw';
import transitionTail from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/transition_tail.glsl?raw';
import transitionSource from '../../../../services/media-ai-worker/src/tlalne_worker/shaders/transitions.glsl?raw';
import audioSource from '../../../../services/media-ai-worker/src/tlalne_worker/audio_effects.txt?raw';

/**
 * Catálogo de efectos y transiciones escritos en GLSL. Los archivos viven en el worker, que los usa para exportar:
 * así el monitor y el video final salen del mismo código. Las reglas del encabezado están en `effects.glsl`.
 */
export interface ShaderDef {
  id: string;
  name: string;
  folder: string;
  keywords: string;
  description: string;
  flags: Set<string>;
  passes: number;
  code: string;
  defaults: Record<string, number | string | boolean>;
  params: StackParam[];
}

/** Cuánto crece la imagen cuando un efecto dibuja fuera de ella. Igual que `GROW` en gl_streams.py. */
export const GROW = 1.5;

export const MASK_GLSL = mask;

function parseParam(kind: string, key: string, spec: string): { param: StackParam; value: number | string | boolean } {
  const [label, ...rest] = spec.split('|').map((p) => p.trim());
  if (kind === 'vec3') return { param: { kind: 'color', key, label }, value: rest[0] };
  if (rest[0] === 'toggle') return { param: { kind: 'toggle', key, label }, value: rest[1] === '1' };
  if (rest.length === 2) {
    return { param: { kind: 'select', key, label, options: rest[0].split(',').map((o, i) => [String(i), o.trim()]) }, value: Number(rest[1]) };
  }
  const [min, max, step, value] = rest.slice(0, 4).map(Number);
  const percent = rest[4] === '%';
  const shown = percent ? step * 100 : step;
  const decimals = shown >= 1 ? 0 : shown >= 0.1 ? 1 : 2;
  return { param: { kind: 'number', key, label, min, max, step, decimals, suffix: rest[4], ...(percent ? { unit: 100 } : {}) }, value };
}

export function parseShaders(source: string): Map<string, ShaderDef> {
  const out = new Map<string, ShaderDef>();
  for (const block of source.replace(/\r\n/g, '\n').split('\n//@ ').slice(1)) {
    const end = block.indexOf('\n');
    const code = block.slice(end + 1);
    const [id, name, folder, keywords, description, options = ''] = block.slice(0, end).split('|').map((p) => p.trim());
    const flags = options.split(',').map((f) => f.trim()).filter(Boolean);
    const passes = Number(flags.find((f) => f.startsWith('passes='))?.slice(7) ?? 1);
    const params = [...code.matchAll(/^(?:uniform )?(float|vec3) (\w+);\s*\/\/#\s*(.+)$/gm)].map((m) => parseParam(m[1], m[2], m[3]));
    out.set(id, {
      id, name, folder, keywords, description, passes, code, flags: new Set(flags),
      params: params.map((p) => p.param), defaults: Object.fromEntries(params.map((p) => [p.param.key, p.value])),
    });
  }
  return out;
}

export const SHADER_EFFECTS = parseShaders(effectSource);
export const SHADER_TRANSITIONS = parseShaders(transitionSource);

/** Efectos de audio: los procesa el worker; aquí solo están sus nombres y ajustes. */
export const AUDIO_EFFECTS = parseShaders(audioSource);

export const activeAudioEffects = (clip: TimelineClip): EffectEntry[] => clip.effectStack?.filter((e) => e.enabled && AUDIO_EFFECTS.has(e.type)) ?? [];

export const effectCode = (def: ShaderDef): string => common + effectHead + def.code + effectTail;
export const transitionCode = (def: ShaderDef): string => common + transitionHead + def.code + transitionTail;

/** Valores de un sombreador: los colores pasan a fracciones y los interruptores a 0 o 1. */
export function shaderUniforms(def: ShaderDef, params: Record<string, unknown>): Record<string, number | number[]> {
  const out: Record<string, number | number[]> = {};
  for (const [key, fallback] of Object.entries(def.defaults)) {
    const value = params[key] ?? fallback;
    if (typeof fallback === 'string') {
      const clean = /^#?[0-9a-f]{6}$/i.test(String(value)) ? String(value).replace('#', '') : fallback.slice(1);
      out[key] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
    } else out[key] = Number(value);
  }
  return out;
}

const grows = (type: string): boolean => SHADER_EFFECTS.get(type)?.flags.has('pad') ?? false;

/** Cuánto más grande que el clip queda su imagen con los efectos que tiene puestos. */
export function clipGrow(clip: TimelineClip): number {
  return clip.effectStack?.some((e) => e.enabled && grows(e.type) && !isDraftPath(e.params)) ? GROW : 1;
}

/**
 * Clip con el que se coloca una imagen `k` veces más grande: se ve en el mismo sitio y del mismo tamaño.
 * Es el espejo de `grow_clip` en gl_streams.py.
 */
export function growClip(clip: TimelineClip, k = clipGrow(clip)): TimelineClip {
  if (k === 1) return clip;
  const inset = (v: number) => (v > 0 ? (((k - 1) / 2 + v / 100) / k) * 100 : 0);
  const fix: Partial<Record<string, (v: number) => number>> = {
    scale: (v) => v * k, scaleY: (v) => v * k, anchorX: (v) => v / k, anchorY: (v) => v / k,
    cropLeft: inset, cropTop: inset, cropRight: inset, cropBottom: inset,
  };
  const tr = clip.transform;
  const { left, top, right, bottom } = clip.effects.crop;
  return {
    ...clip,
    transform: { ...tr, scale: tr.scale * k, scaleY: tr.scaleY == null ? tr.scaleY : tr.scaleY * k, anchorX: (tr.anchorX ?? 0) / k, anchorY: (tr.anchorY ?? 0) / k },
    effects: { ...clip.effects, crop: { left: inset(left), top: inset(top), right: inset(right), bottom: inset(bottom) } },
    keyframes: Object.fromEntries(Object.entries(clip.keyframes ?? {}).map(([name, track]) => [name, fix[name] ? track?.map((key) => ({ ...key, value: fix[name]!(key.value) })) : track])),
  };
}
