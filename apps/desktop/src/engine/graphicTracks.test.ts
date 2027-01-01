import { describe, expect, it } from 'vitest';
import { createEmptyProject, useEditorStore } from '../store/editorStore';
import type { GraphicOverlay } from '../types/project';
import { moveTrack, withGraphicTrack, withNewTrack } from './graphicTracks';

const text = { id: 'o', kind: 'text', title: 'a', startSec: 0, durationSec: 2 } as GraphicOverlay;

describe('pistas de gráficos', () => {
  it('un proyecto anterior gana una pista encima de las de video', () => {
    const base = createEmptyProject();
    const old = { ...base, tracks: base.tracks.filter((t) => t.kind !== 'graphic'), overlays: [text] };
    const next = withGraphicTrack(old);
    expect([next.tracks[0].kind, next.overlays[0].trackId]).toEqual(['graphic', next.tracks[0].id]);
    expect(withGraphicTrack(next)).toBe(next);
  });
  it('una pista de video nueva queda debajo de los gráficos y sube con «Subir pista»', () => {
    const { tracks, track } = withNewTrack(createEmptyProject().tracks, 'video');
    expect(tracks.map((t) => t.id).slice(0, 4)).toEqual(['g1', 'v3', 'v2', 'v1']);
    expect(moveTrack(tracks, track.id, 1)!.map((t) => t.id).slice(0, 2)).toEqual(['v3', 'g1']);
    expect(moveTrack(tracks, 'v1', -1)).toBeNull();
  });
  it('eliminar una pista quita sus gráficos y se puede deshacer', () => {
    const S = () => useEditorStore.getState();
    S().loadProject(createEmptyProject());
    S().addTrack('graphic');
    S().addOverlayFromTemplate('text', 0);
    S().addOverlayFromTemplate('text', 0);
    expect(S().project.overlays.map((o) => o.trackId)).toEqual(['g1', 'g2']);
    S().deleteTrack('g2');
    expect(S().project.overlays).toHaveLength(1);
    S().undo();
    expect(S().project.overlays).toHaveLength(2);
  });
});
