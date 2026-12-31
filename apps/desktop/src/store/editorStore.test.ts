import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from './editorStore';
import type { MediaAsset } from '../types/project';

const sampleVideo: MediaAsset = {
  id: 'asset_v1',
  name: 'intro.mp4',
  kind: 'video',
  sourcePath: 'C:/videos/intro.mp4',
  durationSec: 10,
  width: 1920,
  height: 1080,
  fps: 30,
  hasVideo: true,
  hasAudio: true,
  codecVideo: 'h264',
  codecAudio: 'aac',
};

describe('Tlalnestudio editorStore', () => {
  beforeEach(() => {
    useEditorStore.getState().newProject('Test');
  });

  it('imports a video with audio and creates linked V1/A1 clips', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);

    const { clips } = useEditorStore.getState().project;
    expect(clips).toHaveLength(2);
    const v = clips.find((c) => c.kind === 'video')!;
    const a = clips.find((c) => c.kind === 'audio')!;
    expect(v.trackId).toBe('v1');
    expect(a.trackId).toBe('a1');
    expect(v.linkedClipId).toBe(a.id);
    expect(a.linkedClipId).toBe(v.id);
  });

  it('moves audio independently after unlink', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);

    let { clips } = useEditorStore.getState().project;
    const v = clips.find((c) => c.kind === 'video')!;
    const a = clips.find((c) => c.kind === 'audio')!;

    // Linked move shifts both
    useEditorStore.getState().moveClip(v.id, 2.0);
    clips = useEditorStore.getState().project.clips;
    expect(clips.find((c) => c.id === v.id)!.startSec).toBe(2.0);
    expect(clips.find((c) => c.id === a.id)!.startSec).toBe(2.0);

    // Unlink and shift only audio
    useEditorStore.getState().unlinkClip(a.id);
    useEditorStore.getState().moveClip(a.id, 4.5, 'a2');
    clips = useEditorStore.getState().project.clips;
    expect(clips.find((c) => c.id === v.id)!.startSec).toBe(2.0);
    expect(clips.find((c) => c.id === a.id)!.startSec).toBe(4.5);
    expect(clips.find((c) => c.id === a.id)!.trackId).toBe('a2');
  });

  it('splits linked clips with blade and preserves pairing', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);

    useEditorStore.getState().splitClipAtTime(4.0);
    const { clips } = useEditorStore.getState().project;
    expect(clips).toHaveLength(4);
    const videos = clips.filter((c) => c.kind === 'video').sort((x, y) => x.startSec - y.startSec);
    expect(videos[0].durationSec).toBe(4.0);
    expect(videos[1].startSec).toBe(4.0);
    expect(videos[1].durationSec).toBe(6.0);
    expect(videos[1].sourceInSec).toBe(4.0);
    expect(videos[1].linkedClipId).not.toBeNull();
  });

  it('trims clip start/end, ripple deletes, and supports undo/redo', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);
    useEditorStore.getState().splitClipAtTime(3.0);

    let videos = useEditorStore
      .getState()
      .project.clips.filter((c) => c.kind === 'video')
      .sort((x, y) => x.startSec - y.startSec);

    // Ripple delete first segment (0..3s)
    useEditorStore.getState().rippleDeleteClip(videos[0].id);
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(1);
    expect(videos[0].startSec).toBe(0);

    // Undo restores both segments
    useEditorStore.getState().undo();
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(2);

    // Redo reapplies ripple delete
    useEditorStore.getState().redo();
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(1);

    // Trim end
    useEditorStore.getState().trimClipEnd(videos[0].id, 5.0);
    expect(useEditorStore.getState().project.clips.find((c) => c.id === videos[0].id)!.durationSec).toBe(5.0);
  });

  it('serializes and reloads a .tlalne project cleanly', () => {
    const store = useEditorStore.getState();
    store.importAsset({ ...sampleVideo, localObjectUrl: 'blob:ephemeral' });
    store.addClipToTrack(sampleVideo.id);

    const json = useEditorStore.getState().serializeProject();
    expect(json).not.toContain('blob:ephemeral');

    const parsed = JSON.parse(json);
    useEditorStore.getState().newProject('Empty');
    expect(useEditorStore.getState().project.clips).toHaveLength(0);

    useEditorStore.getState().loadProject(parsed);
    expect(useEditorStore.getState().project.clips).toHaveLength(2);
    expect(useEditorStore.getState().project.assets).toHaveLength(1);
  });
});
