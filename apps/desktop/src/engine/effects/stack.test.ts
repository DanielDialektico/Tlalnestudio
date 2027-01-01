import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../../store/editorStore';
import type { MediaAsset } from '../../types/project';
import { clipOps } from '../effectOps';
import { addEffect, duplicateEffect, effectValues, moveEffect, removeEffect, setEffectParams, toggleEffect, toggleParamAnimation, trackAt } from './stack';

const S = () => useEditorStore.getState();
const asset: MediaAsset = { id: 'vid', name: 't.mp4', kind: 'video', sourcePath: 't.mp4', durationSec: 10, hasVideo: true, hasAudio: false };
const clip = () => S().project.clips[0];
const types = () => clipOps(clip()).map((op) => op.type);

beforeEach(() => {
  S().newProject('Prueba');
  S().importAsset(asset);
  S().insertClipRange('vid', { startSec: 0 });
});

describe('pila de efectos', () => {
  it('al agregar el primero conserva los ajustes que ya se veían', () => {
    S().updateClipColor(clip().id, { contrast: 1.4 });
    S().updateClipEffects(clip().id, { vignette: 0.6 });
    const before = clipOps(clip());
    S().applyCatalogEffect('invert');
    expect(clipOps(clip()).slice(0, 2)).toEqual(before);
    expect(types()).toEqual(['grade', 'vignette', 'invert']);
  });

  it('la pestaña Color y la pila muestran lo mismo en los dos sentidos', () => {
    S().applyCatalogEffect('invert');
    S().updateClipColor(clip().id, { exposure: 0.3 });
    expect(types()).toEqual(['invert', 'grade']);
    const grade = clip().effectStack![1].id;
    S().editEffects(clip().id, (c, at, makeId) => setEffectParams(c, grade, { saturation: 0.5 }, at, makeId));
    expect(clip().color).toMatchObject({ exposure: 0.3, saturation: 0.5 });
    // Pasar por el valor neutro no borra el efecto ni su lugar.
    S().updateClipColor(clip().id, { exposure: 0, saturation: 1 });
    expect(types()).toEqual(['invert', 'grade']);
    S().updateClipEffects(clip().id, { pixelArt: { ...clip().effects.pixelArt, enabled: true } });
    S().updateClipEffects(clip().id, { pixelArt: { ...clip().effects.pixelArt, enabled: false } });
    expect(types()).toEqual(['invert', 'grade']);
    S().editEffects(clip().id, (c) => removeEffect(c, grade));
    expect(clip().color.exposure).toBe(0);
  });

  it('repite, reordena y apaga', () => {
    S().applyCatalogEffect('noise');
    S().applyCatalogEffect('invert');
    const [noise, invert] = clip().effectStack!.map((e) => e.id);
    S().editEffects(clip().id, (c, _at, makeId) => duplicateEffect(c, noise, makeId));
    S().editEffects(clip().id, (c) => moveEffect(c, invert, 0));
    expect(types()).toEqual(['invert', 'noise', 'noise']);
    S().editEffects(clip().id, (c) => toggleEffect(c, noise));
    expect(types()).toEqual(['invert', 'noise']);
    S().undo();
    expect(types()).toEqual(['invert', 'noise', 'noise']);
  });

  it('anima un parámetro, y los keyframes siguen a la imagen al dividir', () => {
    S().editEffects(clip().id, (c, _at, makeId) => addEffect(c, 'gaussianBlur', { radius: 0 }, makeId));
    const id = clip().effectStack![0].id;
    S().editEffects(clip().id, (c, at, makeId) => toggleParamAnimation(c, id, 'radius', at, makeId));
    S().setPlayheadSec(10);
    S().editEffects(clip().id, (c, at, makeId) => setEffectParams(c, id, { radius: 20 }, at, makeId));
    expect(trackAt(clip(), `${id}/radius`)).toHaveLength(2);
    expect(effectValues(clip().effectStack![0], 5).radius).toBeCloseTo(10);
    S().splitClipAtTime(4, clip().id);
    const right = S().project.clips.find((c) => c.startSec === 4)!;
    expect(clipOps(right, 1)[0]).toMatchObject({ radius: expect.closeTo(10) });
    const key = trackAt(right, `${id}/radius`)[1];
    S().updateKeyframe(right.id, `${id}/radius`, key.id, { value: 30 });
    S().removeClipKeyframe(right.id, `${id}/radius`, trackAt(right, `${id}/radius`)[0].id);
    expect(clipOps(S().project.clips.find((c) => c.id === right.id)!, 1)[0]).toMatchObject({ radius: 30 });
  });
});

describe('escala por eje y recorte animado', () => {
  it('separar la escala conserva lo que se ve, y volver a unirla quita el alto', () => {
    const id = clip().id;
    S().setTransformAtPlayhead(id, { scale: 1.5 });
    S().setUniformScale(id, false);
    S().setTransformAtPlayhead(id, { scale: 2 });
    expect(clip().transform).toMatchObject({ scale: 2, scaleY: 1.5 });
    S().setUniformScale(id, true);
    expect(clip().transform.scaleY).toBeNull();
  });

  it('el recorte acepta keyframes', () => {
    const id = clip().id;
    S().setTransformAtPlayhead(id, { cropLeft: 10 });
    expect(clip().effects.crop.left).toBe(10);
    S().toggleAnimation(id, 'cropLeft');
    S().setPlayheadSec(2);
    S().setTransformAtPlayhead(id, { cropLeft: 40 });
    expect(clip().keyframes.cropLeft?.map((k) => k.value)).toEqual([10, 40]);
    expect(clip().effects.crop.left).toBe(10);
  });
});
