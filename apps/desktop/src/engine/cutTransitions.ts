import type { CutTransition, MediaAsset, TimelineClip, TlalneProject } from '../types/project';
import { isUniformScale } from './keyframes';
import { mediaSizeInFrame } from './monitorTransform';
import { SHADER_TRANSITIONS } from './shaders';
import { adjustEdges, clipEnd, holdEdges, mediaRoom } from './timelineOps';

const EPS = 0.02;

/** Clip pegado al final de `clip` en su misma pista. */
export function nextAtCut(clips: TimelineClip[], clip: TimelineClip): TimelineClip | undefined {
  const end = clipEnd(clip);
  return clips.find((c) => c.id !== clip.id && c.trackId === clip.trackId && Math.abs(c.startSec - end) < EPS);
}

/** Transición vigente del corte: si los clips ya no están pegados, no se aplica. */
export function activeCut(clips: TimelineClip[], left: TimelineClip): { cut: CutTransition; right: TimelineClip } | null {
  const cut = left.cutOut;
  if (!cut || cut.type === 'none') return null;
  const right = nextAtCut(clips, left);
  return right?.id === cut.nextId ? { cut, right } : null;
}

export interface CutSpan {
  /** Segundos que la transición ocupa antes y después del corte. */
  before: number;
  after: number;
}

/** Reparte la duración según la alineación, sin pasar de lo que miden los clips. */
export function cutSpan(left: TimelineClip, right: TimelineClip, cut: CutTransition): CutSpan {
  const share = cut.align === 'center' ? 0.5 : cut.align === 'end' ? 1 : 0;
  // Cada clip limita su transición a la mitad de lo que dura ya extendido.
  const d = Math.min(cut.durationSec, right.durationSec / (2 - share), left.durationSec / (1 + share));
  return { before: d * share, after: d * (1 - share) };
}

/** Segundos de material que faltan a cada lado: ahí se repite el fotograma del borde, como en Premiere. */
export function missingMedia(left: TimelineClip, right: TimelineClip, cut: CutTransition, assets: MediaAsset[]): number {
  const { before, after } = cutSpan(left, right, cut);
  return Math.max(0, before - mediaRoom(right, assets).head, after - mediaRoom(left, assets).tail);
}

/** ¿La imagen tapa todo el encuadre durante toda su duración? */
function coversFrame(clip: TimelineClip, project: TlalneProject): boolean {
  if (clip.adjustment) return true;
  if (clip.kind !== 'video' || clip.matting?.enabled || clip.effectStack?.some((e) => e.enabled)) return false;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  // Una secuencia anidada puede tener zonas transparentes.
  if (asset?.sequenceId) return false;
  const size = mediaSizeInFrame(asset, project.settings);
  const { width, height } = project.settings;
  const t = clip.transform;
  const crop = clip.effects.crop;
  return (
    size.width >= width - 1 && size.height >= height - 1 && isUniformScale(clip) &&
    !t.x && !t.y && !t.rotation && !t.anchorX && !t.anchorY && t.scale >= 1 && t.opacity >= 1 &&
    !(crop.left || crop.top || crop.right || crop.bottom) && !clip.effects.chromaKey?.enabled &&
    Object.entries(clip.keyframes ?? {}).every(([prop, list]) => prop === 'volumeDb' || !list?.length)
  );
}

/** Extiende el material de un clip; lo que falte se cubre congelando el fotograma del borde. */
function extend(clip: TimelineClip, head: number, tail: number, assets: MediaAsset[]): TimelineClip {
  const room = mediaRoom(clip, assets);
  const h = Math.min(head, room.head);
  const t = Math.min(tail, room.tail);
  const grown = adjustEdges(clip, -h, t);
  return clip.kind === 'audio' ? grown : holdEdges(grown, head - h, tail - t);
}

const cache = new WeakMap<TimelineClip[], { project: TlalneProject; clips: TimelineClip[] }>();

/**
 * Convierte cada transición de corte en dos clips que se enciman, con transiciones de entrada y salida
 * normales. El monitor y la exportación trabajan con este resultado; el proyecto no cambia.
 */
export function expandCuts(project: TlalneProject): TimelineClip[] {
  const { clips, assets, tracks, settings, overlays } = project;
  if (!clips.some((c) => c.cutOut)) return clips;
  const hit = cache.get(clips);
  if (hit && hit.project.assets === assets && hit.project.tracks === tracks && hit.project.settings === settings && hit.project.overlays === overlays) return hit.clips;
  const live = clips.filter((c) => !c.disabled);
  const out = new Map(clips.map((c) => [c.id, c]));
  const orders = new Map(tracks.filter((t) => t.visible && (t.kind === 'video' || t.kind === 'graphic')).map((t) => [t.id, t.order]));
  for (const original of live) {
    const found = activeCut(live, original);
    if (!found) continue;
    const { cut, right: next } = found;
    const { before, after } = cutSpan(original, next, cut);
    let left = out.get(original.id)!;
    let right = out.get(next.id)!;
    if (original.kind === 'audio') {
      const grownLeft = extend(left, 0, after, assets);
      const grownRight = extend(right, before, 0, assets);
      const fadeCurve = cut.curve ?? 'qsin';
      left = { ...grownLeft, audio: { ...left.audio, fadeCurve, fadeOutSec: before + grownLeft.durationSec - left.durationSec } };
      right = { ...grownRight, audio: { ...right.audio, fadeCurve, fadeInSec: after + grownRight.durationSec - right.durationSec } };
    } else if (cut.type === 'dip-to-black') {
      left = { ...left, transitionOut: { type: before > 0.02 ? cut.type : 'none', durationSec: before } };
      right = { ...right, transitionIn: { type: after > 0.02 ? cut.type : 'none', durationSec: after } };
    } else {
      const durationSec = before + after;
      left = extend(left, 0, after, assets);
      const shader = SHADER_TRANSITIONS.has(cut.type);
      const type = shader && (left.adjustment || right.adjustment) ? 'cross-dissolve' : cut.type;
      right = { ...extend(right, before, 0, assets), transitionIn: { type, durationSec, ...(shader ? { params: cut.params, fromClipId: left.id } : {}) } };
      if (cut.type === 'slide-left') left = { ...left, transitionOut: { type: cut.type, durationSec } };
      else if (cut.type === 'cross-dissolve' && right.effects.blendMode === 'normal' && !coversFrame(next, project)) {
        // Donde el clip que entra no tapa al que sale, ambos deben cruzarse. Sobre negro, sumarlos da la mezcla exacta.
        const end = clipEnd(right);
        const start = Math.min(left.startSec, right.startSec);
        const own = orders.get(next.trackId) ?? 0;
        const under = (trackId: string | undefined, from: number, to: number) => (orders.get(trackId ?? '') ?? Infinity) < own && from < end && to > start;
        const below = live.some((c) => under(c.trackId, c.startSec, clipEnd(c))) || (overlays ?? []).some((o) => under(o.trackId, o.startSec, o.startSec + o.durationSec));
        if (!below) {
          left = { ...left, transitionOut: { type: cut.type, durationSec } };
          right = { ...right, effects: { ...right.effects, blendMode: 'plus-lighter' } };
        }
      }
    }
    out.set(left.id, left);
    out.set(right.id, right);
  }
  const result = clips.map((c) => out.get(c.id)!);
  cache.set(clips, { project, clips: result });
  return result;
}
