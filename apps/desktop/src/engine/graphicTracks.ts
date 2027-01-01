import type { GraphicOverlay, TlalneProject, Track, TrackKind } from '../types/project';

const isVisual = (t: Track) => t.kind === 'video' || t.kind === 'graphic';

/** Como en Premiere: imagen arriba con la pista más alta primero, luego subtítulos y audio. */
export function sortTracks(tracks: Track[]): Track[] {
  const rank = (k: TrackKind) => (k === 'video' || k === 'graphic' ? 0 : k === 'subtitle' ? 1 : 2);
  return [...tracks].sort((a, b) => rank(a.kind) - rank(b.kind) || (isVisual(a) ? b.order - a.order : a.order - b.order));
}

const newTrack = (id: string, name: string, kind: TrackKind, order: number): Track => ({
  id, name, kind, order, muted: false, solo: false, locked: false, visible: true,
});

/** Agrega una pista. Una de video nueva queda sobre las de video, pero debajo de los gráficos que estaban arriba. */
export function withNewTrack(tracks: Track[], kind: TrackKind): { tracks: Track[]; track: Track } {
  const prefix = { video: 'V', graphic: 'G', audio: 'A', subtitle: 'S' }[kind];
  const ids = new Set(tracks.map((t) => t.id));
  let number = tracks.filter((t) => t.kind === kind).length + 1;
  while (ids.has(`${prefix.toLowerCase()}${number}`)) number += 1;
  const peers = tracks.filter((t) => (kind === 'graphic' ? isVisual(t) : t.kind === kind));
  const order = peers.reduce((m, t) => Math.max(m, t.order), 0) + 1;
  const track = newTrack(`${prefix.toLowerCase()}${number}`, `${prefix}${number}`, kind, order);
  const rest = kind === 'video' ? tracks.map((t) => (t.kind === 'graphic' && t.order >= order ? { ...t, order: t.order + 1 } : t)) : tracks;
  return { tracks: sortTracks([...rest, track]), track };
}

/** Los proyectos anteriores tenían una sola pista de gráficos, que no se guardaba. */
export function withGraphicTrack<T extends Pick<TlalneProject, 'tracks' | 'overlays'>>(project: T): T {
  const has = project.tracks.some((t) => t.kind === 'graphic');
  const tracks = has ? project.tracks : withNewTrack(project.tracks, 'graphic').tracks;
  const ids = new Set(tracks.filter((t) => t.kind === 'graphic').map((t) => t.id));
  const base = graphicTracks(tracks)[0].id;
  const overlays = project.overlays ?? [];
  if (has && overlays.every((o) => o.trackId && ids.has(o.trackId))) return project;
  return { ...project, tracks, overlays: overlays.map((o) => (o.trackId && ids.has(o.trackId) ? o : { ...o, trackId: base })) };
}

/** De abajo hacia arriba. */
export const graphicTracks = (tracks: Track[]): Track[] => tracks.filter((t) => t.kind === 'graphic').sort((a, b) => a.order - b.order);

/** Pista libre para un gráfico nuevo: la de destino, la primera con espacio o la más alta. */
export function trackForGraphic(project: TlalneProject, startSec: number, durationSec: number): string | undefined {
  const open = graphicTracks(project.tracks).filter((t) => !t.locked);
  const busy = (t: Track) => project.overlays.some((o) => o.trackId === t.id && o.startSec < startSec + durationSec - 0.01 && o.startSec + o.durationSec > startSec + 0.01);
  return (open.find((t) => t.target) ?? open.find((t) => !busy(t)) ?? open.at(-1))?.id;
}

/** Intercambia una pista de imagen con la que tiene encima (1) o debajo (-1). */
export function moveTrack(tracks: Track[], trackId: string, dir: 1 | -1): Track[] | null {
  const visual = tracks.filter(isVisual).sort((a, b) => a.order - b.order);
  const from = visual.findIndex((t) => t.id === trackId);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= visual.length) return null;
  [visual[from], visual[to]] = [visual[to], visual[from]];
  const orders = new Map(visual.map((t, i) => [t.id, i + 1]));
  return sortTracks(tracks.map((t) => (orders.has(t.id) ? { ...t, order: orders.get(t.id)! } : t)));
}

export function visibleOverlays(project: TlalneProject, timeSec: number): GraphicOverlay[] {
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  return (project.overlays ?? [])
    .filter((o) => timeSec >= o.startSec && timeSec <= o.startSec + o.durationSec && tracks.get(o.trackId ?? '')?.visible !== false)
    .sort((a, b) => overlayOrder(tracks, a) - overlayOrder(tracks, b));
}

/** Un gráfico sin pista conocida va encima de todo. */
export const overlayOrder = (tracks: Map<string, Track>, overlay: GraphicOverlay): number => tracks.get(overlay.trackId ?? '')?.order ?? Infinity;
