import type { MediaAsset, SequenceData, TimelineClip, TlalneProject } from '../types/project';
import { clipEnd, type MakeId } from './timelineOps';

/**
 * El proyecto lleva abierta una secuencia: sus pistas, clips, gráficos y subtítulos están en los campos de siempre.
 * Las demás se guardan en `sequences`, y cada una tiene un medio con `sequenceId`, así que se inserta, recorta
 * y anima como cualquier video.
 */

export const MAIN_SEQUENCE_ID = 'seq_main';
const MIN_SEC = 0.1;

export const activeSequenceId = (p: TlalneProject): string => p.sequenceId ?? MAIN_SEQUENCE_ID;

type Content = Pick<SequenceData, 'clips' | 'overlays' | 'subtitleCues'>;

function duration({ clips, overlays, subtitleCues }: Content): number {
  const ends = [...clips.map(clipEnd), ...(overlays ?? []).map((o) => o.startSec + o.durationSec), ...subtitleCues.map((c) => c.endSec)];
  return Math.max(MIN_SEC, Math.round(Math.max(0, ...ends) * 1000) / 1000);
}

function takeActive(p: TlalneProject, playheadSec = 0): SequenceData {
  return {
    id: activeSequenceId(p), tracks: p.tracks, clips: p.clips, subtitleCues: p.subtitleCues, overlays: p.overlays,
    markers: p.markers, inSec: p.inSec ?? null, outSec: p.outSec ?? null, playheadSec,
  };
}

function sequenceAsset(p: TlalneProject, id: string, name: string, content: Content): MediaAsset {
  return {
    id, sequenceId: id, name, kind: 'video', sourcePath: '', durationSec: duration(content),
    width: p.settings.width, height: p.settings.height, fps: p.settings.fps, hasVideo: true, hasAudio: true,
  };
}

/** Pone al día la duración del medio de cada secuencia y crea el de la abierta si aún no lo tiene. */
export function syncSequenceAssets(p: TlalneProject): TlalneProject {
  if (!p.sequences?.length) return p;
  const all = [takeActive(p), ...p.sequences];
  const byId = new Map(all.map((s) => [s.id, s]));
  let changed = false;
  const assets = p.assets.map((a) => {
    const seq = a.sequenceId ? byId.get(a.sequenceId) : undefined;
    if (!seq) return a;
    byId.delete(seq.id);
    const next = duration(seq);
    if (a.durationSec === next && a.width === p.settings.width && a.height === p.settings.height) return a;
    changed = true;
    return { ...a, durationSec: next, width: p.settings.width, height: p.settings.height, fps: p.settings.fps };
  });
  if (!changed && byId.size === 0) return p;
  return { ...p, assets: [...assets, ...[...byId.values()].map((s, i) => sequenceAsset(p, s.id, s.id === MAIN_SEQUENCE_ID ? 'Secuencia 01' : `Secuencia ${i + 1}`, s))] };
}

/** Todas las secuencias, con la abierta incluida, en el orden en que se crearon. */
export function listSequences(p: TlalneProject): MediaAsset[] {
  return p.assets.filter((a) => a.sequenceId);
}

function contentOf(p: TlalneProject, id: string): SequenceData | undefined {
  return id === activeSequenceId(p) ? takeActive(p) : p.sequences?.find((s) => s.id === id);
}

/** ¿La secuencia `id` muestra a `target`, directamente o a través de otras? */
export function containsSequence(p: TlalneProject, id: string, target: string): boolean {
  if (id === target) return true;
  const assets = new Map(p.assets.map((a) => [a.id, a.sequenceId]));
  const seen = new Set<string>();
  const visit = (seqId: string): boolean => {
    if (seqId === target) return true;
    if (seen.has(seqId)) return false;
    seen.add(seqId);
    return (contentOf(p, seqId)?.clips ?? []).some((c) => {
      const inner = assets.get(c.assetId);
      return inner ? visit(inner) : false;
    });
  };
  return visit(id);
}

/** Abre otra secuencia y guarda la actual con la posición de su cabezal. */
export function switchSequence(p: TlalneProject, id: string, playheadSec: number): { project: TlalneProject; playheadSec: number } | null {
  const target = p.sequences?.find((s) => s.id === id);
  if (!target) return null;
  const { id: sequenceId, playheadSec: at = 0, ...content } = target;
  const sequences = p.sequences!.map((s) => (s.id === id ? takeActive(p, playheadSec) : s));
  return { project: syncSequenceAssets({ ...p, ...content, sequenceId, sequences }), playheadSec: at };
}

