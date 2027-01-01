import type { EffectEntry, GraphicOverlay, TimelineClip, TlalneProject } from '../types/project';
import { expandCuts } from './cutTransitions';
import { effectDefaults } from './effectOps';

/**
 * Incrustación por pista mate: un clip se ve solo donde lo deja la imagen de otra pista.
 * La mate se compone con el clip ya colocado en el encuadre, después de sus demás efectos.
 * Es el espejo de lo que hace gl_streams.py: si cambias una, cambia la otra.
 */
export interface Matte {
  trackId: string;
  params: { luma_key: number; flip_key: boolean };
}

const read = (e: EffectEntry) => ({ ...effectDefaults('trackMatte'), ...e.params });

/** Mates activas de un clip. Una pista no puede ser la mate de sus propios clips. */
export function clipMattes(clip: TimelineClip, project: TlalneProject): Matte[] {
  return (clip.effectStack ?? []).flatMap((e) => {
    if (!e.enabled || e.type !== 'trackMatte') return [];
    const { matteTrack, channel, invert } = read(e);
    const found = project.tracks.some((t) => t.id === matteTrack && t.id !== clip.trackId && (t.kind === 'video' || t.kind === 'graphic'));
    return found ? [{ trackId: String(matteTrack), params: { luma_key: channel === 'luma' ? 1 : 0, flip_key: Boolean(invert) } }] : [];
  });
}

const hiddenCache = new WeakMap<TlalneProject, Set<string>>();

/** Clips y gráficos que solo sirven de mate: no se ven por sí mismos si coinciden en el tiempo con el clip que los usa. */
export function hiddenByMatte(project: TlalneProject): Set<string> {
  const hit = hiddenCache.get(project);
  if (hit) return hit;
  const out = new Set<string>();
  const shown = new Set(project.tracks.filter((t) => t.kind === 'video' && t.visible).map((t) => t.id));
  const clips = expandCuts(project);
  for (const clip of clips) {
    if (clip.disabled || !shown.has(clip.trackId)) continue;
    for (const { trackId } of clipMattes(clip, project)) {
      const meets = (o: TimelineClip | GraphicOverlay) => o.trackId === trackId && o.startSec < clip.startSec + clip.durationSec - 1e-3 && o.startSec + o.durationSec > clip.startSec + 1e-3;
      for (const item of [...clips, ...(project.overlays ?? [])]) if (meets(item)) out.add(item.id);
    }
  }
  hiddenCache.set(project, out);
  return out;
}

const scenes = new WeakMap<TlalneProject, Map<string, TlalneProject>>();

/** El proyecto con solo lo que hay en la pista mate, aunque esté oculta. */
export function matteScene(project: TlalneProject, trackId: string): TlalneProject {
  const byTrack = scenes.get(project) ?? new Map<string, TlalneProject>();
  scenes.set(project, byTrack);
  const hit = byTrack.get(trackId);
  if (hit) return hit;
  const scene = {
    ...project,
    tracks: project.tracks.map((t) => ({ ...t, visible: t.id === trackId })),
    clips: expandCuts(project)
      .filter((c) => c.trackId === trackId)
      .map((c) => (c.effectStack?.some((e) => e.type === 'trackMatte') ? { ...c, effectStack: c.effectStack.filter((e) => e.type !== 'trackMatte') } : c)),
    overlays: (project.overlays ?? []).filter((o) => o.trackId === trackId),
  };
  byTrack.set(trackId, scene);
  return scene;
}
