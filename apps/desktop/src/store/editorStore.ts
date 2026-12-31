import { create } from 'zustand';
import { buildAnimationPreset } from '../engine/keyframes';
import {
  DEFAULT_AUDIO,
  DEFAULT_AUDIO_MASTER,
  DEFAULT_COLOR,
  DEFAULT_EFFECTS,
  DEFAULT_MATTING,
  DEFAULT_SUBTITLE_STYLE,
  DEFAULT_TRANSFORM,
  DEFAULT_TRANSITION,
  GRAPHIC_TEMPLATES,
  type AnimationPresetId,
  type AudioMasterSettings,
  type ClipAudio,
  type ClipColor,
  type ClipEffects,
  type ClipMatting,
  type ClipTransform,
  type ClipTransition,
  type EasingType,
  type EditorTool,
  type GraphicOverlay,
  type GraphicOverlayKind,
  type Keyframe,
  type KeyframeableProp,
  type MediaAsset,
  type ProjectSettings,
  type SafeGuideMode,
  type SubtitleCue,
  type SubtitleStyle,
  type TimelineClip,
  type TlalneProject,
  type Track,
  type TrackKind,
} from '../types/project';

const MAX_HISTORY = 50;
const MIN_CLIP_SEC = 0.1;

let idCounter = 1;
function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

function parseSrtTime(ts: string): number {
  const parts = ts.trim().replace(',', '.').split(':');
  if (parts.length !== 3) return 0;
  const [hh, mm, ss] = parts.map(Number);
  if (![hh, mm, ss].every(Number.isFinite)) return 0;
  return Math.round((hh * 3600 + mm * 60 + ss) * 1000) / 1000;
}

export function parseSrtClient(content: string, trackId = 's1'): SubtitleCue[] {
  const blocks = content.trim().split(/\r?\n\s*\r?\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const rows = block.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    if (rows.length < 2) continue;
    const tIdx = rows.findIndex((r) => r.includes('-->'));
    if (tIdx < 0) continue;
    const [startStr, endStr] = rows[tIdx].split('-->').map((s) => s.trim());
    const text = rows.slice(tIdx + 1).join(' ').trim();
    if (!text) continue;
    cues.push({
      id: makeId('sub_srt'),
      trackId,
      startSec: parseSrtTime(startStr),
      endSec: parseSrtTime(endStr),
      text,
      words: [],
    });
  }
  return cues;
}

function cloneEffects(fx?: ClipEffects): ClipEffects {
  const src = fx ?? DEFAULT_EFFECTS;
  return {
    ...DEFAULT_EFFECTS,
    ...src,
    chromaKey: { ...DEFAULT_EFFECTS.chromaKey, ...(src.chromaKey ?? {}) },
    pixelArt: { ...DEFAULT_EFFECTS.pixelArt, ...(src.pixelArt ?? {}) },
    crop: { ...DEFAULT_EFFECTS.crop, ...(src.crop ?? {}) },
  };
}

function cloneKeyframes(kfs?: Partial<Record<KeyframeableProp, Keyframe[]>>): Partial<Record<KeyframeableProp, Keyframe[]>> {
  const out: Partial<Record<KeyframeableProp, Keyframe[]>> = {};
  if (!kfs) return out;
  for (const [k, list] of Object.entries(kfs) as [KeyframeableProp, Keyframe[] | undefined][]) {
    if (list) out[k] = list.map((item) => ({ ...item, bezier: item.bezier ? [...item.bezier] : undefined }));
  }
  return out;
}

function cloneClip(c: TimelineClip): TimelineClip {
  return {
    ...c,
    reversed: Boolean(c.reversed),
    freezeFrameSec: c.freezeFrameSec ?? null,
    transform: { ...DEFAULT_TRANSFORM, ...c.transform },
    audio: { ...DEFAULT_AUDIO, ...c.audio },
    color: { ...DEFAULT_COLOR, ...c.color },
    effects: cloneEffects(c.effects),
    matting: { ...DEFAULT_MATTING, ...(c.matting ?? {}) },
    transitionIn: { ...DEFAULT_TRANSITION, ...(c.transitionIn ?? {}) },
    transitionOut: { ...DEFAULT_TRANSITION, ...(c.transitionOut ?? {}) },
    keyframes: cloneKeyframes(c.keyframes),
  };
}

export function createInitialTracks(): Track[] {
  return [
    { id: 'v2', name: 'V2', kind: 'video', order: 2, muted: false, solo: false, locked: false, visible: true },
    { id: 'v1', name: 'V1', kind: 'video', order: 1, muted: false, solo: false, locked: false, visible: true },
    { id: 's1', name: 'S1', kind: 'subtitle', order: 1, muted: false, solo: false, locked: false, visible: true },
    { id: 'a1', name: 'A1', kind: 'audio', order: 1, muted: false, solo: false, locked: false, visible: true },
    { id: 'a2', name: 'A2', kind: 'audio', order: 2, muted: false, solo: false, locked: false, visible: true },
  ];
}

export function createEmptyProject(name = 'Proyecto sin título'): TlalneProject {
  return {
    schemaVersion: '1.3.0',
    id: makeId('proj'),
    name,
    settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 },
    assets: [],
    tracks: createInitialTracks(),
    clips: [],
    subtitleCues: [],
    subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
    audioMaster: { ...DEFAULT_AUDIO_MASTER },
    overlays: [],
  };
}