export function addSequence(p: TlalneProject, id: string, name: string, content: Omit<SequenceData, 'id'>): TlalneProject {
  const sequences = [...(p.sequences ?? []), { ...content, id }];
  return syncSequenceAssets({ ...p, sequences, assets: [...p.assets, sequenceAsset(p, id, name, content)] });
}

/** Mueve clips a una secuencia nueva y deja en su lugar un solo clip, con su audio si lo hay. */
export function nestClips(
  p: TlalneProject,
  ids: string[],
  name: string,
  makeId: MakeId,
  defaults: () => Omit<TimelineClip, 'id' | 'assetId' | 'trackId' | 'kind' | 'name' | 'startSec' | 'durationSec' | 'sourceInSec' | 'sourceOutSec' | 'linkedClipId' | 'speed'>
): { project: TlalneProject; clipIds: string[] } | null {
  const inside = new Set(ids);
  const picked = p.clips.filter((c) => inside.has(c.id));
  if (picked.length === 0) return null;
  const start = Math.min(...picked.map((c) => c.startSec));
  const end = Math.max(...picked.map(clipEnd));
  const id = makeId('seq');
  const order = new Map(p.tracks.map((t) => [t.id, t.order]));
  const lowest = (audio: boolean) =>
    picked.filter((c) => (c.kind === 'audio') === audio).sort((a, b) => order.get(a.trackId)! - order.get(b.trackId)!)[0]?.trackId;
  const videoTrack = lowest(false);
  const audioTrack = lowest(true);
  const rest = p.clips.filter((c) => !inside.has(c.id));
  // Otro clip en medio de los anidados ocuparía el mismo lugar que el clip nuevo.
  const blocked = rest.some((c) => (c.trackId === videoTrack || c.trackId === audioTrack) && c.startSec < end - 0.002 && clipEnd(c) > start + 0.002);
  if (blocked) return null;
  const content = {
    tracks: p.tracks.map(({ target: _t, ...t }) => ({ ...t, locked: false, muted: false, solo: false, visible: true })),
    clips: picked.map((c) => ({ ...c, startSec: Math.round((c.startSec - start) * 1000) / 1000 })),
    subtitleCues: [],
    overlays: [],
  };
  const project = addSequence(p, id, name, content);
  const length = Math.round((end - start) * 1000) / 1000;
  const clip = (kind: 'video' | 'audio', trackId: string): TimelineClip => ({
    ...defaults(), id: makeId('clip'), assetId: id, trackId, kind, name, startSec: start, durationSec: length,
    sourceInSec: 0, sourceOutSec: length, linkedClipId: null, speed: 1,
  });
  const video = videoTrack ? clip('video', videoTrack) : null;
  const audio = audioTrack ? clip('audio', audioTrack) : null;
  if (video && audio) {
    video.linkedClipId = audio.id;
    audio.linkedClipId = video.id;
  }
  const added = [video, audio].filter((c): c is TimelineClip => c !== null);
  return { project: { ...project, clips: [...rest, ...added] }, clipIds: added.map((c) => c.id) };
}

const views = new WeakMap<object, Map<string, { base: TlalneProject; view: TlalneProject }>>();

/**
 * La secuencia `id` vista como un proyecto propio. Sus clips llevan `scope` en el id, para que la misma
 * secuencia pueda verse dos veces a la vez sin confundir sus capas.
 */
export function sequenceView(p: TlalneProject, id: string, scope: string): TlalneProject | null {
  const seq = contentOf(p, id);
  if (!seq) return null;
  const key = seq.clips;
  const byScope = views.get(key) ?? new Map();
  views.set(key, byScope);
  const hit = byScope.get(scope);
  if (hit && hit.base.assets === p.assets && hit.base.sequences === p.sequences && hit.base.settings === p.settings && hit.view.tracks === seq.tracks && hit.view.overlays === seq.overlays) return hit.view;
  const own = (clipId: string) => `${scope}/${clipId}`;
  const view: TlalneProject = {
    ...p,
    sequenceId: id,
    tracks: seq.tracks,
    overlays: seq.overlays,
    subtitleCues: seq.subtitleCues,
    clips: seq.clips.map((c) => ({
      ...c,
      id: own(c.id),
      linkedClipId: c.linkedClipId ? own(c.linkedClipId) : null,
      cutOut: c.cutOut ? { ...c.cutOut, nextId: own(c.cutOut.nextId) } : undefined,
    })),
  };
  byScope.set(scope, { base: p, view });
  return view;
}
