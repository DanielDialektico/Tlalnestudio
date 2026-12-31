export type TrackKind = 'video' | 'audio' | 'subtitle';
export type ClipKind = 'video' | 'audio' | 'image';
export type EditorTool = 'select' | 'blade';
export type SafeGuideMode = 'none' | 'title' | 'stories' | 'feed';
export type AspectPresetId = 'youtube-1080' | 'youtube-4k' | 'stories-916' | 'feed-45';

export interface ClipTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
}

export interface ClipAudio {
  volumeDb: number;
  pan: number;
  muted: boolean;
}

export interface ClipColor {
  exposure: number;
  contrast: number;
  saturation: number;
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: ClipKind;
  sourcePath: string;
  durationSec: number;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  codecVideo?: string | null;
  codecAudio?: string | null;
  thumbnailUrl?: string | null;
  waveformUrl?: string | null;
  streamUrl?: string | null;
  waveformPeaks?: number[];
  /** Fallback local object URL when worker is unavailable */
  localObjectUrl?: string;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  order: number;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
}

export interface TimelineClip {
  id: string;
  assetId: string;
  trackId: string;
  kind: ClipKind;
  name: string;
  startSec: number;
  durationSec: number;
  sourceInSec: number;
  sourceOutSec: number;
  linkedClipId: string | null;
  speed: number;
  transform: ClipTransform;
  audio: ClipAudio;
  color: ClipColor;
}

export interface SubtitleCue {
  id: string;
  trackId: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
}

export interface TlalneProject {
  schemaVersion: string;
  id: string;
  name: string;
  settings: ProjectSettings;
  assets: MediaAsset[];
  tracks: Track[];
  clips: TimelineClip[];
  subtitleCues: SubtitleCue[];
}

export interface AspectPreset {
  id: AspectPresetId;
  label: string;
  width: number;
  height: number;
  fps: number;
}

export const ASPECT_PRESETS: AspectPreset[] = [
  { id: 'youtube-1080', label: '16:9 · 1080p', width: 1920, height: 1080, fps: 30 },
  { id: 'youtube-4k', label: '16:9 · 4K', width: 3840, height: 2160, fps: 30 },
  { id: 'stories-916', label: '9:16 · Stories/Reels', width: 1080, height: 1920, fps: 30 },
  { id: 'feed-45', label: '4:5 · Feed Dialéktico', width: 1080, height: 1350, fps: 30 },
];

export const DEFAULT_TRANSFORM: ClipTransform = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

export const DEFAULT_AUDIO: ClipAudio = {
  volumeDb: 0,
  pan: 0,
  muted: false,
};

export const DEFAULT_COLOR: ClipColor = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
};

export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalFrames = Math.floor(safe * fps);
  const ff = totalFrames % Math.round(fps);
  const totalSec = Math.floor(safe);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}
