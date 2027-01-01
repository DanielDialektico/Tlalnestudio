import { beforeEach, describe, expect, it } from 'vitest';
import { getSelectedIds, useEditorStore } from './editorStore';
import type { MediaAsset, TimelineClip } from '../types/project';

const video: MediaAsset = {
  id: 'vid', name: 'toma.mp4', kind: 'video', sourcePath: 'C:/toma.mp4', durationSec: 10, hasVideo: true, hasAudio: true,
};
const photo: MediaAsset = {
  id: 'img', name: 'foto.png', kind: 'image', sourcePath: 'C:/foto.png', durationSec: 5, hasVideo: true, hasAudio: false,
};

const S = () => useEditorStore.getState();
const clip = (id: string) => S().project.clips.find((c) => c.id === id)!;
const mate = (id: string) => clip(clip(id).linkedClipId!);
const span = (id: string) => [clip(id).startSec, clip(id).startSec + clip(id).durationSec];
const source = (id: string) => [clip(id).sourceInSec, clip(id).sourceOutSec];
const onTrack = (trackId: string) =>
  S().project.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startSec - b.startSec);

/** Inserta 4 s de material (del segundo 3 al 7) y devuelve el id del clip de video. */
function put(startSec: number, trackId = 'v1', mode: 'both' | 'video' | 'audio' = 'both'): string {
  S().insertClipRange('vid', { startSec, trackId, sourceInSec: 3, sourceOutSec: 7, mode });
  return S().selectedClipId!;
}

function overlaps(clips: TimelineClip[]): string[] {
  const out: string[] = [];
  for (const a of clips)
    for (const b of clips)
      if (a !== b && a.trackId === b.trackId && a.startSec <= b.startSec && a.startSec + a.durationSec > b.startSec + 0.0025)
        out.push(`${a.trackId}: ${a.startSec}+${a.durationSec} / ${b.startSec}`);
  return out;
}

function expectUndoRestores(action: () => void) {
  const before = JSON.stringify(S().project);
  const steps = S().past.length;
  action();
  const after = JSON.stringify(S().project);
  expect(after).not.toBe(before);
  expect(S().past.length).toBe(steps + 1);
  S().undo();
  expect(JSON.stringify(S().project)).toBe(before);
  S().redo();
  expect(JSON.stringify(S().project)).toBe(after);
}

beforeEach(() => {
  S().newProject('Prueba');
  useEditorStore.setState({ clipboard: [], selectedClipIds: [] });
  S().importAsset(video);
  S().importAsset(photo);
});

