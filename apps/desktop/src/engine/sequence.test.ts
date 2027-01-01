import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../store/editorStore';
import type { MediaAsset } from '../types/project';
import { evaluateClipStateAtTime } from './keyframes';
import { projectForExport, sequenceRange } from './sequence';

const S = () => useEditorStore.getState();
const asset: MediaAsset = { id: 'vid', name: 't.mp4', kind: 'video', sourcePath: 't.mp4', durationSec: 20, hasVideo: true, hasAudio: true };
const spans = (trackId = 'v1') =>
  S().project.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startSec - b.startSec).map((c) => [c.startSec, c.startSec + c.durationSec]);
const put = (startSec: number, sourceInSec = 2, length = 4, trackId = 'v1') => {
  S().insertClipRange('vid', { startSec, trackId, sourceInSec, sourceOutSec: sourceInSec + length });
  return S().selectedClipId!;
};
const clip = (id: string) => S().project.clips.find((c) => c.id === id)!;
const scaleAt = (id: string, sec: number) => evaluateClipStateAtTime(clip(id), sec - clip(id).startSec).scale;

beforeEach(() => {
  S().newProject('Prueba');
  S().importAsset(asset);
});

describe('entrada y salida de la secuencia', () => {
  it('marcar más allá del otro extremo lo borra', () => {
    S().setSequenceRange({ inSec: 2 });
    S().setSequenceRange({ outSec: 5 });
    expect(sequenceRange(S().project, 9)).toEqual({ inSec: 2, outSec: 5 });
    S().setSequenceRange({ inSec: 7 });
    expect(sequenceRange(S().project, 9)).toEqual({ inSec: 7, outSec: 9 });
    expect(sequenceRange({ ...S().project, inSec: null, outSec: null }, 9)).toBeNull();
  });

  it('levantar deja el hueco y extraer lo cierra, con subtítulos y gráficos', () => {
    put(0);
    put(4);
    S().setSubtitleCues([
      { id: 'a', trackId: 's1', startSec: 1, endSec: 3, text: 'uno' },
      { id: 'b', trackId: 's1', startSec: 6, endSec: 7, text: 'dos' },
    ]);
    S().setSequenceRange({ inSec: 2, outSec: 5 });
    S().removeSequenceRange(false);
    expect([spans(), spans('a1')]).toEqual([[[0, 2], [5, 8]], [[0, 2], [5, 8]]]);
    S().undo();
    S().setSequenceRange({ inSec: 2, outSec: 5 });
    S().removeSequenceRange(true);
    expect([spans(), spans('a1')]).toEqual([[[0, 2], [2, 5]], [[0, 2], [2, 5]]]);
    expect(S().project.subtitleCues.map((c) => [c.startSec, c.endSec])).toEqual([[1, 2], [3, 4]]);
    S().undo();
    expect(spans()).toEqual([[0, 4], [4, 8]]);
  });

  it('exporta solo el rango y sin clips deshabilitados, sin tocar el proyecto', () => {
    const a = put(0);
    put(4);
    const hidden = put(0, 2, 4, 'v2');
    S().toggleClipsEnabled([hidden]);
    const before = S().project;
    const out = projectForExport(before, { inSec: 1, outSec: 6 });
    const video = out.clips.filter((c) => c.kind === 'video');
    expect(video.map((c) => [c.trackId, c.startSec, c.durationSec, c.sourceInSec])).toEqual([['v1', 0, 3, 3], ['v1', 3, 2, 2]]);
    expect(video[0].id).toBe(a);
    expect(S().project).toBe(before);
  });
});

describe('keyframes al cortar y recortar', () => {
  it('la animación sigue sobre la misma imagen', () => {
    const a = put(0);
    S().setClipKeyframe(a, 'scale', 0, 1, 'linear');
    S().setClipKeyframe(a, 'scale', 4, 2, 'linear');
    const at3 = scaleAt(a, 3);
    S().splitClipAtTime(2, a);
    const right = S().project.clips.find((c) => c.trackId === 'v1' && c.startSec === 2)!;
    expect(scaleAt(right.id, 3)).toBeCloseTo(at3);
    S().trimClipStart(right.id, 2.5);
    expect(scaleAt(right.id, 3)).toBeCloseTo(at3);
  });

  it('al dividir, las transiciones quedan solo en los extremos originales', () => {
    const a = put(0);
    S().updateClipTransition(a, 'in', { type: 'cross-dissolve' });
    S().updateClipTransition(a, 'out', { type: 'dip-to-black' });
    S().splitClipAtTime(2, a);
    const clips = S().project.clips.filter((c) => c.trackId === 'v1').sort((x, y) => x.startSec - y.startSec);
    expect(clips.map((c) => [c.transitionIn.type, c.transitionOut.type])).toEqual([['cross-dissolve', 'none'], ['none', 'dip-to-black']]);
  });
});

describe('marcadores, atributos y herramientas', () => {
  it('recorre los marcadores en orden y no los repite', () => {
    for (const t of [5, 1, 3, 3]) {
      S().setPlayheadSec(t);
      S().addMarker();
    }
    expect(S().project.markers?.map((m) => m.timeSec)).toEqual([1, 3, 5]);
    S().goToMarker(1);
    expect(S().playheadSec).toBe(5);
    S().goToMarker(-1);
    S().goToMarker(-1);
    expect(S().playheadSec).toBe(1);
  });

  it('Slide mueve el clip y ajusta a sus vecinos sin huecos', () => {
    put(0);
    const b = put(4);
    put(8);
    S().slideClipBy(b, 1.5);
    expect([spans(), spans('a1')]).toEqual([[[0, 5.5], [5.5, 9.5], [9.5, 12]], [[0, 5.5], [5.5, 9.5], [9.5, 12]]]);
    S().slideClipBy(b, 99);
    expect(spans()[2][1] - spans()[2][0]).toBeCloseTo(0.1);
  });

  it('pega los atributos sin cambiar tiempo ni material', () => {
    const a = put(0);
    const b = put(4, 9);
    S().setTransformAtPlayhead(a, { scale: 2 });
    S().setSelectedClipId(a);
    S().copySelection();
    S().setSelectedClipId(b);
    S().pasteAttributes();
    expect(clip(b)).toMatchObject({ startSec: 4, sourceInSec: 9, transform: { scale: 2 } });
    S().removeAttributes([b]);
    expect(clip(b).transform.scale).toBe(1);
  });

  it('Ctrl+L desvincula y vuelve a vincular', () => {
    const a = put(0);
    const mate = clip(a).linkedClipId!;
    S().toggleLink([a, mate]);
    expect(clip(a).linkedClipId).toBeNull();
    S().toggleLink([a, mate]);
    expect([clip(a).linkedClipId, clip(mate).linkedClipId]).toEqual([mate, a]);
  });

  it('eliminar una pista suelta los vínculos y siempre deja una', () => {
    const a = put(0);
    S().deleteTrack('a1');
    expect(clip(a).linkedClipId).toBeNull();
    S().deleteTrack('a2');
    expect(S().project.tracks.filter((t) => t.kind === 'audio')).toHaveLength(1);
  });
});
