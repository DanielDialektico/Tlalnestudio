import type { TimelineClip, TlalneProject } from '../types/project';

/** Nombre de cada paso, guardado junto a la copia del proyecto anterior a ese cambio. */
const labels = new WeakMap<TlalneProject, string>();

export const historyLabel = (snapshot: TlalneProject): string => labels.get(snapshot) ?? 'Cambio';
export const setHistoryLabel = (snapshot: TlalneProject, label: string) => void labels.set(snapshot, label);

const CLIP_CHANGES: [keyof TimelineClip, string][] = [
  ['trackId', 'Mover clip'],
  ['startSec', 'Mover clip'],
  ['sourceInSec', 'Recortar duración'],
  ['sourceOutSec', 'Recortar duración'],
  ['durationSec', 'Recortar duración'],
  ['speed', 'Velocidad'],
  ['reversed', 'Velocidad'],
  ['effectStack', 'Efectos'],
  ['color', 'Color'],
  ['effects', 'Efectos'],
  ['transform', 'Movimiento'],
  ['keyframes', 'Keyframes'],
  ['audio', 'Audio'],
  ['transitionIn', 'Transición'],
  ['transitionOut', 'Transición'],
  ['cutOut', 'Transición'],
  ['matting', 'Recorte de fondo'],
  ['disabled', 'Habilitar o deshabilitar'],
  ['name', 'Renombrar clip'],
  ['labelColor', 'Etiqueta de color'],
  ['linkedClipId', 'Vincular o desvincular'],
];

/** Describe un cambio comparando qué partes del proyecto son nuevas. */
export function describeChange(before: TlalneProject, after: TlalneProject): string {
  if (before.clips !== after.clips) {
    const old = new Map(before.clips.map((c) => [c.id, c]));
    const kept = after.clips.filter((c) => old.has(c.id)).length;
    const added = after.clips.length - kept;
    const removed = before.clips.length - kept;
    if (added && after.clips.some((c) => c.adjustment && !old.has(c.id))) return 'Capa de ajuste';
    if (added && removed) return 'Sobrescribir clips';
    if (added) return after.clips.some((c) => !old.has(c.id) && before.clips.some((b) => b.assetId === c.assetId && b.startSec < c.startSec && b.startSec + b.durationSec > c.startSec && b.trackId === c.trackId)) ? 'Cortar clip' : 'Agregar clip';
    if (removed) return 'Borrar clip';
    const changed = after.clips.find((c) => old.get(c.id) !== c);
    const was = changed && old.get(changed.id)!;
    const found = was && CLIP_CHANGES.find(([key]) => was[key] !== changed[key]);
    if (found) return `${found[1]}: ${changed.name}`;
  }
  if (before.overlays !== after.overlays) return after.overlays.length > before.overlays.length ? 'Agregar gráfico' : after.overlays.length < before.overlays.length ? 'Borrar gráfico' : 'Editar gráfico';
  if (before.subtitleCues !== after.subtitleCues || before.subtitleStyle !== after.subtitleStyle) return 'Subtítulos';
  if (before.tracks !== after.tracks) return before.tracks.length === after.tracks.length ? 'Mezcla de pistas' : 'Pistas';
  if (before.assets !== after.assets) return 'Medios';
  if (before.audioMaster !== after.audioMaster) return 'Mezcla';
  if (before.settings !== after.settings) return 'Ajustes de secuencia';
  return 'Secuencia';
}
