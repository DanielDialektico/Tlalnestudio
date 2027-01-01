/** Las pistas `graphic` comparten orden con las de video: la de número mayor queda encima. */
export type TrackKind = 'video' | 'graphic' | 'audio' | 'subtitle';
export type ClipKind = 'video' | 'audio' | 'image';
export type EditorTool = 'select' | 'track-select' | 'ripple' | 'rolling' | 'slip' | 'slide' | 'rate-stretch' | 'blade' | 'hand' | 'text' | 'zoom' | 'track-select-back' | 'object-mask' | 'pen' | 'rect' | 'ellipse' | 'polygon';
export type SafeGuideMode = 'none' | 'title' | 'stories' | 'feed';
export type AspectPresetId = 'youtube-1080' | 'youtube-4k' | 'stories-916' | 'feed-45';
export type SubtitlePreset = 'dialektico-classic' | 'dialektico-karaoke' | 'dialektico-pixel';
export type SubtitleHighlightColor = '#3FE0D0' | '#E8B04B' | '#FF66CC' | '#5CCB5F';
export type MattingMode = 'fast_rvm' | 'quality_birefnet';
export type MattingBgMode = 'transparent' | 'blur' | 'color';

export type EasingType = 'linear' | 'hold' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'cubic-bezier';
export type KeyframeableProp = 'x' | 'y' | 'scale' | 'scaleY' | 'rotation' | 'anchorX' | 'anchorY' | 'opacity' | 'volumeDb' | CropProp;
export type CropProp = 'cropLeft' | 'cropTop' | 'cropRight' | 'cropBottom';
export type VideoTransitionType =
  | 'none'
  | 'cross-dissolve'
  | 'dip-to-black'
  | 'wipe-left'
  | 'wipe-right'
  | 'slide-left'
  | 'zoom-in'
  | 'pixelize'
  | 'glitch'
  /** Las demás son sombreadores de `engine/shaders.ts`. */
  | (string & {});
export type AudioFadeCurve = 'qsin' | 'exp' | 'tri';
/** Mismos nombres que CSS, así la vista previa no traduce nada. El orden y los grupos son los de Premiere. */
export const BLEND_MODES = [
  ['normal', 'Normal'],
  ['darken', 'Oscurecer'],
  ['multiply', 'Multiplicar'],
  ['color-burn', 'Subexponer color'],
  ['lighten', 'Aclarar'],
  ['screen', 'Trama'],
  ['color-dodge', 'Sobreexponer color'],
  ['plus-lighter', 'Sobreexposición lineal (añadir)'],
  ['overlay', 'Superponer'],
  ['soft-light', 'Luz suave'],
  ['hard-light', 'Luz fuerte'],
  ['difference', 'Diferencia'],
  ['exclusion', 'Exclusión'],
] as const;
export type BlendMode = (typeof BLEND_MODES)[number][0];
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
  /** Ajustes propios de la transición; los que faltan valen lo predeterminado. */
  params?: Record<string, number | string | boolean>;
  /** Clip que sale, si cruza un corte. Lo pone `expandCuts`. */
  fromClipId?: string;
}

/** Transición entre un clip y el que está pegado a su derecha. Se guarda en el de la izquierda. */
export interface CutTransition extends ClipTransition {
  /** Centrada en el corte, terminando en él o empezando en él. */
  align: 'center' | 'end' | 'start';
  nextId: string;
  /** Solo en audio. */
  curve?: AudioFadeCurve;
}

export interface ClipTransform {
  x: number;
  y: number;
  /** Ancho; también el alto mientras `scaleY` no tenga valor (escala uniforme). */
  scale: number;
  scaleY?: number | null;
  rotation: number;
  opacity: number;
  /** Punto fijo de escala y giro: px del proyecto a escala 1, desde el centro de la imagen. */
  anchorX?: number;
  anchorY?: number;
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
  whites?: number;
  blacks?: number;
  vibrance?: number;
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
  /** El medio es una secuencia del proyecto, no un archivo. */
  sequenceId?: string;
  /** Carpeta de Proyecto que lo contiene. */
  binId?: string | null;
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
  /** Destino de Insertar, Sobrescribir y Pegar. Solo una pista por tipo. */
  target?: boolean;
  /** Volumen y balance de la pista en el mezclador; se suman a los de cada clip. */
  volumeDb?: number;
  pan?: number;
  /** Alto en la cronología, en píxeles. */
  height?: number;
}

/** Un efecto de la pila del clip. Los tipos y sus parámetros están en `EFFECT_DEFAULTS` de effectOps.ts. */
export interface EffectEntry {
  id: string;
  type: string;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
  keyframes?: Record<string, Keyframe[]>;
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
  cutOut?: CutTransition;
  /** Segundos con el primer o el último fotograma congelado. Solo los pone `expandCuts`. */
  holdStartSec?: number;
  holdEndSec?: number;

  keyframes: Partial<Record<KeyframeableProp, Keyframe[]>>;
  /** Sin pila, los efectos se deducen de `color` y `effects`. */
  effectStack?: EffectEntry[];
  /** Clip apagado (Mayús+E): sigue en la cronología, pero no se ve, no suena ni se exporta. */
  disabled?: boolean;
  /** Capa de ajuste: no tiene medio propio, sus efectos cambian todo lo que hay debajo. */
  adjustment?: boolean;
  /** Etiqueta de color en la cronología. */
  labelColor?: string;
}

