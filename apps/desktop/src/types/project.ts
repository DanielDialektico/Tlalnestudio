export type TrackKind = 'video' | 'audio' | 'subtitle';
export type ClipKind = 'video' | 'audio' | 'image';
export type EditorTool = 'select' | 'track-select' | 'rate-stretch' | 'blade' | 'hand' | 'text';
export type SafeGuideMode = 'none' | 'title' | 'stories' | 'feed';
export type AspectPresetId = 'youtube-1080' | 'youtube-4k' | 'stories-916' | 'feed-45';
export type SubtitlePreset = 'dialektico-classic' | 'dialektico-karaoke' | 'dialektico-pixel';
export type SubtitleHighlightColor = '#3FE0D0' | '#E8B04B' | '#FF66CC' | '#5CCB5F';
export type MattingMode = 'fast_rvm' | 'quality_birefnet';
export type MattingBgMode = 'transparent' | 'blur' | 'color';

export type EasingType = 'linear' | 'hold' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'cubic-bezier';
export type KeyframeableProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volumeDb';
export type VideoTransitionType =
  | 'none'
  | 'cross-dissolve'
  | 'dip-to-black'
  | 'wipe-left'
  | 'wipe-right'
  | 'slide-left'
  | 'zoom-in'
  | 'pixelize'
  | 'glitch';
export type AudioFadeCurve = 'qsin' | 'exp' | 'tri';
export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay';
export type AnimationPresetId = 'fade-in-out' | 'zoom-in-smooth' | 'slide-up-in' | 'pop-in' | 'camera-shake';

export interface Keyframe {
  id: string;
  timeSec: number;
  value: number;
  easing: EasingType;
  bezier?: [number, number, number, number];
}

export interface ClipTransition {
  type: VideoTransitionType;
  durationSec: number;
}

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
  fadeInSec: number;
  fadeOutSec: number;
  fadeCurve: AudioFadeCurve;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
  compressor: boolean;
  denoise: boolean;
  denoiseStrength: number;
}

export interface AudioMasterSettings {
  volumeDb: number;
  normalizeLufs: boolean;
  targetLufs: number;
}

export interface ClipColor {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
  lutId: string | null;
  lutIntensity: number;
}

export interface ChromaKeyEffect {
  enabled: boolean;
  color: string;
  similarity: number;
  blend: number;
}

export interface PixelArtEffect {
  enabled: boolean;
  targetWidth: number;
  colorLevels: number;
}

export interface CropEffect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ClipEffects {
  blurPx: number;
  sharpen: number;
  vignette: number;
  chromaticAberration: number;
  glow: number;
  chromaKey: ChromaKeyEffect;
  pixelArt: PixelArtEffect;
  crop: CropEffect;
  blendMode: BlendMode;
}

export interface ClipMatting {
  enabled: boolean;
  mode: MattingMode;
  featherPx: number;
  choke: number;
  backgroundMode: MattingBgMode;
  blurStrength: number;
  backgroundColor: string;
  matteId: string | null;
  alphaUrl: string | null;
  previewUrl: string | null;
}

export interface SubtitleWord {
  word: string;
  startSec: number;
  endSec: number;
  probability?: number;
}

export interface SubtitleStyle {
  preset: SubtitlePreset;
  fontSize: number;
  position: 'bottom' | 'center' | 'top';
  highlightColor: SubtitleHighlightColor;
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
  reversed: boolean;
  freezeFrameSec: number | null;
  transform: ClipTransform;
  audio: ClipAudio;
  color: ClipColor;
  effects: ClipEffects;
  matting: ClipMatting;
  transitionIn: ClipTransition;
  transitionOut: ClipTransition;
  keyframes: Partial<Record<KeyframeableProp, Keyframe[]>>;
}

export interface SubtitleCue {
  id: string;
  trackId: string;
  startSec: number;
  endSec: number;
  text: string;
  words?: SubtitleWord[];
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
}

export type GraphicOverlayKind = 'lower-third' | 'title-card' | 'rpg-dialog' | 'chapter-badge' | 'outro-dialektico';
export type GraphicCharacter = 'none' | 'mmerf' | 'dialektico' | 'aelacor' | 'kagnadi';

export interface GraphicOverlay {
  id: string;
  kind: GraphicOverlayKind;
  title: string;
  subtitle: string;
  character: GraphicCharacter;
  accentColor: string;
  startSec: number;
  durationSec: number;
  x: number;
  y: number;
  scale: number;
}

export interface GraphicTemplateSpec {
  kind: GraphicOverlayKind;
  label: string;
  description: string;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultCharacter: GraphicCharacter;
  defaultAccent: string;
  defaultDurationSec: number;
}