describe('sobrescribir y no encimar', () => {
  it('al soltar un clip sobre otro reemplaza la parte cubierta, en video y audio', () => {
    const a = put(0);
    const b = put(10);
    expectUndoRestores(() => S().moveClip(b, 3));
    expect(span(a)).toEqual([0, 3]);
    expect(source(a)).toEqual([3, 6]);
    expect(span(mate(a).id)).toEqual([0, 3]);
    expect(span(b)).toEqual([3, 7]);
  });

  it('al caer en medio parte el clip y conserva los vínculos de cada trozo', () => {
    const a = put(0);
    S().insertClipRange('vid', { startSec: 1, sourceInSec: 0, sourceOutSec: 1 });
    const [left, middle, right] = onTrack('v1');
    expect(left.id).toBe(a);
    expect([left, middle, right].map((c) => [c.startSec, c.durationSec])).toEqual([[0, 1], [1, 1], [2, 2]]);
    expect([right.sourceInSec, right.sourceOutSec]).toEqual([5, 7]);
    expect(mate(right.id).trackId).toBe('a1');
    expect(mate(right.id).linkedClipId).toBe(right.id);
    expect(mate(left.id).linkedClipId).toBe(left.id);
  });

  it('un arrastre que solo pasa por encima no daña los clips intermedios', () => {
    const a = put(0);
    const b = put(4);
    const base = S().project;
    S().moveSelection([b], -3, 0, 'video', base);
    expect(span(a)).toEqual([0, 1]);
    S().moveSelection([b], 5, 0, 'video', base);
    expect(span(a)).toEqual([0, 4]);
    expect(span(b)).toEqual([9, 13]);
  });

  it('el recorte normal se detiene en el vecino', () => {
    const a = put(0);
    put(5);
    S().trimClipEnd(a, 9);
    expect(span(a)).toEqual([0, 5]);
  });

  it('duplicar y congelar abren espacio en vez de encimar', () => {
    const a = put(0);
    const b = put(4);
    S().duplicateClip(a);
    expect(clip(b).startSec).toBe(8);
    expect(clip(S().selectedClipId!).startSec).toBe(4);
    S().createFreezeFrameAtPlayhead(b);
    expect(overlaps(S().project.clips)).toEqual([]);
  });

  it('bajar la velocidad empuja lo que sigue, y Rate Stretch se detiene en el vecino', () => {
    const a = put(0);
    const b = put(5);
    S().updateClipSpeed(a, 0.5, { stopAtNeighbor: true });
    expect(span(a)[1]).toBeLessThanOrEqual(5);
    S().updateClipSpeed(a, 0.5);
    expect(span(a)).toEqual([0, 8]);
    expect(clip(b).startSec).toBe(8);
    expect(mate(b).startSec).toBe(8);
  });
});

describe('pistas bloqueadas', () => {
  it('ninguna herramienta modifica clips de una pista bloqueada', () => {
    const a = put(0);
    put(4);
    S().toggleTrackFlag('v1', 'locked');
    S().toggleTrackFlag('a1', 'locked');
    const before = JSON.stringify(S().project.clips);
    S().moveClip(a, 2);
    S().trimClipStart(a, 1);
    S().trimClipEnd(a, 2);
    S().rippleTrimClip(a, 'end', -1);
    S().rollingTrimClip(a, 'end', -1);
    S().slipClipBy(a, 1);
    S().splitClipAtTime(2, a);
    S().duplicateClip(a);
    S().updateClipSpeed(a, 2);
    S().createFreezeFrameAtPlayhead(a);
    S().deleteClip(a);
    S().rippleDeleteClip(a);
    S().copySelection();
    S().pasteAtPlayhead();
    S().insertClipRange('vid', { startSec: 0, trackId: 'v1', mode: 'video' });
    // La inserción busca otra pista libre; lo bloqueado queda igual.
    expect(JSON.stringify(S().project.clips.filter((c) => ['v1', 'a1'].includes(c.trackId)))).toBe(before);
  });
});

describe('selección múltiple', () => {
  it('agrega y quita clips con su audio, y descarta los que ya no existen', () => {
    const a = put(0);
    const b = put(4);
    S().setSelectedClipId(a);
    S().toggleClipSelection(b);
    expect(getSelectedIds(S())).toHaveLength(4);
    S().toggleClipSelection(a);
    expect(getSelectedIds(S()).sort()).toEqual([b, mate(b).id].sort());
    S().undo();
    expect(getSelectedIds(S())).toEqual([]);
  });

  it('mueve, borra y duplica el grupo en un solo paso', () => {
    const a = put(0);
    const b = put(6);
    S().selectAllClips();
    const ids = getSelectedIds(S());
    expectUndoRestores(() => S().moveSelection(ids, 2, 1, 'video'));
    expect([clip(a).startSec, clip(b).startSec]).toEqual([2, 8]);
    // V1 ya es la pista más baja: el grupo no puede bajar más.
    expect(clip(a).trackId).toBe('v1');
    S().moveSelection(ids, 0, -1, 'video');
    expect([clip(a).trackId, clip(b).trackId, mate(a).trackId]).toEqual(['v2', 'v2', 'a1']);
    expectUndoRestores(() => S().duplicateClips(ids));
    expect(S().project.clips).toHaveLength(8);
    expectUndoRestores(() => S().deleteClip(ids));
    expect(S().project.clips).toHaveLength(4);
  });

  it('el grupo se detiene junto en el segundo 0', () => {
    const a = put(1);
    const b = put(6);
    S().moveSelection([a, b], -5, 0, 'video');
    expect([clip(a).startSec, clip(b).startSec]).toEqual([0, 5]);
  });

  it('el borrado ripple de varios clips cierra cada hueco', () => {
    const a = put(0);
    const b = put(4);
    const c = put(8);
    const d = put(12);
    expectUndoRestores(() => S().rippleDeleteClip([a, c]));
    expect([clip(b).startSec, clip(d).startSec, mate(d).startSec]).toEqual([0, 4, 4]);
  });
});