export const LABEL_COLORS: [string, string][] = [
  ['Violeta', '#A78BFA'],
  ['Azul', '#5B8DEF'],
  ['Cian', '#3FE0D0'],
  ['Verde', '#5CCB5F'],
  ['Amarillo', '#E8B04B'],
  ['Naranja', '#F08A4B'],
  ['Rojo', '#E5484D'],
  ['Rosa', '#FF66CC'],
];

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

export type GraphicOverlayKind = 'lower-third' | 'title-card' | 'rpg-dialog' | 'chapter-badge' | 'outro-dialektico' | 'text' | 'shape';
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
  /** Pista de gráficos; sin valor, la primera. */
  trackId?: string;
  /** Solo en `kind: 'text'`: texto libre, con sus líneas en `title`. */
  textStyle?: TextStyle;
  /** Solo en `kind: 'shape'`. */
  shape?: ShapeStyle;
}

/** Medidas en píxeles del proyecto; la posición es el centro. */
export interface ShapeStyle {
  type: 'rect' | 'ellipse' | 'polygon';
  width: number;
  height: number;
  rotation: number;
  /** Radio de las esquinas del rectángulo. */
  radius: number;
  sides: number;
  fill: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
}

export const DEFAULT_SHAPE: ShapeStyle = {
  type: 'rect',
  width: 400,
  height: 240,
  rotation: 0,
  radius: 0,
  sides: 6,
  fill: '#3FE0D0',
  fillOpacity: 1,
  strokeColor: '#FFFFFF',
  strokeWidth: 0,
};

/** Medidas en píxeles del proyecto. */
export interface TextStyle {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  /** Separación entre líneas, en veces el tamaño. */
  lineHeight: number;
  strokeColor: string;
  strokeWidth: number;
  shadowColor: string;
  shadowOpacity: number;
  shadowDistance: number;
  /** Como en Premiere: 0 es hacia arriba y crece en el sentido del reloj. */
  shadowAngle: number;
  backgroundColor: string;
  backgroundOpacity: number;
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  font: 'Rubik',
  size: 100,
  bold: true,
  italic: false,
  color: '#FFFFFF',
  align: 'center',
  lineHeight: 1.2,
  strokeColor: '#000000',
  strokeWidth: 0,
  shadowColor: '#000000',
  shadowOpacity: 0,
  shadowDistance: 6,
  shadowAngle: 135,
  backgroundColor: '#000000',
  backgroundOpacity: 0,
};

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
    kind: 'shape',
    label: 'Forma',
    description: 'Rectángulo, elipse o polígono con relleno y trazo',
    defaultTitle: 'Forma',
    defaultSubtitle: '',
    defaultCharacter: 'none',
    defaultAccent: '#3FE0D0',
    defaultDurationSec: 5,
  },
  {
    kind: 'text',
    label: 'Texto',
    description: 'Texto libre con fuente, color, trazo, fondo y sombra',
    defaultTitle: 'Texto nuevo',
    defaultSubtitle: '',
    defaultCharacter: 'none',
    defaultAccent: '#FF66CC',
    defaultDurationSec: 5,
  },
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

export interface SequenceMarker {
  id: string;
  timeSec: number;
  name: string;
  color: string;
}

/** Una secuencia que no está abierta. */
export interface SequenceData {
  id: string;
  tracks: Track[];
  clips: TimelineClip[];
  subtitleCues: SubtitleCue[];
  overlays: GraphicOverlay[];
  markers?: SequenceMarker[];
  inSec?: number | null;
  outSec?: number | null;
  playheadSec?: number;
}

export interface ProjectBin {
  id: string;
  name: string;
  parentId: string | null;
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
  subtitleStyle: SubtitleStyle;
  audioMaster: AudioMasterSettings;
  overlays: GraphicOverlay[];
  /** Entrada y salida de la secuencia (I y O). */
  inSec?: number | null;
  outSec?: number | null;
  markers?: SequenceMarker[];
  /** Secuencia abierta; las demás están en `sequences`. */
  sequenceId?: string;
  sequences?: SequenceData[];
  /** Carpetas del panel Proyecto. */
  bins?: ProjectBin[];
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
  scaleY: null,
  rotation: 0,
  opacity: 1,
  anchorX: 0,
  anchorY: 0,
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
  whites: 0,
  blacks: 0,
  vibrance: 0,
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

export const DEFAULT_VIDEO_TRANSITION_FRAMES = 25;
export const DEFAULT_AUDIO_TRANSITION_SEC = 1;

export function transitionDuration(kind: TimelineClip['kind'], fps: number, clipDuration = Infinity): number {
  const seconds = kind === 'audio' ? DEFAULT_AUDIO_TRANSITION_SEC : DEFAULT_VIDEO_TRANSITION_FRAMES / (fps || 30);
  return Math.min(seconds, clipDuration / 2);
}

export const DEFAULT_TRANSITION: ClipTransition = {
  type: 'none',
  durationSec: transitionDuration('video', 30),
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
    clip.effectStack?.some((e) => e.enabled) ||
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