function cloneProject(project: TlalneProject): TlalneProject {
  return {
    ...project,
    settings: { ...project.settings },
    subtitleStyle: { ...(project.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE) },
    audioMaster: { ...DEFAULT_AUDIO_MASTER, ...(project.audioMaster ?? {}) },
    assets: project.assets.map((a) => ({ ...a })),
    tracks: project.tracks.map((t) => ({ ...t })),
    clips: project.clips.map(cloneClip),
    subtitleCues: project.subtitleCues.map((s) => ({
      ...s,
      words: s.words ? s.words.map((w) => ({ ...w })) : [],
    })),
    overlays: (project.overlays ?? []).map((o) => ({ ...o })),
  };
}

export function getProjectDuration(clips: TimelineClip[], cues: SubtitleCue[]): number {
  const maxClip = clips.reduce((acc, c) => Math.max(acc, c.startSec + c.durationSec), 0);
  const maxCue = cues.reduce((acc, c) => Math.max(acc, c.endSec), 0);
  return Math.max(maxClip, maxCue, 0);
}

interface EditorState {
  project: TlalneProject;
  past: TlalneProject[];
  future: TlalneProject[];
  selectedClipId: string | null;
  selectedOverlayId: string | null;
  sourceAssetId: string | null;
  sourceInSec: number;
  sourceOutSec: number;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  tool: EditorTool;
  snapEnabled: boolean;
  zoomPxPerSec: number;
  safeGuide: SafeGuideMode;
  statusMessage: string | null;

  setProjectName: (name: string) => void;
  updateSettings: (settings: Partial<ProjectSettings>) => void;
  newProject: (name?: string) => void;
  loadProject: (project: TlalneProject) => void;
  serializeProject: () => string;
  undo: () => void;
  redo: () => void;

  setSelectedClipId: (clipId: string | null) => void;
  setSelectedOverlayId: (overlayId: string | null) => void;
  openInSourceMonitor: (assetId: string | null) => void;
  setSourceRange: (inSec: number, outSec: number) => void;
  setPlayheadSec: (sec: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setTool: (tool: EditorTool) => void;
  toggleSnap: () => void;
  setZoomPxPerSec: (px: number) => void;
  setSafeGuide: (guide: SafeGuideMode) => void;
  setStatusMessage: (msg: string | null) => void;

  importAsset: (asset: MediaAsset) => void;
  updateAssetWaveform: (assetId: string, peaks: number[]) => void;
  addTrack: (kind: TrackKind) => void;
  toggleTrackFlag: (trackId: string, flag: 'muted' | 'solo' | 'locked' | 'visible') => void;

  addClipToTrack: (assetId: string, preferredTrackId?: string, startSec?: number) => void;
  insertClipRange: (
    assetId: string,
    opts?: {
      trackId?: string;
      startSec?: number;
      sourceInSec?: number;
      sourceOutSec?: number;
      mode?: 'both' | 'video' | 'audio';
    }
  ) => void;
  duplicateClip: (clipId: string) => void;
  shiftClipsFromTime: (fromSec: number, deltaSec: number) => void;
  moveClip: (clipId: string, newStartSec: number, newTrackId?: string) => void;
  trimClipStart: (clipId: string, newStartSec: number) => void;
  trimClipEnd: (clipId: string, newEndSec: number) => void;
  splitClipAtTime: (timeSec: number, targetClipId?: string) => void;
  unlinkClip: (clipId: string) => void;
  deleteClip: (clipId: string) => void;
  rippleDeleteClip: (clipId: string) => void;
  cutSilencesFromClip: (clipId: string, silences: { startSec: number; endSec: number }[]) => void;

  // Clip properties & FX (Phases 2 & 3)
  updateClipTransform: (clipId: string, patch: Partial<ClipTransform>) => void;
  updateClipAudio: (clipId: string, patch: Partial<ClipAudio>) => void;
  updateClipColor: (clipId: string, patch: Partial<ClipColor>) => void;
  updateClipEffects: (clipId: string, patch: Partial<ClipEffects>) => void;
  updateClipMatting: (clipId: string, patch: Partial<ClipMatting>) => void;
  updateClipTransition: (clipId: string, edge: 'in' | 'out', transition: Partial<ClipTransition>) => void;
  updateClipSpeed: (clipId: string, speed: number) => void;
  toggleClipReverse: (clipId: string) => void;
  createFreezeFrameAtPlayhead: (clipId: string) => void;
  updateAudioMaster: (patch: Partial<AudioMasterSettings>) => void;

  // Keyframes (Phase 2)
  setClipKeyframe: (
    clipId: string,
    prop: KeyframeableProp,
    timeSec: number,
    value: number,
    easing?: EasingType,
    bezier?: [number, number, number, number]
  ) => void;
  removeClipKeyframe: (clipId: string, prop: KeyframeableProp, keyframeId: string) => void;
  applyClipAnimationPreset: (clipId: string, preset: AnimationPresetId) => void;

  // Subtitles (Phase 4)
  setSubtitleCues: (cues: SubtitleCue[]) => void;
  importSrtText: (srtText: string) => void;
  updateSubtitleStyle: (patch: Partial<SubtitleStyle>) => void;
  addSubtitleCue: (cue: Omit<SubtitleCue, 'id'>) => void;
  updateSubtitleCue: (cueId: string, patch: Partial<Omit<SubtitleCue, 'id'>>) => void;
  deleteSubtitleCue: (cueId: string) => void;

  // Graphic Overlays / Plantillas Códice Pixel (Phase 6)
  addOverlayFromTemplate: (kind: GraphicOverlayKind, startSec?: number) => void;
  updateOverlay: (overlayId: string, patch: Partial<Omit<GraphicOverlay, 'id'>>) => void;
  deleteOverlay: (overlayId: string) => void;
}

function pushHistory(state: EditorState, nextProject: TlalneProject) {
  const nextPast = [...state.past.slice(-(MAX_HISTORY - 1)), cloneProject(state.project)];
  return {
    project: nextProject,
    past: nextPast,
    future: [],
  };
}

function roundSec(v: number): number {
  return Math.round(Math.max(0, v) * 1000) / 1000;
}

function makeDefaultClipFields() {
  return {
    reversed: false,
    freezeFrameSec: null,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_AUDIO },
    color: { ...DEFAULT_COLOR },
    effects: cloneEffects(DEFAULT_EFFECTS),
    matting: { ...DEFAULT_MATTING },
    transitionIn: { ...DEFAULT_TRANSITION },
    transitionOut: { ...DEFAULT_TRANSITION },
    keyframes: {},
  };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: createEmptyProject(),
  past: [],
  future: [],
  selectedClipId: null,
  selectedOverlayId: null,
  sourceAssetId: null,
  sourceInSec: 0,
  sourceOutSec: 0,
  playheadSec: 0,
  isPlaying: false,
  playbackRate: 1,
  tool: 'select',
  snapEnabled: true,
  zoomPxPerSec: 80,
  safeGuide: 'none',
  statusMessage: null,