export const GRAPHIC_TEMPLATES: GraphicTemplateSpec[] = [
  {
    kind: 'lower-third',
    label: 'Lower Third Dialéktico',
    description: 'Pestaña escalonada con nombre y subtítulo',
    defaultTitle: 'Daniel Dialéktico',
    defaultSubtitle: 'Ciencia de datos e IA',
    defaultCharacter: 'none',
    defaultAccent: '#730303',
    defaultDurationSec: 4,
  },
  {
    kind: 'title-card',
    label: 'Título Códice Pixel',
    description: 'Portada central de tema o episodio',
    defaultTitle: 'Nuevo episodio',
    defaultSubtitle: 'De los fundamentos a la frontera',
    defaultCharacter: 'none',
    defaultAccent: '#730303',
    defaultDurationSec: 3.5,
  },
  {
    kind: 'rpg-dialog',
    label: 'Diálogo Griseam',
    description: 'Cuadro estilo RPG con personaje pixel art',
    defaultTitle: 'Mmerf',
    defaultSubtitle: 'Revisa la fuente antes de publicar esta cifra.',
    defaultCharacter: 'mmerf',
    defaultAccent: '#FF66CC',
    defaultDurationSec: 4.5,
  },
  {
    kind: 'chapter-badge',
    label: 'Pestaña de capítulo',
    description: 'Etiqueta editorial arriba a la izquierda',
    defaultTitle: '01 · Contexto',
    defaultSubtitle: '',
    defaultCharacter: 'none',
    defaultAccent: '#3FE0D0',
    defaultDurationSec: 3,
  },
  {
    kind: 'outro-dialektico',
    label: 'Cierre #Dialéktico',
    description: 'Placa final con llamado a la acción',
    defaultTitle: '#Dialéktico',
    defaultSubtitle: 'dialektico.com',
    defaultCharacter: 'dialektico',
    defaultAccent: '#730303',
    defaultDurationSec: 4,
  },
];

export interface TlalneProject {
  schemaVersion: string;
  id: string;
  name: string;
  settings: ProjectSettings;
  assets: MediaAsset[];
  tracks: Track[];
  clips: TimelineClip[];
  subtitleCues: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  audioMaster: AudioMasterSettings;
  overlays: GraphicOverlay[];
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
  fadeInSec: 0,
  fadeOutSec: 0,
  fadeCurve: 'qsin',
  eqLowDb: 0,
  eqMidDb: 0,
  eqHighDb: 0,
  compressor: false,
  denoise: false,
  denoiseStrength: 12,
};

export const DEFAULT_AUDIO_MASTER: AudioMasterSettings = {
  volumeDb: 0,
  normalizeLufs: false,
  targetLufs: -14,
};

export const DEFAULT_COLOR: ClipColor = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  lutId: null,
  lutIntensity: 1,
};

export const DEFAULT_EFFECTS: ClipEffects = {
  blurPx: 0,
  sharpen: 0,
  vignette: 0,
  chromaticAberration: 0,
  glow: 0,
  chromaKey: { enabled: false, color: '#00FF00', similarity: 0.18, blend: 0.08 },
  pixelArt: { enabled: false, targetWidth: 360, colorLevels: 12 },
  crop: { top: 0, right: 0, bottom: 0, left: 0 },
  blendMode: 'normal',
};

export const DEFAULT_TRANSITION: ClipTransition = {
  type: 'none',
  durationSec: 0.5,
};

export const DEFAULT_MATTING: ClipMatting = {
  enabled: false,
  mode: 'fast_rvm',
  featherPx: 2,
  choke: 0,
  backgroundMode: 'transparent',
  blurStrength: 18,
  backgroundColor: '#0F0912',
  matteId: null,
  alphaUrl: null,
  previewUrl: null,
};

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  preset: 'dialektico-classic',
  fontSize: 44,
  position: 'bottom',
  highlightColor: '#3FE0D0',
};

export function hasActiveEffects(clip: TimelineClip): boolean {
  const fx = clip.effects ?? DEFAULT_EFFECTS;
  const col = clip.color ?? DEFAULT_COLOR;
  return Boolean(
    fx.pixelArt.enabled ||
      fx.chromaKey.enabled ||
      fx.blurPx > 0.1 ||
      fx.sharpen > 0.05 ||
      fx.vignette > 0.05 ||
      fx.chromaticAberration > 0.2 ||
      fx.crop.top > 0 ||
      fx.crop.right > 0 ||
      fx.crop.bottom > 0 ||
      fx.crop.left > 0 ||
      col.lutId !== null
  );
}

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