describe('copiar, cortar y pegar', () => {
  it('pega en el cabezal con vínculos propios y sobrescribe', () => {
    const a = put(0);
    const b = put(4);
    S().setSelectedClipId(a);
    S().copySelection();
    S().setPlayheadSec(6);
    expectUndoRestores(() => S().pasteAtPlayhead());
    expect(span(b)).toEqual([4, 6]);
    const copy = onTrack('v1')[2];
    expect([copy.startSec, copy.durationSec]).toEqual([6, 4]);
    expect(mate(copy.id).linkedClipId).toBe(copy.id);
    expect(copy.id).not.toBe(a);
    expect(S().playheadSec).toBe(10);
  });

  it('cortar quita los clips y pegar los devuelve', () => {
    const a = put(2);
    S().setSelectedClipId(a);
    expectUndoRestores(() => S().cutSelection());
    expect(S().project.clips).toHaveLength(0);
    S().setPlayheadSec(1);
    S().pasteAtPlayhead();
    expect(onTrack('v1')[0].startSec).toBe(1);
    expect(onTrack('a1')).toHaveLength(1);
  });
});

describe('Ripple (B)', () => {
  it('recorta el final y arrastra lo que sigue', () => {
    const a = put(0);
    const b = put(4);
    expectUndoRestores(() => S().rippleTrimClip(a, 'end', -1.5));
    expect(span(a)).toEqual([0, 2.5]);
    expect([clip(b).startSec, mate(b).startSec]).toEqual([2.5, 2.5]);
  });

  it('alarga hasta el límite del material y empuja', () => {
    const a = put(0);
    const b = put(4);
    S().rippleTrimClip(a, 'end', 50);
    expect(span(a)).toEqual([0, 7]);
    expect(source(a)).toEqual([3, 10]);
    expect(clip(b).startSec).toBe(7);
  });

  it('por la entrada conserva el inicio y cambia el material', () => {
    const a = put(0);
    const b = put(4);
    S().rippleTrimClip(a, 'start', 1);
    expect([span(a), source(a), clip(b).startSec]).toEqual([[0, 3], [4, 7], 3]);
    S().rippleTrimClip(a, 'start', -3);
    expect([span(a), source(a), clip(b).startSec]).toEqual([[0, 6], [1, 7], 6]);
  });

  it('no desincroniza clips cuyo audio está en una pista compartida', () => {
    const a = put(0, 'v2', 'video');
    const b = put(4, 'v2');
    const c = put(8, 'v1');
    S().rippleTrimClip(a, 'end', -1);
    expect([clip(b).startSec, mate(b).startSec]).toEqual([3, 3]);
    expect([clip(c).startSec, mate(c).startSec]).toEqual([7, 7]);
  });
});