  setProjectName: (name) =>
    set((state) => ({ ...pushHistory(state, { ...state.project, name }) })),

  updateSettings: (settings) =>
    set((state) => ({
      ...pushHistory(state, { ...state.project, settings: { ...state.project.settings, ...settings } }),
    })),

  newProject: (name) =>
    set({
      project: createEmptyProject(name),
      past: [],
      future: [],
      selectedClipId: null,
      playheadSec: 0,
      isPlaying: false,
      playbackRate: 1,
      statusMessage: 'Nuevo proyecto creado',
    }),

  loadProject: (project) => {
    const hydrated: TlalneProject = {
      ...project,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(project.subtitleStyle ?? {}) },
      audioMaster: { ...DEFAULT_AUDIO_MASTER, ...(project.audioMaster ?? {}) },
      clips: project.clips.map(cloneClip),
      overlays: (project.overlays ?? []).map((o) => ({ ...o })),
    };
    set({
      project: hydrated,
      past: [],
      future: [],
      selectedClipId: null,
      selectedOverlayId: null,
      playheadSec: 0,
      isPlaying: false,
      statusMessage: `Proyecto cargado: ${project.name}`,
    });
  },

  serializeProject: () => {
    const clean = cloneProject(get().project);
    clean.assets = clean.assets.map(({ localObjectUrl: _u, waveformPeaks: _p, ...rest }) => rest);
    return JSON.stringify(clean, null, 2);
  },

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        project: previous,
        past: state.past.slice(0, -1),
        future: [cloneProject(state.project), ...state.future.slice(0, MAX_HISTORY - 1)],
        statusMessage: 'Deshacer',
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        project: next,
        past: [...state.past.slice(-(MAX_HISTORY - 1)), cloneProject(state.project)],
        future: state.future.slice(1),
        statusMessage: 'Rehacer',
      };
    }),

  setSelectedClipId: (selectedClipId) => set({ selectedClipId, selectedOverlayId: selectedClipId ? null : get().selectedOverlayId }),
  setSelectedOverlayId: (selectedOverlayId) => set({ selectedOverlayId, selectedClipId: selectedOverlayId ? null : get().selectedClipId }),
  openInSourceMonitor: (assetId) =>
    set((state) => {
      if (!assetId) return { sourceAssetId: null, sourceInSec: 0, sourceOutSec: 0 };
      const asset = state.project.assets.find((a) => a.id === assetId);
      if (!asset) return state;
      return {
        sourceAssetId: asset.id,
        sourceInSec: 0,
        sourceOutSec: Math.max(asset.durationSec || 5, MIN_CLIP_SEC),
        statusMessage: `Monitor de Origen: ${asset.name}`,
      };
    }),
  setSourceRange: (inSec, outSec) =>
    set((state) => {
      const asset = state.project.assets.find((a) => a.id === state.sourceAssetId);
      const maxDur = Math.max(asset?.durationSec || 5, MIN_CLIP_SEC);
      const safeIn = roundSec(Math.max(0, Math.min(inSec, maxDur - MIN_CLIP_SEC)));
      const safeOut = roundSec(Math.max(safeIn + MIN_CLIP_SEC, Math.min(outSec, maxDur)));
      return { sourceInSec: safeIn, sourceOutSec: safeOut };
    }),
  setPlayheadSec: (sec) => set({ playheadSec: roundSec(sec) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  setTool: (tool) => set({ tool }),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  setZoomPxPerSec: (px) => set({ zoomPxPerSec: Math.min(320, Math.max(18, px)) }),
  setSafeGuide: (safeGuide) => set({ safeGuide }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  importAsset: (asset) =>
    set((state) => ({
      ...pushHistory(state, { ...state.project, assets: [...state.project.assets, asset] }),
      statusMessage: `Importado: ${asset.name}`,
    })),

  updateAssetWaveform: (assetId, peaks) =>
    set((state) => ({
      project: {
        ...state.project,
        assets: state.project.assets.map((a) => (a.id === assetId ? { ...a, waveformPeaks: peaks } : a)),
      },
    })),

  addTrack: (kind) =>
    set((state) => {
      const same = state.project.tracks.filter((t) => t.kind === kind);
      const nextOrder = same.reduce((m, t) => Math.max(m, t.order), 0) + 1;
      const prefix = kind === 'video' ? 'V' : kind === 'audio' ? 'A' : 'S';
      const newTrack: Track = {
        id: `${prefix.toLowerCase()}${nextOrder}`,
        name: `${prefix}${nextOrder}`,
        kind,
        order: nextOrder,
        muted: false,
        solo: false,
        locked: false,
        visible: true,
      };
      const nextTracks = [...state.project.tracks, newTrack].sort((a, b) => {
        const rank = (k: TrackKind) => (k === 'video' ? 0 : k === 'subtitle' ? 1 : 2);
        if (rank(a.kind) !== rank(b.kind)) return rank(a.kind) - rank(b.kind);
        return a.kind === 'video' ? b.order - a.order : a.order - b.order;
      });
      return {
        ...pushHistory(state, { ...state.project, tracks: nextTracks }),
        statusMessage: `Pista ${newTrack.name} añadida`,
      };
    }),

  toggleTrackFlag: (trackId, flag) =>
    set((state) => ({
      project: {
        ...state.project,
        tracks: state.project.tracks.map((t) => (t.id === trackId ? { ...t, [flag]: !t[flag] } : t)),
      },
    })),

  addClipToTrack: (assetId, preferredTrackId, startSec) => {
    get().insertClipRange(assetId, { trackId: preferredTrackId, startSec, mode: 'both' });
  },

  insertClipRange: (assetId, opts = {}) =>
    set((state) => {
      const asset = state.project.assets.find((a) => a.id === assetId);
      if (!asset) return state;

      const mode = opts.mode ?? 'both';
      const defaultVideoTrack =
        state.project.tracks.find((t) => t.id === opts.trackId && t.kind === 'video') ||
        state.project.tracks.find((t) => t.id === 'v1' && t.kind === 'video') ||
        state.project.tracks.find((t) => t.kind === 'video');
      const defaultAudioTrack =
        state.project.tracks.find((t) => t.id === opts.trackId && t.kind === 'audio') ||
        state.project.tracks.find((t) => t.id === 'a1' && t.kind === 'audio') ||
        state.project.tracks.find((t) => t.kind === 'audio');

      const totalAssetDur = Math.max(asset.durationSec || 5, MIN_CLIP_SEC);
      const srcIn = roundSec(Math.max(0, opts.sourceInSec ?? 0));
      const srcOut = roundSec(Math.max(srcIn + MIN_CLIP_SEC, Math.min(totalAssetDur, opts.sourceOutSec ?? totalAssetDur)));
      const duration = roundSec(Math.max(MIN_CLIP_SEC, srcOut - srcIn));

      const trackEnd = (trackId: string) =>
        state.project.clips
          .filter((c) => c.trackId === trackId)
          .reduce((m, c) => Math.max(m, c.startSec + c.durationSec), 0);

      const newClips: TimelineClip[] = [];
      let selectedId: string | null = null;
      const wantVideo = (mode === 'both' || mode === 'video') && (asset.kind === 'video' || asset.kind === 'image');
      const wantAudio = (mode === 'both' || mode === 'audio') && (asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio));

      if (wantVideo && defaultVideoTrack) {
        const start = roundSec(opts.startSec ?? trackEnd(defaultVideoTrack.id));
        const vClipId = makeId('clip_v');
        const aClipId = wantAudio && defaultAudioTrack ? makeId('clip_a') : null;

        newClips.push({
          id: vClipId,
          assetId: asset.id,
          trackId: defaultVideoTrack.id,
          kind: asset.kind,
          name: asset.name,
          startSec: start,
          durationSec: duration,
          sourceInSec: srcIn,
          sourceOutSec: srcOut,
          linkedClipId: aClipId,
          speed: 1,
          ...makeDefaultClipFields(),
        });
        selectedId = vClipId;

        if (aClipId && defaultAudioTrack) {
          newClips.push({
            id: aClipId,
            assetId: asset.id,
            trackId: defaultAudioTrack.id,
            kind: 'audio',
            name: `${asset.name} (Audio)`,
            startSec: start,
            durationSec: duration,
            sourceInSec: srcIn,
            sourceOutSec: srcOut,
            linkedClipId: vClipId,
            speed: 1,
            ...makeDefaultClipFields(),
          });
        }
      } else if (wantAudio && defaultAudioTrack) {
        const start = roundSec(opts.startSec ?? trackEnd(defaultAudioTrack.id));
        const aClipId = makeId('clip_a');
        newClips.push({
          id: aClipId,
          assetId: asset.id,
          trackId: defaultAudioTrack.id,
          kind: 'audio',
          name: asset.kind === 'video' ? `${asset.name} (Audio)` : asset.name,
          startSec: start,
          durationSec: duration,
          sourceInSec: srcIn,
          sourceOutSec: srcOut,
          linkedClipId: null,
          speed: 1,
          ...makeDefaultClipFields(),
        });
        selectedId = aClipId;
      }

      if (newClips.length === 0) return state;

      return {
        ...pushHistory(state, { ...state.project, clips: [...state.project.clips, ...newClips] }),
        selectedClipId: selectedId,
        selectedOverlayId: null,
        statusMessage: `Insertado en timeline: ${asset.name}`,
      };
    }),

  duplicateClip: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const start = roundSec(target.startSec + target.durationSec);
      const copy: TimelineClip = {
        ...cloneClip(target),
        id: makeId('clip_dup'),
        startSec: start,
        linkedClipId: null,
      };
      return {
        ...pushHistory(state, { ...state.project, clips: [...state.project.clips, copy] }),
        selectedClipId: copy.id,
        statusMessage: `Duplicado: ${target.name}`,
      };
    }),

  moveClip: (clipId, newStartSec, newTrackId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const track = state.project.tracks.find((t) => t.id === (newTrackId ?? target.trackId));
      if (!track || track.locked) return state;

      const isTrackCompatible =
        (target.kind === 'audio' && track.kind === 'audio') ||
        (target.kind !== 'audio' && track.kind === 'video');
      const finalTrackId = isTrackCompatible ? track.id : target.trackId;

      const clampedStart = roundSec(Math.max(0, newStartSec));
      const delta = clampedStart - target.startSec;

      const nextClips = state.project.clips.map((c) => {
        if (c.id === target.id) return { ...c, startSec: clampedStart, trackId: finalTrackId };
        if (target.linkedClipId && c.id === target.linkedClipId) {
          const partnerTrack = state.project.tracks.find((t) => t.id === c.trackId);
          if (partnerTrack?.locked) return c;
          return { ...c, startSec: roundSec(Math.max(0, c.startSec + delta)) };
        }
        return c;
      });

      return pushHistory(state, { ...state.project, clips: nextClips });
    }),

  trimClipStart: (clipId, newStartSec) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const endSec = target.startSec + target.durationSec;
      const maxStart = endSec - MIN_CLIP_SEC;
      const minStart = Math.max(0, target.startSec - target.sourceInSec / target.speed);
      const clampedStart = roundSec(Math.min(maxStart, Math.max(minStart, newStartSec)));
      const delta = clampedStart - target.startSec;
      if (Math.abs(delta) < 0.001) return state;

      const nextClips = state.project.clips.map((c) => {
        if (c.id === target.id || (target.linkedClipId && c.id === target.linkedClipId)) {
          const nextSourceIn = roundSec(c.sourceInSec + delta * c.speed);
          const nextDuration = roundSec(c.durationSec - delta);
          if (nextDuration < MIN_CLIP_SEC) return c;
          return { ...c, startSec: roundSec(c.startSec + delta), sourceInSec: nextSourceIn, durationSec: nextDuration };
        }
        return c;
      });
      return pushHistory(state, { ...state.project, clips: nextClips });
    }),

  trimClipEnd: (clipId, newEndSec) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const asset = state.project.assets.find((a) => a.id === target.assetId);
      const maxSourceOut = asset && asset.kind !== 'image' && target.freezeFrameSec === null ? asset.durationSec : Infinity;
      const minEnd = target.startSec + MIN_CLIP_SEC;
      const maxEnd =
        Number.isFinite(maxSourceOut) ? target.startSec + (maxSourceOut - target.sourceInSec) / target.speed : Infinity;
      const clampedEnd = roundSec(Math.min(maxEnd, Math.max(minEnd, newEndSec)));
      const delta = clampedEnd - (target.startSec + target.durationSec);
      if (Math.abs(delta) < 0.001) return state;

      const nextClips = state.project.clips.map((c) => {
        if (c.id === target.id || (target.linkedClipId && c.id === target.linkedClipId)) {
          const nextDuration = roundSec(c.durationSec + delta);
          const nextSourceOut = roundSec(c.sourceOutSec + delta * c.speed);
          if (nextDuration < MIN_CLIP_SEC) return c;
          return { ...c, durationSec: nextDuration, sourceOutSec: nextSourceOut };
        }
        return c;
      });
      return pushHistory(state, { ...state.project, clips: nextClips });
    }),

  splitClipAtTime: (timeSec, targetClipId) =>
    set((state) => {
      const cutTime = roundSec(timeSec);
      const idsToCut = new Set<string>();

      const candidates = targetClipId
        ? state.project.clips.filter((c) => c.id === targetClipId)
        : state.project.clips.filter(
            (c) => cutTime > c.startSec + MIN_CLIP_SEC && cutTime < c.startSec + c.durationSec - MIN_CLIP_SEC
          );

      for (const c of candidates) {
        if (cutTime <= c.startSec + MIN_CLIP_SEC || cutTime >= c.startSec + c.durationSec - MIN_CLIP_SEC) continue;
        const track = state.project.tracks.find((t) => t.id === c.trackId);
        if (track?.locked) continue;
        idsToCut.add(c.id);
        if (c.linkedClipId) idsToCut.add(c.linkedClipId);
      }

      if (idsToCut.size === 0) return state;

      const pairNewIds = new Map<string, string>();
      for (const id of idsToCut) pairNewIds.set(id, makeId('clip'));

      const nextClips: TimelineClip[] = [];
      for (const c of state.project.clips) {
        if (!idsToCut.has(c.id)) {
          nextClips.push(c);
          continue;
        }
        const leftDur = roundSec(cutTime - c.startSec);
        const rightDur = roundSec(c.durationSec - leftDur);
        if (leftDur < MIN_CLIP_SEC || rightDur < MIN_CLIP_SEC) {
          nextClips.push(c);
          continue;
        }
        const midSource = roundSec(c.sourceInSec + leftDur * c.speed);
        const rightId = pairNewIds.get(c.id)!;
        const rightLinked = c.linkedClipId && pairNewIds.has(c.linkedClipId) ? pairNewIds.get(c.linkedClipId)! : null;

        nextClips.push({ ...c, durationSec: leftDur, sourceOutSec: midSource });
        nextClips.push({
          ...cloneClip(c),
          id: rightId,
          startSec: cutTime,
          durationSec: rightDur,
          sourceInSec: midSource,
          sourceOutSec: c.sourceOutSec,
          linkedClipId: rightLinked,
        });
      }

      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        statusMessage: `Corte realizado en ${cutTime.toFixed(2)} s`,
      };
    }),

  unlinkClip: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target || !target.linkedClipId) return state;
      const partnerId = target.linkedClipId;
      const nextClips = state.project.clips.map((c) =>
        c.id === clipId || c.id === partnerId ? { ...c, linkedClipId: null } : c
      );
      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        statusMessage: 'Audio y video desvinculados: ya puedes moverlos independientemente',
      };
    }),

  deleteClip: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const toRemove = new Set<string>([clipId]);
      if (target.linkedClipId) toRemove.add(target.linkedClipId);

      return {
        ...pushHistory(state, {
          ...state.project,
          clips: state.project.clips.filter((c) => !toRemove.has(c.id)),
        }),
        selectedClipId: state.selectedClipId && toRemove.has(state.selectedClipId) ? null : state.selectedClipId,
        statusMessage: 'Clip eliminado',
      };
    }),

  rippleDeleteClip: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const toRemove = new Set<string>([clipId]);
      if (target.linkedClipId) toRemove.add(target.linkedClipId);

      const affectedTracks = new Set<string>();
      for (const c of state.project.clips) {
        if (toRemove.has(c.id)) affectedTracks.add(c.trackId);
      }

      const gapEnd = target.startSec + target.durationSec;
      const gapLen = target.durationSec;

      const nextClips = state.project.clips
        .filter((c) => !toRemove.has(c.id))
        .map((c) =>
          affectedTracks.has(c.trackId) && c.startSec >= gapEnd - 0.001
            ? { ...c, startSec: roundSec(c.startSec - gapLen) }
            : c
        );

      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        selectedClipId: null,
        statusMessage: 'Borrado ripple aplicado',
      };
    }),

  cutSilencesFromClip: (clipId, silences) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target || silences.length === 0) return state;

      const sorted = [...silences]
        .filter((s) => s.endSec > target.sourceInSec && s.startSec < target.sourceOutSec)
        .sort((a, b) => a.startSec - b.startSec);

      const keep: { inSec: number; outSec: number }[] = [];
      let cursor = target.sourceInSec;
      for (const s of sorted) {
        const sStart = Math.max(cursor, s.startSec);
        const sEnd = Math.min(target.sourceOutSec, s.endSec);
        if (sStart - cursor >= MIN_CLIP_SEC) keep.push({ inSec: roundSec(cursor), outSec: roundSec(sStart) });
        cursor = Math.max(cursor, sEnd);
      }
      if (target.sourceOutSec - cursor >= MIN_CLIP_SEC) {
        keep.push({ inSec: roundSec(cursor), outSec: roundSec(target.sourceOutSec) });
      }
      if (keep.length === 0) return state;

      const partner = target.linkedClipId ? state.project.clips.find((c) => c.id === target.linkedClipId) : null;
      const toRemove = new Set<string>([target.id]);
      if (partner) toRemove.add(partner.id);

      const replacements: TimelineClip[] = [];
      let timelineCursor = target.startSec;
      for (const seg of keep) {
        const dur = roundSec((seg.outSec - seg.inSec) / target.speed);
        const vId = makeId('clip_keep');
        const aId = partner ? makeId('clip_keep_a') : null;
        replacements.push({
          ...cloneClip(target),
          id: vId,
          startSec: timelineCursor,
          durationSec: dur,
          sourceInSec: seg.inSec,
          sourceOutSec: seg.outSec,
          linkedClipId: aId,
        });
        if (partner && aId) {
          replacements.push({
            ...cloneClip(partner),
            id: aId,
            startSec: timelineCursor,
            durationSec: dur,
            sourceInSec: seg.inSec,
            sourceOutSec: seg.outSec,
            linkedClipId: vId,
          });
        }
        timelineCursor = roundSec(timelineCursor + dur);
      }

      const removedTotal = roundSec(target.durationSec - (timelineCursor - target.startSec));
      const origEnd = target.startSec + target.durationSec;
      const affectedTracks = new Set<string>([target.trackId]);
      if (partner) affectedTracks.add(partner.trackId);

      const nextClips = [
        ...state.project.clips
          .filter((c) => !toRemove.has(c.id))
          .map((c) =>
            affectedTracks.has(c.trackId) && c.startSec >= origEnd - 0.001
              ? { ...c, startSec: roundSec(Math.max(0, c.startSec - removedTotal)) }
              : c
          ),
        ...replacements,
      ];

      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        selectedClipId: replacements[0]?.id ?? null,
        statusMessage: `Silencios recortados: ${keep.length} segmento(s) conservado(s), -${removedTotal.toFixed(2)}s`,
      };
    }),

  updateClipTransform: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => (c.id === clipId ? { ...c, transform: { ...c.transform, ...patch } } : c)),
      }),
    })),

  updateClipAudio: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => (c.id === clipId ? { ...c, audio: { ...c.audio, ...patch } } : c)),
      }),
    })),

  updateClipColor: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => (c.id === clipId ? { ...c, color: { ...c.color, ...patch } } : c)),
      }),
    })),

  updateClipEffects: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          const prev = cloneEffects(c.effects);
          return {
            ...c,
            effects: {
              ...prev,
              ...patch,
              chromaKey: patch.chromaKey ? { ...prev.chromaKey, ...patch.chromaKey } : prev.chromaKey,
              pixelArt: patch.pixelArt ? { ...prev.pixelArt, ...patch.pixelArt } : prev.pixelArt,
              crop: patch.crop ? { ...prev.crop, ...patch.crop } : prev.crop,
            },
          };
        }),
      }),
    })),

  updateClipMatting: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) =>
          c.id === clipId ? { ...c, matting: { ...(c.matting ?? DEFAULT_MATTING), ...patch } } : c
        ),
      }),
    })),

  updateClipTransition: (clipId, edge, transition) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          return edge === 'in'
            ? { ...c, transitionIn: { ...c.transitionIn, ...transition } }
            : { ...c, transitionOut: { ...c.transitionOut, ...transition } };
        }),
      }),
    })),

  updateClipSpeed: (clipId, speed) =>
    set((state) => {
      const safeSpeed = Math.min(8, Math.max(0.25, speed));
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const srcSpan = Math.max(MIN_CLIP_SEC, target.sourceOutSec - target.sourceInSec);
      const nextDuration = roundSec(srcSpan / safeSpeed);

      return pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) =>
          c.id === clipId || (target.linkedClipId && c.id === target.linkedClipId)
            ? { ...c, speed: safeSpeed, durationSec: nextDuration }
            : c
        ),
      });
    }),

  toggleClipReverse: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const nextVal = !target.reversed;
      return {
        ...pushHistory(state, {
          ...state.project,
          clips: state.project.clips.map((c) =>
            c.id === clipId || (target.linkedClipId && c.id === target.linkedClipId) ? { ...c, reversed: nextVal } : c
          ),
        }),
        statusMessage: nextVal ? 'Reversa activada' : 'Reversa desactivada',
      };
    }),

  createFreezeFrameAtPlayhead: (clipId) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target || target.kind !== 'video') return state;
      const localT =
        state.playheadSec >= target.startSec && state.playheadSec <= target.startSec + target.durationSec
          ? roundSec(target.sourceInSec + (state.playheadSec - target.startSec) * target.speed)
          : target.sourceInSec;

      const freezeClip: TimelineClip = {
        ...cloneClip(target),
        id: makeId('clip_frz'),
        name: `${target.name} [Freeze]`,
        startSec: roundSec(target.startSec + target.durationSec),
        durationSec: 2.0,
        sourceInSec: localT,
        sourceOutSec: roundSec(localT + 2.0),
        linkedClipId: null,
        freezeFrameSec: localT,
        reversed: false,
      };
      return {
        ...pushHistory(state, { ...state.project, clips: [...state.project.clips, freezeClip] }),
        selectedClipId: freezeClip.id,
        statusMessage: `Cuadro congelado (2s) creado en ${localT.toFixed(2)}s`,
      };
    }),

  updateAudioMaster: (patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        audioMaster: { ...DEFAULT_AUDIO_MASTER, ...(state.project.audioMaster ?? {}), ...patch },
      }),
    })),

  setClipKeyframe: (clipId, prop, timeSec, value, easing = 'ease-in-out', bezier) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          const clampedTime = roundSec(Math.min(c.durationSec, Math.max(0, timeSec)));
          const existing = [...(c.keyframes?.[prop] ?? [])];
          const hitIdx = existing.findIndex((k) => Math.abs(k.timeSec - clampedTime) < 0.04);
          if (hitIdx >= 0) {
            existing[hitIdx] = { ...existing[hitIdx], value, easing, bezier: bezier ?? existing[hitIdx].bezier };
          } else {
            existing.push({ id: makeId('kf'), timeSec: clampedTime, value, easing, bezier });
          }
          existing.sort((a, b) => a.timeSec - b.timeSec);
          return { ...c, keyframes: { ...c.keyframes, [prop]: existing } };
        }),
      }),
    })),

  removeClipKeyframe: (clipId, prop, keyframeId) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          const next = (c.keyframes?.[prop] ?? []).filter((k) => k.id !== keyframeId);
          return { ...c, keyframes: { ...c.keyframes, [prop]: next } };
        }),
      }),
    })),

  applyClipAnimationPreset: (clipId, preset) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      const presetKfs = buildAnimationPreset(target, preset);
      return {
        ...pushHistory(state, {
          ...state.project,
          clips: state.project.clips.map((c) =>
            c.id === clipId ? { ...c, keyframes: { ...c.keyframes, ...presetKfs } } : c
          ),
        }),
        statusMessage: `Preset de animación aplicado: ${preset}`,
      };
    }),

  setSubtitleCues: (cues) =>
    set((state) => ({
      ...pushHistory(state, { ...state.project, subtitleCues: cues }),
      statusMessage: `${cues.length} subtítulo(s) actualizado(s)`,
    })),

  importSrtText: (srtText) =>
    set((state) => {
      const parsed = parseSrtClient(srtText, 's1');
      if (parsed.length === 0) return { ...state, statusMessage: 'El archivo SRT no contiene bloques válidos' };
      return {
        ...pushHistory(state, { ...state.project, subtitleCues: parsed }),
        statusMessage: `Importados ${parsed.length} subtítulos desde SRT`,
      };
    }),

  updateSubtitleStyle: (patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        subtitleStyle: { ...(state.project.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE), ...patch },
      }),
    })),

  addSubtitleCue: (cue) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        subtitleCues: [...state.project.subtitleCues, { ...cue, id: makeId('sub') }],
      }),
    })),

  updateSubtitleCue: (cueId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        subtitleCues: state.project.subtitleCues.map((s) => (s.id === cueId ? { ...s, ...patch } : s)),
      }),
    })),

  deleteSubtitleCue: (cueId) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        subtitleCues: state.project.subtitleCues.filter((s) => s.id !== cueId),
      }),
    })),

  addOverlayFromTemplate: (kind, startSec) =>
    set((state) => {
      const tpl = GRAPHIC_TEMPLATES.find((t) => t.kind === kind) ?? GRAPHIC_TEMPLATES[0];
      const existing = state.project.overlays ?? [];
      let candidateStart = roundSec(startSec ?? state.playheadSec);
      const dur = tpl.defaultDurationSec;
      // Evita solapamientos destructivos en G1 desplazando tras el bloque colindante
      let safety = 0;
      while (safety < 40) {
        const conflict = existing.find(
          (o) => candidateStart < o.startSec + o.durationSec - 0.01 && candidateStart + dur > o.startSec + 0.01
        );
        if (!conflict) break;
        candidateStart = roundSec(conflict.startSec + conflict.durationSec + 0.1);
        safety += 1;
      }
      const ov: GraphicOverlay = {
        id: makeId('ov'),
        kind: tpl.kind,
        title: tpl.defaultTitle,
        subtitle: tpl.defaultSubtitle,
        character: tpl.defaultCharacter,
        accentColor: tpl.defaultAccent,
        startSec: candidateStart,
        durationSec: dur,
        x: 0,
        y: 0,
        scale: 1,
      };
      return {
        ...pushHistory(state, {
          ...state.project,
          overlays: [...existing, ov],
        }),
        selectedOverlayId: ov.id,
        selectedClipId: null,
        statusMessage: `Plantilla añadida en ${candidateStart.toFixed(1)}s: ${tpl.label}`,
      };
    }),

  updateOverlay: (overlayId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        overlays: (state.project.overlays ?? []).map((o) => (o.id === overlayId ? { ...o, ...patch } : o)),
      }),
    })),

  deleteOverlay: (overlayId) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        overlays: (state.project.overlays ?? []).filter((o) => o.id !== overlayId),
      }),
      selectedOverlayId: state.selectedOverlayId === overlayId ? null : state.selectedOverlayId,
      statusMessage: 'Plantilla gráfica eliminada',
    })),

  shiftClipsFromTime: (fromSec, deltaSec) =>
    set((state) => {
      if (Math.abs(deltaSec) < 0.01) return state;
      const lockedIds = new Set(state.project.tracks.filter((t) => t.locked).map((t) => t.id));
      const clips = state.project.clips.map((c) => {
        if (lockedIds.has(c.trackId) || c.startSec < fromSec - 0.01) return c;
        return { ...c, startSec: Math.max(0, Math.round((c.startSec + deltaSec) * 1000) / 1000) };
      });
      const overlays = (state.project.overlays ?? []).map((o) =>
        o.startSec < fromSec - 0.01 ? o : { ...o, startSec: Math.max(0, Math.round((o.startSec + deltaSec) * 1000) / 1000) }
      );
      return {
        ...pushHistory(state, { ...state.project, clips, overlays }),
        statusMessage: `Desplazamiento hacia adelante: ${deltaSec >= 0 ? '+' : ''}${deltaSec.toFixed(2)}s`,
      };
    }),
}));
