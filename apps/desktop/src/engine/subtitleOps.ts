import type { SubtitleCue } from '../types/project';

const round = (n: number) => Math.round(n * 1000) / 1000;
const MIN_CUE_SEC = 0.1;

/** Parte un subtítulo. Usa los tiempos de cada palabra si existen; si no, reparte el texto según el tiempo. */
export function splitCue(cue: SubtitleCue, atSec: number, newId: string): [SubtitleCue, SubtitleCue] | null {
  const inside = atSec > cue.startSec + MIN_CUE_SEC && atSec < cue.endSec - MIN_CUE_SEC;
  const at = round(inside ? atSec : (cue.startSec + cue.endSec) / 2);
  const texts = cue.text.trim().split(/\s+/).filter(Boolean);
  if (texts.length < 2 || cue.endSec - cue.startSec < MIN_CUE_SEC * 2) return null;
  // Si el texto se corrigió a mano, las palabras medidas ya no le corresponden.
  const timed = cue.words?.length === texts.length ? cue.words : undefined;
  const before = timed
    ? timed.filter((w) => (w.startSec + w.endSec) / 2 < at).length
    : Math.round((texts.length * (at - cue.startSec)) / (cue.endSec - cue.startSec));
  const cut = Math.min(texts.length - 1, Math.max(1, before));
  return [
    { ...cue, endSec: at, text: texts.slice(0, cut).join(' '), words: timed?.slice(0, cut) },
    { ...cue, id: newId, startSec: at, text: texts.slice(cut).join(' '), words: timed?.slice(cut) },
  ];
}

/** Une dos subtítulos en uno que dura desde el inicio del primero hasta el final del último. */
export function mergeCues(a: SubtitleCue, b: SubtitleCue): SubtitleCue {
  return {
    ...a,
    startSec: Math.min(a.startSec, b.startSec),
    endSec: Math.max(a.endSec, b.endSec),
    text: `${a.text.trim()} ${b.text.trim()}`.trim(),
    words: a.words && b.words ? [...a.words, ...b.words] : undefined,
  };
}