describe('Rolling (N)', () => {
  it('mueve el corte sin cambiar la duración total', () => {
    const a = put(0);
    const b = put(4);
    expectUndoRestores(() => S().rollingTrimClip(a, 'end', 1));
    expect([span(a), span(b), source(a), source(b)]).toEqual([[0, 5], [5, 8], [3, 8], [4, 7]]);
    expect(span(mate(a).id)).toEqual([0, 5]);
    S().rollingTrimClip(b, 'start', -50);
    expect(span(b)[1]).toBe(8);
    // El límite es el inicio del material de b.
    expect(source(b)[0]).toBe(0);
    expect(clip(a).durationSec).toBe(1);
  });

  it('no hace nada si no hay un clip pegado', () => {
    const a = put(0);
    put(5);
    const before = S().project;
    S().rollingTrimClip(a, 'end', 1);
    expect(S().project).toBe(before);
  });
});

describe('Slip (Y)', () => {
  it('cambia el material sin mover el clip, con límites', () => {
    const a = put(2);
    expectUndoRestores(() => S().slipClipBy(a, 1));
    expect([span(a), source(a), source(mate(a).id)]).toEqual([[2, 6], [2, 6], [2, 6]]);
    S().slipClipBy(a, 50);
    expect(source(a)).toEqual([0, 4]);
    S().slipClipBy(a, -50);
    expect(source(a)).toEqual([6, 10]);
  });
});

describe('atajos de edición de Premiere', () => {
  it('insertar (,) parte el clip bajo el cabezal y empuja lo que sigue', () => {
    const a = put(0);
    const b = put(4);
    expectUndoRestores(() =>
      S().insertClipRange('vid', { startSec: 1, sourceInSec: 0, sourceOutSec: 2, insert: true })
    );
    expect(onTrack('v1').map((c) => [c.startSec, c.durationSec])).toEqual([[0, 1], [1, 2], [3, 3], [6, 4]]);
    expect(onTrack('a1').map((c) => [c.startSec, c.durationSec])).toEqual([[0, 1], [1, 2], [3, 3], [6, 4]]);
    expect(span(a)).toEqual([0, 1]);
    expect(span(b)).toEqual([6, 10]);
  });

  it('Q y W recortan con rizo hasta el cabezal', () => {
    const a = put(0);
    const b = put(4);
    S().setPlayheadSec(1);
    expectUndoRestores(() => S().rippleTrimToPlayhead('start'));
    expect([span(a), source(a), span(b), S().playheadSec]).toEqual([[0, 3], [4, 7], [3, 7], 0]);
    S().setPlayheadSec(2);
    S().rippleTrimToPlayhead('end');
    expect([span(a), span(mate(a).id), span(b), S().playheadSec]).toEqual([[0, 2], [0, 2], [2, 6], 2]);
  });

  it('las flechas arriba y abajo recorren los cortes', () => {
    put(2);
    put(8);
    const visited = [];
    for (let i = 0; i < 5; i++) {
      S().goToEdit(1);
      visited.push(S().playheadSec);
    }
    expect(visited).toEqual([2, 6, 8, 12, 12]);
    S().goToEdit(-1);
    expect(S().playheadSec).toBe(8);
  });
});

describe('transformar desde el monitor', () => {
  it('cambia el valor fijo, o escribe un keyframe si la propiedad está animada', () => {
    const a = put(2);
    S().setPlayheadSec(3);
    S().setTransformAtPlayhead(a, { scale: 1.5, x: 40 });
    expect(clip(a).transform).toMatchObject({ scale: 1.5, x: 40 });

    S().setClipKeyframe(a, 'scale', 0, 1, 'hold');
    expectUndoRestores(() => S().setTransformAtPlayhead(a, { scale: 2, x: 50 }));
    expect(clip(a).transform).toMatchObject({ scale: 1.5, x: 50 });
    expect(clip(a).keyframes.scale?.map((k) => [k.timeSec, k.value, k.easing])).toEqual([[0, 1, 'hold'], [1, 2, 'hold']]);
    S().setTransformAtPlayhead(a, { scale: 3 });
    expect(clip(a).keyframes.scale).toHaveLength(2);
  });

  it('no toca los clips de una pista bloqueada', () => {
    const a = put(0);
    S().toggleTrackFlag('v1', 'locked');
    S().setTransformAtPlayhead(a, { scale: 2 });
    expect(clip(a).transform.scale).toBe(1);
  });
});

