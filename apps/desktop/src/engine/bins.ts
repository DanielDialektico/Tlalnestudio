import type { MediaAsset, ProjectBin, TlalneProject } from '../types/project';
import { activeSequenceId } from './nestedSequences';

/** Carpetas del panel Proyecto. Un medio o carpeta sin padre está en la raíz. */

const EMPTY: ProjectBin[] = [];
export const projectBins = (p: TlalneProject): ProjectBin[] => p.bins ?? EMPTY;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es', { numeric: true });

export function binContents(p: TlalneProject, binId: string | null): { bins: ProjectBin[]; assets: MediaAsset[] } {
  const known = new Set(projectBins(p).map((b) => b.id));
  // Si falta la carpeta de algo, se muestra en la raíz en vez de perderse.
  const home = (id?: string | null) => (id && known.has(id) ? id : null);
  return {
    bins: projectBins(p).filter((b) => home(b.parentId) === binId).sort(byName),
    assets: p.assets.filter((a) => home(a.binId) === binId),
  };
}

/** De la raíz hasta la carpeta, para las migas de pan. */
export function binPath(p: TlalneProject, binId: string | null): ProjectBin[] {
  const map = new Map(projectBins(p).map((b) => [b.id, b]));
  const path: ProjectBin[] = [];
  for (let b = binId ? map.get(binId) : undefined; b && !path.includes(b); b = b.parentId ? map.get(b.parentId) : undefined) path.unshift(b);
  return path;
}

/** Las carpetas dadas y todas las que llevan dentro. */
export function withInnerBins(p: TlalneProject, ids: string[]): Set<string> {
  const out = new Set(ids);
  for (let size = -1; size !== out.size; ) {
    size = out.size;
    for (const b of projectBins(p)) if (b.parentId && out.has(b.parentId)) out.add(b.id);
  }
  return out;
}

/** Mueve medios y carpetas a `target`; una carpeta no puede entrar en sí misma. */
export function moveToBin(p: TlalneProject, ids: string[], target: string | null): TlalneProject {
  const moving = new Set(ids);
  const into = new Set(binPath(p, target).map((b) => b.id));
  return {
    ...p,
    bins: projectBins(p).map((b) => (moving.has(b.id) && !into.has(b.id) ? { ...b, parentId: target } : b)),
    assets: p.assets.map((a) => (moving.has(a.id) ? { ...a, binId: target } : a)),
  };
}

export interface Removal {
  project: TlalneProject;
  assets: number;
  clips: number;
}

/** Quita medios y carpetas con todo su contenido, y los clips que los usan en cualquier secuencia. */
export function removeItems(p: TlalneProject, ids: string[]): Removal | { error: string } {
  const bins = withInnerBins(p, ids.filter((id) => projectBins(p).some((b) => b.id === id)));
  const gone = new Set(p.assets.filter((a) => ids.includes(a.id) || (a.binId && bins.has(a.binId))).map((a) => a.id));
  const sequenceIds = new Set(p.assets.filter((a) => gone.has(a.id) && a.sequenceId).map((a) => a.sequenceId!));
  if (sequenceIds.has(activeSequenceId(p))) return { error: 'La secuencia abierta no se puede eliminar: abre otra primero' };
  let clips = 0;
  const clean = <T extends Pick<TlalneProject, 'clips'>>(owner: T): T => {
    const dropped = new Set(owner.clips.filter((c) => gone.has(c.assetId)).map((c) => c.id));
    if (dropped.size === 0) return owner;
    clips += dropped.size;
    return {
      ...owner,
      clips: owner.clips.filter((c) => !dropped.has(c.id)).map((c) => (c.linkedClipId && dropped.has(c.linkedClipId) ? { ...c, linkedClipId: null } : c)),
    };
  };
  const project = clean({
    ...p,
    bins: projectBins(p).filter((b) => !bins.has(b.id)),
    assets: p.assets.filter((a) => !gone.has(a.id)),
    sequences: p.sequences?.filter((s) => !sequenceIds.has(s.id)).map(clean),
  });
  return { project, assets: gone.size, clips };
}
