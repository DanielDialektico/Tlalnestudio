import { beforeEach, describe, expect, it } from 'vitest';
import { hasUnsavedChanges, useEditorStore } from './editorStore';
import type { MediaAsset } from '../types/project';

const image: MediaAsset = {
  id: 'img',
  name: 'foto.png',
  kind: 'image',
  sourcePath: 'C:/foto.png',
  durationSec: 5,
  hasVideo: true,
  hasAudio: false,
} as MediaAsset;

const s = () => useEditorStore.getState();

describe('historial por gestos y cambios sin guardar', () => {
  beforeEach(() => {
    s().newProject('Test');
    s().importAsset(image);
    s().addClipToTrack(image.id);
  });

  it('un gesto con muchos movimientos es un solo paso', () => {
    const id = s().project.clips[0].id;
    const steps = s().past.length;
    s().beginGesture();
    for (let i = 1; i <= 80; i++) s().moveClip(id, i / 10);
    s().endGesture();
    expect(s().past.length).toBe(steps + 1);
    s().undo();
    expect(s().project.clips[0].startSec).toBe(0);
    s().redo();
    expect(s().project.clips[0].startSec).toBe(8);
  });

  it('un gesto sin cambios no crea pasos y el siguiente cambio sí', () => {
    const steps = s().past.length;
    s().beginGesture();
    s().endGesture();
    expect(s().past.length).toBe(steps);
    s().moveClip(s().project.clips[0].id, 2);
    s().moveClip(s().project.clips[0].id, 3);
    expect(s().past.length).toBe(steps + 2);
  });

  it('deshacer quita la selección de un clip que ya no existe', () => {
    expect(s().selectedClipId).not.toBeNull();
    s().undo();
    expect(s().selectedClipId).toBeNull();
  });

  it('sigue los cambios pendientes de guardar', () => {
    expect(hasUnsavedChanges(s())).toBe(true);
    const written = s().project;
    s().markSaved(written, 'C:/a.tlalne');
    expect(hasUnsavedChanges(s())).toBe(false);
    s().updateAssetWaveform(image.id, [0.5]);
    expect(hasUnsavedChanges(s())).toBe(false);
    s().setProjectName('Otro');
    s().markSaved(written);
    expect(hasUnsavedChanges(s())).toBe(true);
    expect(s().projectPath).toBe('C:/a.tlalne');
    s().loadProject(s().project, { dirty: true });
    expect(hasUnsavedChanges(s())).toBe(true);
    expect(s().projectPath).toBeNull();
  });
});
