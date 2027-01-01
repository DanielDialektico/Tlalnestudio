import { beforeEach, expect, it } from 'vitest';
import type { MediaAsset } from '../types/project';
import { useEditorStore } from './editorStore';
import { historyLabel } from './historyLabels';

const S = () => useEditorStore.getState();
const asset: MediaAsset = { id: 'vid', name: 't.mp4', kind: 'video', sourcePath: 't.mp4', durationSec: 10, hasVideo: true, hasAudio: false };
const labels = () => [...S().past, ...S().future].map(historyLabel);

beforeEach(() => {
  S().newProject('Prueba');
  S().importAsset(asset);
});

it('nombra cada paso y permite ir y volver a cualquiera sin perder los nombres', () => {
  const start = S().past.length;
  S().insertClipRange('vid', { startSec: 0 });
  S().splitClipAtTime(4);
  S().applyCatalogEffect('invert');
  S().addAdjustmentLayer();
  S().updateClipAudio(S().project.clips[0].id, { pan: 0.5 });
  const names = labels().slice(start);
  expect(names).toEqual(['Agregar clip', 'Cortar clip', 'Efectos: t.mp4', 'Capa de ajuste', 'Audio: t.mp4']);
  const last = JSON.stringify(S().project);
  S().goToHistory(start + 1);
  expect(S().project.clips).toHaveLength(1);
  expect(labels().slice(start)).toEqual(names);
  S().goToHistory(start + 5);
  expect(JSON.stringify(S().project)).toBe(last);
  expect(labels().slice(start)).toEqual(names);
});

it('la capa de ajuste va en una pista libre encima de lo seleccionado', () => {
  S().insertClipRange('vid', { startSec: 0 });
  S().insertClipRange('vid', { startSec: 0, trackId: 'v2' });
  S().addAdjustmentLayer();
  const layer = S().project.clips.find((c) => c.adjustment)!;
  expect(layer).toMatchObject({ trackId: 'v3', startSec: 0, durationSec: 10 });
});
