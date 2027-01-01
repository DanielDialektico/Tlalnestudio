import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject, useEditorStore } from '../store/editorStore';
import type { MediaAsset } from '../types/project';
import { binContents, binPath } from './bins';
import { projectForExport } from './sequence';

const S = () => useEditorStore.getState();
const P = () => S().project;
const media = (id: string): MediaAsset => ({ id, name: id, kind: 'video', sourcePath: id, durationSec: 4, hasVideo: true, hasAudio: true });

beforeEach(() => {
  S().loadProject(createEmptyProject());
  S().importAsset(media('a'));
  S().importAsset(media('b'));
});

describe('carpetas en Proyecto', () => {
  it('guarda medios y carpetas dentro de otras, sin dejar que una entre en sí misma', () => {
    const tomas = S().createBin(null, ['a']);
    const dia = S().createBin(tomas);
    S().moveToBin(['b'], dia);
    S().moveToBin([tomas], dia);
    expect(binContents(P(), null)).toMatchObject({ bins: [{ id: tomas }], assets: [] });
    expect(binPath(P(), dia).map((b) => b.id)).toEqual([tomas, dia]);
    S().renameItem(tomas, 'Tomas');
    S().renameItem('a', 'Entrevista');
    expect(binContents(P(), null).bins[0].name).toBe('Tomas');
    expect(binContents(P(), tomas).assets[0].name).toBe('Entrevista');
  });
  it('eliminar una carpeta quita sus medios y los clips que los usan, y se deshace', () => {
    const bin = S().createBin(null, ['a']);
    S().insertClipRange('a', { startSec: 0 });
    S().insertClipRange('b', { startSec: 5 });
    S().removeItems([bin]);
    expect([P().assets.map((x) => x.id), P().clips.every((c) => c.assetId === 'b'), P().bins]).toEqual([['b'], true, []]);
    S().undo();
    expect([P().assets.length, P().clips.length, P().bins?.length]).toEqual([2, 4, 1]);
  });
});

describe('secuencias anidadas', () => {
  const nest = () => {
    S().insertClipRange('a', { startSec: 2 });
    S().setSelection(P().clips.map((c) => c.id));
    S().nestSelection();
    return P().clips.find((c) => c.kind === 'video')!;
  };
  it('anidar deja un clip con su audio en el mismo lugar, y se deshace', () => {
    const clip = nest();
    expect([P().clips.length, clip.startSec, clip.durationSec]).toEqual([2, 2, 4]);
    expect(P().clips.find((c) => c.id === clip.linkedClipId)?.kind).toBe('audio');
    S().undo();
    expect([P().clips[0].assetId, P().sequences?.length ?? 0]).toEqual(['a', 0]);
  });
  it('abre cada secuencia con su contenido y no deja que una se contenga', () => {
    const clip = nest();
    S().openSequence(clip.assetId);
    expect(P().clips.map((c) => [c.assetId, c.startSec])).toEqual([['a', 0], ['a', 0]]);
    const main = P().assets.find((x) => x.sequenceId === 'seq_main')!;
    S().insertClipRange(main.id, { startSec: 10 });
    expect(P().clips).toHaveLength(2);
    S().insertClipRange('b', { startSec: 4 });
    S().openSequence('seq_main');
    expect(P().assets.find((x) => x.id === clip.assetId)?.durationSec).toBe(8);
    expect(projectForExport(P(), null).sequences?.[0].clips).toHaveLength(4);
  });
  it('la secuencia abierta no se elimina; otra sí, con sus clips', () => {
    const clip = nest();
    S().removeItems(['seq_main']);
    expect(P().assets.some((x) => x.sequenceId === 'seq_main')).toBe(true);
    S().removeItems([clip.assetId]);
    expect([P().clips, P().sequences]).toEqual([[], []]);
  });
});