describe('reversa', () => {
  it('recortar la entrada de un clip en reversa descarta el final del material', () => {
    const a = put(0);
    S().toggleClipReverse(a);
    S().trimClipStart(a, 1);
    expect(source(a)).toEqual([3, 6]);
    S().splitClipAtTime(2, a);
    expect(onTrack('v1').map((c) => [c.sourceInSec, c.sourceOutSec])).toEqual([[5, 6], [3, 5]]);
  });
});

it('secuencias largas al azar nunca enciman clips ni rompen vínculos o límites', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 150; round++) {
    S().newProject('Azar');
    S().importAsset(video);
    S().importAsset(photo);
    for (let step = 0; step < 40; step++) {
      const clips = S().project.clips;
      const at = Math.round(rnd() * 20000) / 1000;
      const delta = Math.round((rnd() * 8 - 4) * 1000) / 1000;
      const edge = rnd() < 0.5 ? 'start' : 'end';
      const any = clips[Math.floor(rnd() * clips.length)];
      const op = any ? Math.floor(rnd() * 18) : 0;
      if (op <= 1) S().insertClipRange(rnd() < 0.8 ? 'vid' : 'img', { startSec: at, trackId: rnd() < 0.5 ? 'v1' : 'v2', sourceInSec: 2, sourceOutSec: 5, insert: op === 1 });
      else if (op === 2) S().moveClip(any.id, at, ['v1', 'v2', 'a1', 'a2'][Math.floor(rnd() * 4)]);
      else if (op === 3) S().moveSelection(clips.filter(() => rnd() < 0.4).map((c) => c.id), delta, rnd() < 0.5 ? 1 : -1, any.kind);
      else if (op === 4) S().trimClipStart(any.id, any.startSec + delta);
      else if (op === 5) S().trimClipEnd(any.id, any.startSec + any.durationSec + delta);
      else if (op === 6) S().rippleTrimClip(any.id, edge, delta);
      else if (op === 7) S().rollingTrimClip(any.id, edge, delta);
      else if (op === 8) S().slipClipBy(any.id, delta);
      else if (op === 9) S().splitClipAtTime(at);
      else if (op === 10) S().rippleDeleteClip(any.id);
      else if (op === 11) S().updateClipSpeed(any.id, 0.5 + rnd() * 2);
      else if (op === 12) S().toggleClipReverse(any.id);
      else if (op === 13) S().duplicateClip(any.id);
      else if (op === 15) S().slideClipBy(any.id, delta);
      else if (op === 16) {
        S().setSequenceRange({ inSec: at, outSec: at + 0.5 + rnd() * 4 });
        S().removeSequenceRange(rnd() < 0.5);
      } else if (op === 14) {
        S().setPlayheadSec(at);
        S().rippleTrimToPlayhead(edge);
      }
      else {
        S().setSelectedClipId(any.id);
        S().copySelection();
        S().setPlayheadSec(at);
        S().pasteAtPlayhead();
      }
      const now = S().project.clips;
      const label = `ronda ${round}, paso ${step}, op ${op}`;
      expect(overlaps(now), label).toEqual([]);
      expect(new Set(now.map((c) => c.id)).size, label).toBe(now.length);
      for (const c of now) {
        expect(c.startSec >= 0 && c.durationSec > 0 && c.sourceInSec >= 0, label).toBe(true);
        if (c.kind !== 'image') expect(c.sourceOutSec, label).toBeLessThanOrEqual(10.02);
        expect(Math.abs((c.sourceOutSec - c.sourceInSec) / c.speed - c.durationSec), label).toBeLessThan(0.03);
        if (c.linkedClipId) expect(now.find((o) => o.id === c.linkedClipId)?.linkedClipId, label).toBe(c.id);
      }
    }
  }
});
