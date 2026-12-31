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

    useEditorStore.getState().moveClip(v.id, 2.0);
    clips = useEditorStore.getState().project.clips;
    expect(clips.find((c) => c.id === v.id)!.startSec).toBe(2.0);
    expect(clips.find((c) => c.id === a.id)!.startSec).toBe(2.0);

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

    useEditorStore.getState().rippleDeleteClip(videos[0].id);
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(1);
    expect(videos[0].startSec).toBe(0);

    useEditorStore.getState().undo();
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(2);

    useEditorStore.getState().redo();
    videos = useEditorStore.getState().project.clips.filter((c) => c.kind === 'video');
    expect(videos).toHaveLength(1);

    useEditorStore.getState().trimClipEnd(videos[0].id, 5.0);
    expect(useEditorStore.getState().project.clips.find((c) => c.id === videos[0].id)!.durationSec).toBe(5.0);
  });

  it('imports SRT text and updates subtitle cues and style', () => {
    const srt = `1\n00:00:00,500 --> 00:00:02,000\nHola Dialéktico\n\n2\n00:00:02,500 --> 00:00:04,200\nSubtítulos automáticos`;
    useEditorStore.getState().importSrtText(srt);
    useEditorStore.getState().updateSubtitleStyle({ preset: 'dialektico-karaoke', highlightColor: '#E8B04B' });

    const st = useEditorStore.getState().project;
    expect(st.subtitleCues).toHaveLength(2);
    expect(st.subtitleCues[0].text).toBe('Hola Dialéktico');
    expect(st.subtitleCues[1].startSec).toBe(2.5);
    expect(st.subtitleStyle.preset).toBe('dialektico-karaoke');
    expect(st.subtitleStyle.highlightColor).toBe('#E8B04B');
  });

  it('cuts silences from a clip with undo support and updates matting state', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);
    const v = useEditorStore.getState().project.clips.find((c) => c.kind === 'video')!;

    useEditorStore.getState().cutSilencesFromClip(v.id, [
      { startSec: 2.0, endSec: 4.0 },
      { startSec: 7.0, endSec: 8.5 },
    ]);

    const videos = useEditorStore
      .getState()
      .project.clips.filter((c) => c.kind === 'video')
      .sort((a, b) => a.startSec - b.startSec);
    expect(videos).toHaveLength(3);
    expect(videos[0].durationSec).toBe(2.0);
    expect(videos[1].startSec).toBe(2.0);
    expect(videos[1].sourceInSec).toBe(4.0);
    expect(videos[2].sourceInSec).toBe(8.5);

    // Update matting state
    useEditorStore.getState().updateClipMatting(videos[0].id, {
      enabled: true,
      mode: 'fast_rvm',
      matteId: 'm123',
      alphaUrl: '/api/matting/matte/m123/alpha',
    });
    expect(useEditorStore.getState().project.clips.find((c) => c.id === videos[0].id)!.matting.enabled).toBe(true);

    // Undo restores matting off, second undo restores un-cut clip
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.clips.filter((c) => c.kind === 'video')).toHaveLength(1);
  });

  it('supports keyframes, animation presets, transitions, FX, reverse, freeze frame and audio master', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.addClipToTrack(sampleVideo.id);
    const v = useEditorStore.getState().project.clips.find((c) => c.kind === 'video')!;

    useEditorStore.getState().applyClipAnimationPreset(v.id, 'pop-in');
    useEditorStore.getState().updateClipTransition(v.id, 'in', { type: 'cross-dissolve', durationSec: 0.6 });
    useEditorStore.getState().updateClipEffects(v.id, {
      blurPx: 2,
      pixelArt: { enabled: true, targetWidth: 360, colorLevels: 12 },
    });
    useEditorStore.getState().updateClipColor(v.id, { lutId: 'dialektico_noche', temperature: 0.2 });
    useEditorStore.getState().toggleClipReverse(v.id);
    useEditorStore.getState().setPlayheadSec(3.0);
    useEditorStore.getState().createFreezeFrameAtPlayhead(v.id);
    useEditorStore.getState().updateAudioMaster({ volumeDb: 1.5, normalizeLufs: true, targetLufs: -14 });

    const st = useEditorStore.getState().project;
    const updatedV = st.clips.find((c) => c.id === v.id)!;
    expect(updatedV.keyframes.scale?.length).toBe(3);
    expect(updatedV.transitionIn.type).toBe('cross-dissolve');
    expect(updatedV.effects.pixelArt.enabled).toBe(true);
    expect(updatedV.color.lutId).toBe('dialektico_noche');
    expect(updatedV.reversed).toBe(true);
    expect(st.clips.some((c) => c.freezeFrameSec === 3.0)).toBe(true);
    expect(st.audioMaster.normalizeLufs).toBe(true);
  });

  it('adds, updates, deletes Códice Pixel overlays without overlap and with undo/redo', () => {
    useEditorStore.getState().addOverlayFromTemplate('lower-third', 1.5);
    useEditorStore.getState().addOverlayFromTemplate('rpg-dialog', 1.5);
    let overlays = useEditorStore.getState().project.overlays;
    expect(overlays).toHaveLength(2);
    // El segundo overlay se desplaza automáticamente tras el primero para evitar solapamiento
    expect(overlays[1].startSec).toBeGreaterThanOrEqual(overlays[0].startSec + overlays[0].durationSec);
    expect(overlays[1].character).toBe('mmerf');

    useEditorStore.getState().updateOverlay(overlays[1].id, { title: 'Kagnadi', accentColor: '#E8B04B' });
    overlays = useEditorStore.getState().project.overlays;
    expect(overlays[1].title).toBe('Kagnadi');

    useEditorStore.getState().deleteOverlay(overlays[1].id);
    expect(useEditorStore.getState().project.overlays).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.overlays).toHaveLength(2);
  });

  it('supports Source Monitor In/Out insertion and clip duplication', () => {
    const store = useEditorStore.getState();
    store.importAsset(sampleVideo);
    store.openInSourceMonitor(sampleVideo.id);
    useEditorStore.getState().setSourceRange(2.0, 5.5);
    expect(useEditorStore.getState().sourceInSec).toBe(2.0);
    expect(useEditorStore.getState().sourceOutSec).toBe(5.5);

    useEditorStore.getState().insertClipRange(sampleVideo.id, {
      trackId: 'v2',
      startSec: 1.0,
      sourceInSec: 2.0,
      sourceOutSec: 5.5,
      mode: 'video',
    });
    const clips = useEditorStore.getState().project.clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].trackId).toBe('v2');
    expect(clips[0].durationSec).toBe(3.5);

    useEditorStore.getState().duplicateClip(clips[0].id);
    expect(useEditorStore.getState().project.clips).toHaveLength(2);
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
