import type { SequenceMarker, TimelineClip, TlalneProject } from '../types/project';
import { expandCuts } from './cutTransitions';
import { sequenceView, syncSequenceAssets } from './nestedSequences';
import { MIN_CLIP_SEC, adjustEdges, clipEnd, holdEdges, placeClips, withoutInnerFades, type MakeId } from './timelineOps';

const round = (v: number) => Math.round(v * 1000) / 1000;

export interface SequenceRange {
  inSec: number;
  outSec: number;
}

/** Rango marcado con I y O; el extremo que falta es el principio o el final. `null` si no hay ninguno. */
export function sequenceRange(project: TlalneProject, durationSec: number): SequenceRange | null {
  const { inSec = null, outSec = null } = project;
  if (inSec === null && outSec === null) return null;
  const start = inSec ?? 0;
  const end = outSec ?? durationSec;
  return end - start >= MIN_CLIP_SEC ? { inSec: start, outSec: end } : null;
}

interface Span {
  startSec: number;
  endSec: number;
}

/** Parte de un tramo que queda fuera del rango, ya recorrida para cerrar el hueco. */
function closeSpan({ startSec, endSec }: Span, { inSec, outSec }: SequenceRange): Span | null {
  const move = (t: number) => (t <= inSec ? t : t >= outSec ? t - (outSec - inSec) : inSec);
  const next = { startSec: round(move(startSec)), endSec: round(move(endSec)) };
  return next.endSec - next.startSec > 0.05 ? next : null;
}

/** Vacía el rango en las pistas sin bloquear, partiendo los clips que lo cruzan. */
function clearRange(project: TlalneProject, range: SequenceRange, makeId: MakeId): TimelineClip[] {
  const blanks = project.tracks
    .filter((t) => (t.kind === 'video' || t.kind === 'audio') && !t.locked)
    .map((t) => ({
      ...(project.clips[0] as TimelineClip),
      id: `__hueco_${t.id}`,
      trackId: t.id,
      linkedClipId: null,
      startSec: range.inSec,
      durationSec: round(range.outSec - range.inSec),
    }));
  if (project.clips.length === 0) return project.clips;
  return placeClips(project.clips, blanks, makeId).filter((c) => !c.id.startsWith('__hueco_'));
}

/** Levantar: quita lo que hay entre la entrada y la salida, y deja el hueco. */
export function liftRange(project: TlalneProject, range: SequenceRange, makeId: MakeId): TlalneProject {
  return { ...project, clips: clearRange(project, range, makeId) };
}

/** Extraer: quita el rango y cierra el hueco en todas las pistas, con subtítulos y gráficos. */
export function extractRange(project: TlalneProject, range: SequenceRange, makeId: MakeId): TlalneProject {
  const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  const length = range.outSec - range.inSec;
  return {
    ...project,
    clips: clearRange(project, range, makeId).map((c) =>
      !locked.has(c.trackId) && c.startSec >= range.outSec - 0.002 ? { ...c, startSec: round(c.startSec - length) } : c
    ),
    subtitleCues: project.subtitleCues.flatMap((cue) => {
      if (locked.has(cue.trackId)) return [cue];
      const span = closeSpan(cue, range);
      if (!span) return [];
      const words = cue.words?.flatMap((w) => {
        const inside = closeSpan(w, range);
        return inside ? [{ ...w, ...inside }] : [];
      });
      return [{ ...cue, ...span, words }];
    }),
    overlays: project.overlays.flatMap((o) => {
      if (locked.has(o.trackId ?? '')) return [o];
      const span = closeSpan({ startSec: o.startSec, endSec: o.startSec + o.durationSec }, range);
      return span ? [{ ...o, startSec: span.startSec, durationSec: round(span.endSec - span.startSec) }] : [];
    }),
  };
}

/** Recorta un clip que puede tener fotogramas congelados en los bordes: se quitan primero. */
function trimHeld(clip: TimelineClip, head: number, tail: number): TimelineClip {
  const h = Math.min(head, clip.holdStartSec ?? 0);
  const t = Math.min(tail, clip.holdEndSec ?? 0);
  return adjustEdges(h || t ? holdEdges(clip, -h, -t) : clip, head - h, -(tail - t));
}

/** Proyecto que se manda a exportar, con sus secuencias anidadas listas. */
export function projectForExport(project: TlalneProject, range: SequenceRange | null): TlalneProject {
  const main = prepare(project, range);
  if (!project.sequences?.length) return main;
  const sequences = project.sequences.map(({ id }) => {
    const { tracks, clips, overlays, subtitleCues } = prepare(sequenceView(project, id, id)!, null);
    return { id, tracks, clips, overlays, subtitleCues };
  });
  return { ...syncSequenceAssets(main), sequences };
}

/** Sin clips deshabilitados y, si se pide, solo el rango marcado. */
function prepare(project: TlalneProject, range: SequenceRange | null): TlalneProject {
  const enabled = expandCuts(project).filter((c) => !c.disabled);
  if (!range) return enabled === project.clips || (enabled.length === project.clips.length && enabled.every((c, i) => c === project.clips[i])) ? project : { ...project, clips: enabled };
  const { inSec, outSec } = range;
  const cutSpan = (startSec: number, endSec: number): Span | null => {
    const a = Math.max(startSec, inSec);
    const b = Math.min(endSec, outSec);
    return b - a > 0.001 ? { startSec: round(a - inSec), endSec: round(b - inSec) } : null;
  };
  return {
    ...project,
    clips: enabled.flatMap((c) => {
      const head = Math.max(0, inSec - c.startSec);
      const tail = Math.max(0, clipEnd(c) - outSec);
      if (c.durationSec - head - tail <= 0.001) return [];
      const cut = trimHeld(c, head, tail);
      return [{ ...withoutInnerFades(cut, head > 0, tail > 0), startSec: round(Math.max(0, cut.startSec - inSec)) }];
    }),
    subtitleCues: project.subtitleCues.flatMap((cue) => {
      const span = cutSpan(cue.startSec, cue.endSec);
      if (!span) return [];
      const words = cue.words?.flatMap((w) => {
        const inside = cutSpan(w.startSec, w.endSec);
        return inside ? [{ ...w, ...inside }] : [];
      });
      return [{ ...cue, ...span, words }];
    }),
    overlays: project.overlays.flatMap((o) => {
      const span = cutSpan(o.startSec, o.startSec + o.durationSec);
      return span ? [{ ...o, startSec: span.startSec, durationSec: round(span.endSec - span.startSec) }] : [];
    }),
  };
}

export const MARKER_COLORS = ['#5CCB5F', '#3FE0D0', '#E8B04B', '#FF66CC', '#B90101', '#FFFFFF'];

export function nextMarker(markers: SequenceMarker[], fromSec: number, dir: -1 | 1): SequenceMarker | undefined {
  const sorted = [...markers].sort((a, b) => a.timeSec - b.timeSec);
  return dir > 0 ? sorted.find((m) => m.timeSec > fromSec + 0.002) : sorted.filter((m) => m.timeSec < fromSec - 0.002).pop();
}
