import { create } from 'zustand';
import { moveToBin, projectBins, removeItems } from '../engine/bins';
import { extractRange, liftRange, MARKER_COLORS, nextMarker, sequenceRange } from '../engine/sequence';
import { applyCatalogItem, EFFECT_CATALOG, patchClip } from '../engine/effects/catalog';
import { syncStack, trackAt, withTrack, type At, type MakeId, type TrackPath } from '../engine/effects/stack';
import { withGain } from '../engine/audioGain';
import { activeCut, missingMedia, nextAtCut } from '../engine/cutTransitions';
import { moveTrack, trackForGraphic, withGraphicTrack, withNewTrack } from '../engine/graphicTracks';
import { activeSequenceId, addSequence, containsSequence, nestClips, switchSequence } from '../engine/nestedSequences';
import { mergeCues, splitCue } from '../engine/subtitleOps';
import { describeChange, historyLabel, setHistoryLabel } from './historyLabels';
import type { ClipPatch } from '../engine/effects/clipEffects';
import { buildAnimationPreset, evaluateClipStateAtTime, setKeyframeValue } from '../engine/keyframes';
import {
  MIN_CLIP_SEC,
  clipAtPlayhead,
  clipEnd,
  copyClips,
  currentSelection,
  deleteClips,
  editPoints,
  editableIds,
  insertGap,
  isClipLocked,
  moveClips,
  openSpace,
  placeClips,
  rippleDeleteClips,
  rippleTrim,
  rollingTrim,
  setClipSpeed,
  slideClip,
  slipClip,
  splitClips,
  trimClips,
  withLinked,
  type TrimEdge,
  withoutInnerFades,
} from '../engine/timelineOps';
import {
  DEFAULT_AUDIO,
  DEFAULT_AUDIO_MASTER,
  DEFAULT_COLOR,
  DEFAULT_EFFECTS,
  DEFAULT_MATTING,
  DEFAULT_SUBTITLE_STYLE,
  DEFAULT_SHAPE,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  DEFAULT_TRANSITION,
  transitionDuration,
  GRAPHIC_TEMPLATES,
  type AnimationPresetId,
  type AudioMasterSettings,
  type ClipKind,
  type ClipAudio,
  type ClipColor,
  type ClipEffects,
  type ClipMatting,
  type ClipTransform,
  type ClipTransition,
  type EasingType,
  type EditorTool,
  type GraphicOverlay,
  type SequenceMarker,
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
  type CutTransition,
  type TrackKind,
} from '../types/project';

const MAX_HISTORY = 50;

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
    { id: 'g1', name: 'G1', kind: 'graphic', order: 3, muted: false, solo: false, locked: false, visible: true },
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

export function getProjectDuration(clips: TimelineClip[], cues: SubtitleCue[], overlays: GraphicOverlay[] = []): number {
  const maxClip = clips.reduce((acc, c) => Math.max(acc, c.startSec + c.durationSec), 0);
  const maxCue = cues.reduce((acc, c) => Math.max(acc, c.endSec), 0);
  const maxOverlay = overlays.reduce((acc, o) => Math.max(acc, o.startSec + o.durationSec), 0);
  return Math.max(maxClip, maxCue, maxOverlay, 0);
}

interface EditorState {
  project: TlalneProject;
  past: TlalneProject[];
  future: TlalneProject[];
  /** Gesto en curso (arrastre, deslizador, texto): todos sus cambios forman un solo paso de deshacer. */
  gesture: 'idle' | 'armed' | 'recorded';
  /** Archivo .tlalne asociado (solo en la app de escritorio). */
  projectPath: string | null;
  /** Última versión guardada; hay cambios sin guardar cuando difiere de `project`. */
  savedProject: TlalneProject;
  /** Clip principal de la selección (el que muestra el Inspector). */
  selectedClipId: string | null;
  /** Selección completa. Léela con `getSelectedIds`, que descarta clips que ya no existen. */
  selectedClipIds: string[];
  clipboard: TimelineClip[];
  selectedOverlayId: string | null;
  /** Clip a la izquierda de la transición seleccionada. */
  selectedCutId: string | null;
  setSelectedCutId: (leftClipId: string | null) => void;
  /** Cambia o, con `null`, quita la transición del corte que sigue a un clip. */
  setCut: (leftClipId: string, patch: Partial<Omit<CutTransition, 'nextId'>> | null) => void;
  sourceAssetId: string | null;
  sourceInSec: number;
  sourceOutSec: number;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  tool: EditorTool;
  snapEnabled: boolean;
  loopPlayback: boolean;
  /** Resolución de reproducción del monitor: 1 completa, 0.5, 0.25, o 0 automática. */
  previewScale: number;
  /** Máscara que se edita en el Monitor de Programa. */
  activeMask: { clipId: string; effectId: string } | null;
  updateClipInfo: (clipId: string, patch: Partial<Pick<TimelineClip, 'name' | 'labelColor'>>) => void;
  setActiveMask: (mask: { clipId: string; effectId: string } | null) => void;
  zoomPxPerSec: number;
  safeGuide: SafeGuideMode;
  statusMessage: string | null;
  meter: { clipId: string; radar: boolean } | null;

  setProjectName: (name: string) => void;
  updateSettings: (settings: Partial<ProjectSettings>) => void;
  newProject: (name?: string) => void;
  loadProject: (project: TlalneProject, opts?: { path?: string | null; dirty?: boolean }) => void;
  markSaved: (saved: TlalneProject, path?: string | null) => void;
  serializeProject: () => string;
  undo: () => void;
  /** Deshace o rehace hasta que queden `step` pasos aplicados. */
  goToHistory: (step: number) => void;
  redo: () => void;
  beginGesture: () => void;
  endGesture: () => void;

  setSelectedClipId: (clipId: string | null) => void;
  setSelection: (clipIds: string[], primaryId?: string) => void;
  toggleClipSelection: (clipId: string) => void;
  selectAllClips: () => void;
  selectClipsFrom: (fromSec: number, back?: boolean) => void;
  copySelection: () => void;
  cutSelection: () => void;
  pasteAtPlayhead: (insert?: boolean) => void;
  setSelectedOverlayId: (overlayId: string | null) => void;
  openInSourceMonitor: (assetId: string | null) => void;
  setSourceRange: (inSec: number, outSec: number) => void;
  setPlayheadSec: (sec: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setTool: (tool: EditorTool) => void;
  toggleSnap: () => void;
  toggleLoop: () => void;
  setZoomPxPerSec: (px: number) => void;
  setSafeGuide: (guide: SafeGuideMode) => void;
  setStatusMessage: (msg: string | null) => void;

  importAsset: (asset: MediaAsset) => void;
  updateAssetWaveform: (assetId: string, peaks: number[]) => void;
  addTrack: (kind: TrackKind) => void;
  setTargetTrack: (trackId: string) => void;
  applyGain: (changes: { id: string; deltaDb: number }[]) => void;
  setPreviewScale: (scale: number) => void;
  splitSubtitleCue: (cueId: string) => void;
  mergeSubtitleCue: (cueId: string) => void;
  setTrackMix: (trackId: string, patch: Partial<Pick<Track, 'volumeDb' | 'pan'>>) => void;
  /** Alto de una pista en la cronología, o de todas; sin alto vuelve al normal. */
  setTrackHeight: (trackId: string | null, height?: number) => void;
  /** Sube (1) o baja (-1) una pista de video o gráficos. */
  moveTrack: (trackId: string, dir: 1 | -1) => void;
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
      /** Empuja lo que sigue en lugar de sobrescribirlo. */
      insert?: boolean;
    }
  ) => void;
  /** Pone una capa de ajuste sobre la selección, o de 5 s en el cabezal, en la primera pista libre de arriba. */
  addAdjustmentLayer: () => void;
  /** Abre una secuencia en la cronología. */
  /** Crea una carpeta en Proyecto con los medios dados y devuelve su id. */
  createBin: (parentId: string | null, itemIds?: string[]) => string;
  moveToBin: (itemIds: string[], target: string | null) => void;
  renameItem: (id: string, name: string) => void;
  /** Quita medios y carpetas del proyecto, junto con sus clips. */
  removeItems: (ids: string[]) => void;
  openSequence: (sequenceId: string) => void;
  createSequence: () => void;
  /** Anidar: junta los clips elegidos en una secuencia nueva. */
  nestSelection: () => void;
  duplicateClips: (clipIds: string[]) => void;
  duplicateClip: (clipId: string) => void;
  shiftClipsFromTime: (fromSec: number, deltaSec: number) => void;
  // En los arrastres, `base` es el proyecto al empezar: cada movimiento se recalcula desde ahí.
  moveSelection: (clipIds: string[], deltaSec: number, trackOffset: number, grabbedKind: ClipKind, base?: TlalneProject) => void;
  moveClip: (clipId: string, newStartSec: number, newTrackId?: string) => void;
  trimClipStart: (clipId: string, newStartSec: number, base?: TlalneProject) => void;
  trimClipEnd: (clipId: string, newEndSec: number, base?: TlalneProject) => void;
  rippleTrimClip: (clipId: string, edge: TrimEdge, deltaSec: number, base?: TlalneProject) => void;
  rollingTrimClip: (clipId: string, edge: TrimEdge, deltaSec: number, base?: TlalneProject) => void;
  slipClipBy: (clipId: string, deltaSec: number, base?: TlalneProject) => void;
  splitClipAtTime: (timeSec: number, target?: string | string[]) => void;
  unlinkClip: (target: string | string[]) => void;
  deleteClip: (target: string | string[]) => void;
  rippleDeleteClip: (target: string | string[]) => void;
  cutSilencesFromClip: (clipId: string, silences: { startSec: number; endSec: number }[]) => void;

  /** Q y W de Premiere: recorta con rizo el clip bajo el cabezal, desde su inicio o su final. */
  rippleTrimToPlayhead: (edge: TrimEdge) => void;
  /** Salta a la edición anterior (-1) o siguiente (1). */
  goToEdit: (dir: -1 | 1) => void;

  slideClipBy: (clipId: string, deltaSec: number, base?: TlalneProject) => void;
  /** Lleva al cabezal el borde más cercano del clip seleccionado (E). */
  extendToPlayhead: () => void;

  // Secuencia: entrada, salida y marcadores
  setSequenceRange: (range: { inSec?: number | null; outSec?: number | null }) => void;
  /** Marca como rango la selección, o el clip bajo el cabezal (X). */
  markSelection: () => void;
  /** Quita lo que hay entre la entrada y la salida; con `close` cierra el hueco (Extraer). */
  removeSequenceRange: (close: boolean) => void;
  addMarker: () => void;
  updateMarker: (markerId: string, patch: Partial<Omit<SequenceMarker, 'id'>>) => void;
  deleteMarker: (markerId: string) => void;
  goToMarker: (dir: -1 | 1) => void;

  toggleClipsEnabled: (clipIds: string[]) => void;
  /** Vincula un video con un audio, o desvincula si ya lo están (Ctrl+L). */
  toggleLink: (clipIds: string[]) => void;
  pasteAttributes: () => void;
  removeAttributes: (clipIds: string[]) => void;
  renameTrack: (trackId: string, name: string) => void;
  deleteTrack: (trackId: string) => void;

  // Clip properties & FX (Phases 2 & 3)
  /** Cambia la transformación tal como se ve en el cabezal: si la propiedad está animada, escribe un keyframe. */
  setTransformAtPlayhead: (clipId: string, patch: { [P in KeyframeableProp]?: number | null }) => void;
  setUniformScale: (clipId: string, uniform: boolean) => void;
  /** Cronómetro de Controles de efectos: crea el primer keyframe, o los borra y conserva el valor visible. */
  toggleAnimation: (clipId: string, prop: KeyframeableProp) => void;
  updateKeyframe: (clipId: string, prop: TrackPath, keyframeId: string, patch: Partial<Omit<Keyframe, 'id'>>) => void;
  patchClipEffects: (clipId: string, patch: ClipPatch) => void;
  /** Cambia la pila de efectos con las funciones de `engine/effects/stack.ts`. */
  editEffects: (clipId: string, change: (clip: TimelineClip, at: At, makeId: MakeId) => TimelineClip, statusMessage?: string) => void;
  /** Aplica un elemento del panel Efectos a los clips indicados, o a la selección. */
  applyCatalogEffect: (itemId: string, clipIds?: string[], edge?: 'in' | 'out') => void;
  updateClipTransform: (clipId: string, patch: Partial<ClipTransform>) => void;
  updateClipAudio: (clipId: string, patch: Partial<ClipAudio>) => void;
  updateClipColor: (clipId: string, patch: Partial<ClipColor>) => void;
  updateClipEffects: (clipId: string, patch: Partial<ClipEffects>) => void;
  updateClipMatting: (clipId: string, patch: Partial<ClipMatting>) => void;
  updateClipTransition: (clipId: string, edge: 'in' | 'out', transition: Partial<ClipTransition>) => void;
  updateClipSpeed: (clipId: string, speed: number, opts?: { stopAtNeighbor?: boolean; base?: TlalneProject }) => void;
  toggleClipReverse: (clipId: string) => void;
  createFreezeFrameAtPlayhead: (clipId: string) => void;
  updateAudioMaster: (patch: Partial<AudioMasterSettings>) => void;

  // Keyframes (Phase 2)
  setClipKeyframe: (
    clipId: string,
    prop: TrackPath,
    timeSec: number,
    value: number,
    easing?: EasingType,
    bezier?: [number, number, number, number]
  ) => void;
  removeClipKeyframe: (clipId: string, prop: TrackPath, keyframeId: string) => void;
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

/** true si el proyecto actual tiene cambios que no están en el archivo guardado. */
export function hasUnsavedChanges(state: Pick<EditorState, 'project' | 'savedProject'>): boolean {
  return state.project !== state.savedProject;
}

function pushHistory(state: EditorState, nextProject: TlalneProject) {
  // El primer cambio del gesto ya guardó el estado previo: los demás no gastan pasos.
  if (state.gesture === 'recorded') {
    return { project: nextProject, past: state.past, future: [] };
  }
  const snapshot = cloneProject(state.project);
  setHistoryLabel(snapshot, describeChange(state.project, nextProject));
  const nextPast = [...state.past.slice(-(MAX_HISTORY - 1)), snapshot];
  return {
    project: nextProject,
    past: nextPast,
    future: [],
    ...(state.gesture === 'armed' ? { gesture: 'recorded' as const } : {}),
  };
}

/** Quita la selección de elementos que ya no existen tras deshacer o rehacer. */
function keepValidSelection(state: EditorState, project: TlalneProject) {
  const mask = state.activeMask;
  return {
    activeMask: mask && project.clips.find(c => c.id === mask.clipId)?.effectStack?.some(e => e.id === mask.effectId && e.params.maskShape) ? mask : null,
    selectedClipId: project.clips.some((c) => c.id === state.selectedClipId) ? state.selectedClipId : null,
    selectedOverlayId: (project.overlays ?? []).some((o) => o.id === state.selectedOverlayId)
      ? state.selectedOverlayId
      : null,
  };
}

function roundSec(v: number): number {
  return Math.round(Math.max(0, v) * 1000) / 1000;
}

/** Agrega una pista vacía al final de las de su tipo. */
/** Guarda el resultado de una operación; si no cambia nada, vuelve al estado base del arrastre. */
function commitClips(state: EditorState, base: TlalneProject, clips: TimelineClip[] | null, statusMessage?: string) {
  const next = clips ?? base.clips;
  if (next === state.project.clips) return state;
  return {
    ...pushHistory(state, { ...state.project, clips: next }),
    ...(statusMessage ? { statusMessage } : {}),
  };
}

const LOCKED_MESSAGE = 'La pista está bloqueada: desbloquéala para editar sus clips';

/** Instante del cabezal dentro del clip, para escribir valores animados. */
function atPlayhead(state: EditorState, clip: TimelineClip): At {
  return {
    sec: roundSec(Math.min(clip.durationSec, Math.max(0, state.playheadSec - clip.startSec))),
    tolerance: 0.5 / (state.project.settings.fps || 30),
  };
}

const CROP_SIDES = { cropLeft: 'left', cropTop: 'top', cropRight: 'right', cropBottom: 'bottom' } as const;

/** Escribe el valor fijo de una propiedad animable donde el clip la guarda. */
function withPropValue(clip: TimelineClip, prop: KeyframeableProp, value: number): TimelineClip {
  if (prop === 'volumeDb') return { ...clip, audio: { ...clip.audio, volumeDb: value } };
  if (prop in CROP_SIDES) {
    const side = CROP_SIDES[prop as keyof typeof CROP_SIDES];
    return { ...clip, effects: { ...clip.effects, crop: { ...clip.effects.crop, [side]: value } } };
  }
  return { ...clip, transform: { ...clip.transform, [prop]: value } };
}

const asList = (target: string | string[]): string[] => (Array.isArray(target) ? target : [target]);

const signed = (sec: number): string => `${sec >= 0 ? '+' : ''}${sec.toFixed(2)} s`;

export function getSelectedIds(state: Pick<EditorState, 'project' | 'selectedClipId' | 'selectedClipIds'>): string[] {
  return currentSelection(state.project, state.selectedClipId, state.selectedClipIds);
}

export function makeDefaultClipFields() {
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

const initialProject = createEmptyProject();

export const useEditorStore = create<EditorState>((set, get) => ({
  project: initialProject,
  savedProject: initialProject,
  projectPath: null,
  past: [],
  future: [],
  gesture: 'idle',
  selectedClipId: null,
  selectedClipIds: [],
  clipboard: [],
  selectedOverlayId: null,
  selectedCutId: null,
  sourceAssetId: null,
  sourceInSec: 0,
  sourceOutSec: 0,
  playheadSec: 0,
  isPlaying: false,
  playbackRate: 1,
  tool: 'select',
  snapEnabled: true,
  loopPlayback: false,
  previewScale: 0,
  activeMask: null,
  updateClipInfo: (clipId, patch) =>
    set((state) => pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)) })),
  setActiveMask: (activeMask) => set((state) => {
    if (!activeMask) return { activeMask: null };
    const clip = state.project.clips.find((c) => c.id === activeMask.clipId);
    if (!clip || !clip.effectStack?.some((e) => e.id === activeMask.effectId && e.params.maskShape)) return state;
    if (isClipLocked(state.project, clip)) return { statusMessage: LOCKED_MESSAGE };
    const visible = !clip.disabled && state.project.tracks.find((t) => t.id === clip.trackId)?.visible;
    if (!visible) return { statusMessage: 'Activa el clip y muestra su pista para editar la máscara' };
    const inRange = state.playheadSec >= clip.startSec && state.playheadSec < clip.startSec + clip.durationSec;
    return {
      activeMask, tool: 'select', isPlaying: false,
      selectedClipId: clip.id, selectedClipIds: withLinked(state.project.clips, [clip.id]),
      selectedCutId: null, selectedOverlayId: null,
      playheadSec: inRange ? state.playheadSec : clip.startSec,
    };
  }),
  zoomPxPerSec: 80,
  safeGuide: 'none',
  statusMessage: null,
  meter: null,

  setProjectName: (name) =>
    set((state) => ({ ...pushHistory(state, { ...state.project, name }) })),

  updateSettings: (settings) =>
    set((state) => ({
      ...pushHistory(state, { ...state.project, settings: { ...state.project.settings, ...settings } }),
    })),

  newProject: (name) => {
    const project = createEmptyProject(name);
    set({
      project,
      savedProject: project,
      projectPath: null,
      activeMask: null, selectedClipIds: [], selectedCutId: null, tool: 'select',
      past: [],
      future: [],
      gesture: 'idle',
      selectedClipId: null,
      selectedOverlayId: null,
      sourceAssetId: null,
      playheadSec: 0,
      isPlaying: false,
      playbackRate: 1,
      statusMessage: 'Nuevo proyecto creado',
      meter: null,
    });
  },

  loadProject: (project, opts = {}) => {
    const hydrated: TlalneProject = withGraphicTrack({
      ...project,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(project.subtitleStyle ?? {}) },
      audioMaster: { ...DEFAULT_AUDIO_MASTER, ...(project.audioMaster ?? {}) },
      clips: project.clips.map(cloneClip),
      overlays: (project.overlays ?? []).map((o) => ({ ...o })),
      sequences: project.sequences?.map((s) => withGraphicTrack({ ...s, clips: s.clips.map(cloneClip) })),
    });
    set({
      project: hydrated,
      // Con `dirty` (importado o recuperado) queda pendiente de guardar.
      savedProject: opts.dirty ? project : hydrated,
      projectPath: opts.path ?? null,
      activeMask: null, selectedClipIds: [], selectedCutId: null, tool: 'select',
      past: [],
      future: [],
      gesture: 'idle',
      selectedClipId: null,
      selectedOverlayId: null,
      sourceAssetId: null,
      playheadSec: 0,
      isPlaying: false,
      statusMessage: `Proyecto cargado: ${project.name}`,
      meter: null,
    });
  },

  markSaved: (saved, path) =>
    set((state) => ({ savedProject: saved, projectPath: path === undefined ? state.projectPath : path })),

  serializeProject: () => {
    const clean = cloneProject(get().project);
    clean.assets = clean.assets.map(({ localObjectUrl: _u, waveformPeaks: _p, ...rest }) => rest);
    return JSON.stringify(clean, null, 2);
  },

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      const undone = cloneProject(state.project);
      setHistoryLabel(undone, historyLabel(previous));
      return {
        project: previous,
        past: state.past.slice(0, -1),
        future: [undone, ...state.future.slice(0, MAX_HISTORY - 1)],
        gesture: state.gesture === 'idle' ? 'idle' : 'armed',
        ...keepValidSelection(state, previous),
        statusMessage: 'Deshacer',
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      const before = cloneProject(state.project);
      setHistoryLabel(before, historyLabel(next));
      return {
        project: next,
        past: [...state.past.slice(-(MAX_HISTORY - 1)), before],
        future: state.future.slice(1),
        gesture: state.gesture === 'idle' ? 'idle' : 'armed',
        ...keepValidSelection(state, next),
        statusMessage: 'Rehacer',
      };
    }),

  goToHistory: (step) => {
    const delta = step - get().past.length;
    for (let i = 0; i < Math.abs(delta); i += 1) (delta < 0 ? get().undo : get().redo)();
  },

  beginGesture: () => set((state) => (state.gesture === 'idle' ? { gesture: 'armed' } : state)),
  endGesture: () => set((state) => (state.gesture === 'idle' ? state : { gesture: 'idle' })),

  setSelectedCutId: (selectedCutId) => set({ selectedCutId, selectedClipId: null, selectedClipIds: [], selectedOverlayId: null }),

  setCut: (leftClipId, patch) =>
    set((state) => {
      const { project } = state;
      const left = project.clips.find((c) => c.id === leftClipId);
      const right = left && nextAtCut(project.clips, left);
      if (!left || !right) return state;
      if (isClipLocked(project, left)) return { statusMessage: LOCKED_MESSAGE };
      const now = activeCut(project.clips, left)?.cut ?? { type: 'cross-dissolve' as const, durationSec: transitionDuration(left.kind, project.settings.fps), align: 'center' as const };
      const cutOut = patch ? { ...now, ...patch, nextId: right.id } : undefined;
      return {
        ...pushHistory(state, { ...project, clips: project.clips.map((c) => (c.id === left.id ? { ...c, cutOut } : c)) }),
        selectedCutId: patch ? state.selectedCutId : null,
      };
    }),

  setSelectedClipId: (selectedClipId) =>
    set((state) => ({
      activeMask: state.activeMask?.clipId === selectedClipId ? state.activeMask : null,
      selectedCutId: null,
      selectedClipId,
      selectedClipIds: selectedClipId ? withLinked(state.project.clips, [selectedClipId]) : [],
      selectedOverlayId: selectedClipId ? null : state.selectedOverlayId,
    })),

  setSelection: (clipIds, primaryId) =>
    set((state) => {
      const ids = withLinked(state.project.clips, clipIds);
      return {
        activeMask: null,
        selectedClipIds: ids,
        selectedClipId: primaryId && ids.includes(primaryId) ? primaryId : ids[0] ?? null,
        selectedOverlayId: ids.length > 0 ? null : state.selectedOverlayId,
        selectedCutId: null,
      };
    }),

  toggleClipSelection: (clipId) => {
    const current = getSelectedIds(get());
    const group = withLinked(get().project.clips, [clipId]);
    if (current.includes(clipId)) {
      get().setSelection(current.filter((id) => !group.includes(id)), get().selectedClipId ?? undefined);
    } else {
      get().setSelection([...current, ...group], clipId);
    }
  },

  selectAllClips: () => {
    const { project, setSelection } = get();
    setSelection(project.clips.filter((c) => !isClipLocked(project, c)).map((c) => c.id));
  },

  selectClipsFrom: (fromSec, back = false) => {
    const { project, setSelection } = get();
    setSelection(project.clips.filter((c) => (back ? c.startSec <= fromSec + 0.01 : c.startSec >= fromSec - 0.01) && !isClipLocked(project, c)).map((c) => c.id));
  },

  copySelection: () =>
    set((state) => {
      const ids = new Set(getSelectedIds(state));
      const clips = state.project.clips.filter((c) => ids.has(c.id));
      if (clips.length === 0) return state;
      return { clipboard: clips.map(cloneClip), statusMessage: `Copiado: ${clips.length} clip(s)` };
    }),

  cutSelection: () => {
    const editable = editableIds(get().project, getSelectedIds(get()));
    if (editable.length === 0) return;
    set((state) => ({ clipboard: state.project.clips.filter((c) => editable.includes(c.id)).map(cloneClip) }));
    get().deleteClip(editable);
    set({ statusMessage: `Cortado: ${editable.length} clip(s)` });
  },

  pasteAtPlayhead: (insert = false) =>
    set((state) => {
      const { project, clipboard, playheadSec } = state;
      if (clipboard.length === 0) return state;
      const usable = clipboard.flatMap((c) => {
        const asset = project.assets.find((a) => a.id === c.assetId);
        if (!c.adjustment && !asset) return [];
        if (asset?.sequenceId && containsSequence(project, asset.sequenceId, activeSequenceId(project))) return [];
        const kind = c.kind === 'audio' ? 'audio' : 'video';
        const sameKind = clipboard.filter((other) => (other.kind === 'audio') === (kind === 'audio'));
        const together = sameKind.every((other) => other.trackId === c.trackId);
        const track =
          (together && project.tracks.find((t) => t.target && t.kind === kind && !t.locked)) ||
          project.tracks.find((t) => t.id === c.trackId && t.kind === kind) || project.tracks.find((t) => t.kind === kind);
        return track && !track.locked ? [{ ...c, trackId: track.id }] : [];
      });
      if (usable.length === 0) return { statusMessage: 'No se pudo pegar: la pista está bloqueada o falta el medio' };
      const origin = Math.min(...usable.map((c) => c.startSec));
      const pasted = copyClips(usable, playheadSec - origin, makeId);
      const length = Math.max(...pasted.map(clipEnd)) - playheadSec;
      const base = insert ? insertGap(project, pasted.map((c) => c.trackId), playheadSec, length, makeId) : project.clips;
      return {
        ...pushHistory(state, { ...project, clips: placeClips(base, pasted, makeId) }),
        selectedClipId: pasted[0].id,
        selectedClipIds: pasted.map((c) => c.id),
        selectedOverlayId: null,
        playheadSec: Math.max(...pasted.map(clipEnd)),
        statusMessage: `Pegado: ${pasted.length} clip(s)`,
      };
    }),

  setSelectedOverlayId: (selectedOverlayId) => set({ selectedOverlayId, selectedCutId: null, selectedClipId: selectedOverlayId ? null : get().selectedClipId }),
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
  setTool: (tool) => set((state) => {
    if (tool !== 'object-mask') return { tool, activeMask: null };
    const clip = state.project.clips.find((c) => c.id === state.selectedClipId);
    const seek = clip && (state.playheadSec < clip.startSec || state.playheadSec >= clipEnd(clip));
    return { tool, activeMask: null, isPlaying: false, playheadSec: seek ? clip.startSec : state.playheadSec };
  }),
  toggleLoop: () => set((s) => ({ loopPlayback: !s.loopPlayback })),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  setZoomPxPerSec: (px) => set({ zoomPxPerSec: Math.min(320, Math.max(1, px)) }),
  setSafeGuide: (safeGuide) => set({ safeGuide }),
  setStatusMessage: (statusMessage) => set({ statusMessage }),

  importAsset: (asset) =>
    set((state) => ({
      ...pushHistory(state, { ...state.project, assets: [...state.project.assets, asset] }),
      statusMessage: `Importado: ${asset.name}`,
    })),

  updateAssetWaveform: (assetId, peaks) =>
    set((state) => {
      const project = {
        ...state.project,
        assets: state.project.assets.map((a) => (a.id === assetId ? { ...a, waveformPeaks: peaks } : a)),
      };
      // La forma de onda no se guarda en el archivo: por sí sola no cuenta como cambio pendiente.
      return { project, savedProject: hasUnsavedChanges(state) ? state.savedProject : project };
    }),

  // Es una preferencia de vista: se guarda con el proyecto, pero no gasta pasos de deshacer.
  setTrackHeight: (trackId, height) =>
    set((state) => ({
      project: {
        ...state.project,
        tracks: state.project.tracks.map((t) =>
          trackId === null || t.id === trackId ? { ...t, height: height === undefined ? undefined : Math.round(Math.min(220, Math.max(28, height))) } : t
        ),
      },
    })),

  addTrack: (kind) =>
    set((state) => {
      const { tracks: nextTracks, track: newTrack } = withNewTrack(state.project.tracks, kind);
      return {
        ...pushHistory(state, { ...state.project, tracks: nextTracks }),
        statusMessage: `Pista ${newTrack.name} añadida`,
      };
    }),

  setTargetTrack: (trackId) =>
    set((state) => {
      const picked = state.project.tracks.find((t) => t.id === trackId);
      if (!picked) return state;
      const tracks = state.project.tracks.map((t) => (t.kind === picked.kind ? { ...t, target: t.id === trackId && !picked.target ? true : undefined } : t));
      return { project: { ...state.project, tracks } };
    }),

  applyGain: (changes) =>
    set((state) => {
      const deltas = new Map(changes.map((c) => [c.id, c.deltaDb]));
      const free = new Set(editableIds(state.project, [...deltas.keys()]).filter((id) => deltas.has(id)));
      if (free.size === 0) return { statusMessage: LOCKED_MESSAGE };
      return {
        ...pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (free.has(c.id) ? withGain(c, deltas.get(c.id)!) : c)) }),
        statusMessage: `Ganancia aplicada a ${free.size} clip(s)`,
      };
    }),

  setPreviewScale: (previewScale) => set({ previewScale }),

  setTrackMix: (trackId, patch) =>
    set((state) => pushHistory(state, { ...state.project, tracks: state.project.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) })),

  moveTrack: (trackId, dir) =>
    set((state) => {
      const tracks = moveTrack(state.project.tracks, trackId, dir);
      return tracks ? pushHistory(state, { ...state.project, tracks }) : { statusMessage: dir > 0 ? 'La pista ya está arriba de todas' : 'La pista ya está debajo de todas' };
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

  createBin: (parentId, itemIds = []) => {
    const id = makeId('bin');
    set((state) => {
      const bins = projectBins(state.project);
      const name = `Carpeta ${String(bins.length + 1).padStart(2, '0')}`;
      return pushHistory(state, moveToBin({ ...state.project, bins: [...bins, { id, name, parentId }] }, itemIds, id));
    });
    return id;
  },

  moveToBin: (itemIds, target) => set((state) => pushHistory(state, moveToBin(state.project, itemIds, target))),

  renameItem: (id, name) =>
    set((state) => {
      const rename = <T extends { id: string; name: string }>(item: T): T => (item.id === id ? { ...item, name } : item);
      return pushHistory(state, { ...state.project, bins: projectBins(state.project).map(rename), assets: state.project.assets.map(rename) });
    }),

  removeItems: (ids) =>
    set((state) => {
      const result = removeItems(state.project, ids);
      if ('error' in result) return { statusMessage: result.error };
      return {
        ...pushHistory(state, result.project),
        selectedClipId: null, selectedClipIds: [], selectedCutId: null,
        ...(result.project.assets.some((a) => a.id === state.sourceAssetId) ? {} : { sourceAssetId: null }),
        statusMessage: `Eliminado del proyecto${result.clips > 0 ? ` con ${result.clips} clip(s)` : ''}`,
      };
    }),

  openSequence: (sequenceId) =>
    set((state) => {
      if (sequenceId === activeSequenceId(state.project)) return state;
      const next = switchSequence(state.project, sequenceId, state.playheadSec);
      if (!next) return { statusMessage: 'Esa secuencia ya no existe' };
      return {
        ...next, isPlaying: false, selectedClipId: null, selectedClipIds: [], selectedOverlayId: null, selectedCutId: null, activeMask: null,
        statusMessage: `Secuencia abierta: ${next.project.assets.find((a) => a.id === sequenceId)?.name ?? ''}`,
      };
    }),

  createSequence: () => {
    const id = makeId('seq');
    set((state) => {
      const count = Math.max(1, state.project.assets.filter((a) => a.sequenceId).length) + 1;
      const content = { tracks: createInitialTracks(), clips: [], subtitleCues: [], overlays: [] };
      return pushHistory(state, addSequence(state.project, id, `Secuencia ${String(count).padStart(2, '0')}`, content));
    });
    get().openSequence(id);
  },

  nestSelection: () =>
    set((state) => {
      const ids = editableIds(state.project, getSelectedIds(state));
      if (ids.length === 0) return { statusMessage: 'Selecciona los clips que quieres anidar' };
      const count = state.project.assets.filter((a) => a.name.startsWith('Secuencia anidada')).length + 1;
      const name = `Secuencia anidada ${String(count).padStart(2, '0')}`;
      const next = nestClips(state.project, ids, name, makeId, makeDefaultClipFields);
      if (!next) return { statusMessage: 'Hay un clip sin seleccionar en medio: selecciónalo también o muévelo para anidar' };
      return {
        ...pushHistory(state, next.project),
        selectedClipIds: next.clipIds, selectedClipId: next.clipIds[0], selectedOverlayId: null,
        statusMessage: `${name}: doble clic para abrirla`,
      };
    }),

  addAdjustmentLayer: () =>
    set((state) => {
      const { project, playheadSec } = state;
      const picked = project.clips.filter((c) => getSelectedIds(state).includes(c.id) && c.kind !== 'audio');
      const start = picked.length ? Math.min(...picked.map((c) => c.startSec)) : roundSec(playheadSec);
      const end = picked.length ? Math.max(...picked.map((c) => c.startSec + c.durationSec)) : start + 5;
      const orders = new Map(project.tracks.filter((t) => t.kind === 'video').map((t) => [t.id, t.order]));
      const highest = project.clips
        .filter((c) => orders.has(c.trackId) && c.startSec < end && c.startSec + c.durationSec > start)
        .reduce((m, c) => Math.max(m, orders.get(c.trackId)!), 0);
      const free = project.tracks.filter((t) => t.kind === 'video' && !t.locked && t.order > highest).sort((a, b) => a.order - b.order)[0];
      const { tracks, track } = free ? { tracks: project.tracks, track: free } : withNewTrack(project.tracks, 'video');
      const clip: TimelineClip = {
        ...makeDefaultClipFields(),
        id: makeId('clip_v'),
        assetId: '',
        trackId: track.id,
        kind: 'image',
        name: 'Capa de ajuste',
        adjustment: true,
        labelColor: '#FF66CC',
        startSec: start,
        durationSec: roundSec(end - start),
        sourceInSec: 0,
        sourceOutSec: roundSec(end - start),
        linkedClipId: null,
        speed: 1,
      };
      return {
        ...pushHistory(state, { ...project, tracks, clips: [...project.clips, clip] }),
        selectedClipId: clip.id,
        selectedClipIds: [clip.id],
        selectedOverlayId: null,
        statusMessage: `Capa de ajuste en ${track.name}: sus efectos cambian todo lo que hay debajo`,
      };
    }),

  insertClipRange: (assetId, opts = {}) =>
    set((state) => {
      const asset = state.project.assets.find((a) => a.id === assetId);
      if (!asset) return state;

      if (asset.sequenceId && containsSequence(state.project, asset.sequenceId, activeSequenceId(state.project))) {
        return { statusMessage: 'Una secuencia no puede contenerse a sí misma' };
      }

      const mode = opts.mode ?? 'both';
      const pickTrack = (kind: 'video' | 'audio', fallbackId: string) => {
        const open = state.project.tracks.filter((t) => t.kind === kind && !t.locked);
        return open.find((t) => t.id === opts.trackId) || open.find((t) => t.target) || open.find((t) => t.id === fallbackId) || open[0];
      };
      const defaultVideoTrack = pickTrack('video', 'v1');
      const defaultAudioTrack = pickTrack('audio', 'a1');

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
        const start = roundSec(
          opts.startSec ??
            Math.max(trackEnd(defaultVideoTrack.id), wantAudio && defaultAudioTrack ? trackEnd(defaultAudioTrack.id) : 0)
        );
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

      if (newClips.length === 0) return { statusMessage: LOCKED_MESSAGE };

      const base = opts.insert
        ? insertGap(state.project, newClips.map((c) => c.trackId), newClips[0].startSec, duration, makeId)
        : state.project.clips;
      return {
        ...pushHistory(state, { ...state.project, clips: placeClips(base, newClips, makeId) }),
        selectedClipId: selectedId,
        selectedClipIds: newClips.map((c) => c.id),
        selectedOverlayId: null,
        statusMessage: `Insertado en timeline: ${asset.name}`,
      };
    }),

  duplicateClips: (clipIds) =>
    set((state) => {
      const ids = new Set(editableIds(state.project, clipIds));
      const originals = state.project.clips.filter((c) => ids.has(c.id));
      if (originals.length === 0) return state;
      const start = Math.min(...originals.map((c) => c.startSec));
      const end = Math.max(...originals.map(clipEnd));
      const copies = copyClips(originals, end - start, makeId);
      const spaced = openSpace(state.project, copies.map((c) => c.trackId), end, end - start);
      const primary = copies[Math.max(0, originals.findIndex((c) => c.id === state.selectedClipId))];
      return {
        ...pushHistory(state, { ...state.project, clips: placeClips(spaced, copies, makeId) }),
        selectedClipId: primary.id,
        selectedClipIds: copies.map((c) => c.id),
        statusMessage: `Duplicado: ${copies.length} clip(s)`,
      };
    }),

  duplicateClip: (clipId) => get().duplicateClips([clipId]),

  moveSelection: (clipIds, deltaSec, trackOffset, grabbedKind, base) =>
    set((state) => {
      const from = base ?? state.project;
      return commitClips(state, from, moveClips(from, clipIds, deltaSec, trackOffset, grabbedKind, makeId));
    }),

  moveClip: (clipId, newStartSec, newTrackId) => {
    const { project, moveSelection } = get();
    const target = project.clips.find((c) => c.id === clipId);
    if (!target) return;
    const lanes = project.tracks.filter((t) => t.kind === (target.kind === 'audio' ? 'audio' : 'video'));
    const fromLane = lanes.findIndex((t) => t.id === target.trackId);
    const toLane = lanes.findIndex((t) => t.id === newTrackId);
    moveSelection([clipId], Math.max(0, newStartSec) - target.startSec, toLane < 0 ? 0 : toLane - fromLane, target.kind);
  },

  trimClipStart: (clipId, newStartSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const target = from.clips.find((c) => c.id === clipId);
      if (!target) return state;
      return commitClips(state, from, trimClips(from, clipId, 'start', newStartSec - target.startSec));
    }),

  trimClipEnd: (clipId, newEndSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const target = from.clips.find((c) => c.id === clipId);
      if (!target) return state;
      return commitClips(state, from, trimClips(from, clipId, 'end', newEndSec - clipEnd(target)));
    }),

  rippleTrimClip: (clipId, edge, deltaSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const clips = rippleTrim(from, clipId, edge, deltaSec);
      const change = clips
        ? clips.find((c) => c.id === clipId)!.durationSec - from.clips.find((c) => c.id === clipId)!.durationSec
        : 0;
      return commitClips(state, from, clips, `Ripple: ${signed(change)} de duración`);
    }),

  rippleTrimToPlayhead: (edge) => {
    const { project, playheadSec, rippleTrimClip } = get();
    const clip = clipAtPlayhead(project, playheadSec, getSelectedIds(get()));
    if (!clip) {
      set({ statusMessage: 'No hay un clip editable bajo el cabezal' });
      return;
    }
    const start = clip.startSec;
    rippleTrimClip(clip.id, edge, edge === 'start' ? playheadSec - start : playheadSec - clipEnd(clip));
    if (edge === 'start') set({ playheadSec: start });
  },

  goToEdit: (dir) =>
    set((state) => {
      const points = editPoints(state.project);
      const now = state.playheadSec;
      const next = dir > 0 ? points.find((p) => p > now + 0.002) : points.filter((p) => p < now - 0.002).pop();
      return next === undefined ? state : { playheadSec: next };
    }),

  slideClipBy: (clipId, deltaSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const clips = slideClip(from, clipId, deltaSec);
      const at = (list: TimelineClip[]) => list.find((c) => c.id === clipId)?.startSec ?? 0;
      return commitClips(state, from, clips, `Slide: ${signed(clips ? at(clips) - at(from.clips) : 0)}`);
    }),

  extendToPlayhead: () => {
    const { project, playheadSec, selectedClipId, trimClipStart, trimClipEnd } = get();
    const clip = project.clips.find((c) => c.id === selectedClipId);
    if (!clip) set({ statusMessage: 'Selecciona el clip que quieres ampliar hasta el cabezal' });
    else if (playheadSec < clip.startSec + clip.durationSec / 2) trimClipStart(clip.id, playheadSec);
    else trimClipEnd(clip.id, playheadSec);
  },

  // La entrada y la salida se guardan con el proyecto, pero no gastan pasos de deshacer.
  setSequenceRange: (range) =>
    set((state) => {
      const next = { inSec: state.project.inSec ?? null, outSec: state.project.outSec ?? null, ...range };
      if (next.inSec !== null) next.inSec = roundSec(next.inSec);
      if (next.outSec !== null) next.outSec = roundSec(next.outSec);
      // Marcar un extremo más allá del otro borra el otro, como en Premiere.
      if (next.inSec !== null && next.outSec !== null && next.outSec - next.inSec < MIN_CLIP_SEC) {
        if (range.inSec != null) next.outSec = null;
        else next.inSec = null;
      }
      return { project: { ...state.project, ...next } };
    }),

  markSelection: () => {
    const { project, playheadSec, setSequenceRange } = get();
    const ids = getSelectedIds(get());
    const under = clipAtPlayhead(project, playheadSec);
    const clips = ids.length > 0 ? project.clips.filter((c) => ids.includes(c.id)) : under ? [under] : [];
    if (clips.length === 0) set({ statusMessage: 'Selecciona un clip o coloca el cabezal sobre uno' });
    else setSequenceRange({ inSec: Math.min(...clips.map((c) => c.startSec)), outSec: Math.max(...clips.map(clipEnd)) });
  },

  removeSequenceRange: (close) =>
    set((state) => {
      const { project } = state;
      const range = sequenceRange(project, getProjectDuration(project.clips, project.subtitleCues, project.overlays));
      if (!range) return { statusMessage: 'Marca primero una entrada (I) y una salida (O)' };
      const next = (close ? extractRange : liftRange)(project, range, makeId);
      return {
        ...pushHistory(state, { ...next, inSec: null, outSec: null }),
        selectedClipId: null,
        selectedClipIds: [],
        playheadSec: range.inSec,
        statusMessage: close ? 'Rango extraído: el hueco se cerró' : 'Rango levantado: queda el hueco',
      };
    }),

  addMarker: () =>
    set((state) => {
      const markers = state.project.markers ?? [];
      const timeSec = roundSec(state.playheadSec);
      if (markers.some((m) => Math.abs(m.timeSec - timeSec) < 0.01)) return { statusMessage: 'Ya hay un marcador aquí' };
      const marker: SequenceMarker = { id: makeId('mk'), timeSec, name: '', color: MARKER_COLORS[0] };
      const next = [...markers, marker].sort((a, b) => a.timeSec - b.timeSec);
      return { ...pushHistory(state, { ...state.project, markers: next }), statusMessage: 'Marcador agregado: doble clic para ponerle nombre' };
    }),

  updateMarker: (markerId, patch) =>
    set((state) => {
      const markers = (state.project.markers ?? [])
        .map((m) => (m.id === markerId ? { ...m, ...patch, timeSec: roundSec(patch.timeSec ?? m.timeSec) } : m))
        .sort((a, b) => a.timeSec - b.timeSec);
      return pushHistory(state, { ...state.project, markers });
    }),

  deleteMarker: (markerId) =>
    set((state) => pushHistory(state, { ...state.project, markers: (state.project.markers ?? []).filter((m) => m.id !== markerId) })),

  goToMarker: (dir) =>
    set((state) => {
      const marker = nextMarker(state.project.markers ?? [], state.playheadSec, dir);
      return marker ? { playheadSec: marker.timeSec, statusMessage: marker.name || 'Marcador sin nombre' } : state;
    }),

  toggleClipsEnabled: (clipIds) =>
    set((state) => {
      const ids = new Set(editableIds(state.project, clipIds));
      if (ids.size === 0) return state;
      const disable = state.project.clips.some((c) => ids.has(c.id) && !c.disabled);
      const clips = state.project.clips.map((c) => (ids.has(c.id) ? { ...c, disabled: disable } : c));
      return { ...pushHistory(state, { ...state.project, clips }), statusMessage: disable ? 'Clip deshabilitado' : 'Clip habilitado' };
    }),

  toggleLink: (clipIds) => {
    const { project, unlinkClip, setSelection } = get();
    const chosen = project.clips.filter((c) => clipIds.includes(c.id));
    if (chosen.some((c) => c.linkedClipId)) {
      unlinkClip(clipIds);
      return;
    }
    const visual = chosen.filter((c) => c.kind !== 'audio');
    const audio = chosen.filter((c) => c.kind === 'audio');
    if (visual.length !== 1 || audio.length !== 1) {
      set({ statusMessage: 'Para vincular, selecciona un clip de video y uno de audio' });
      return;
    }
    const pair = new Map([[visual[0].id, audio[0].id], [audio[0].id, visual[0].id]]);
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => (pair.has(c.id) ? { ...c, linkedClipId: pair.get(c.id)! } : c)),
      }),
      statusMessage: 'Audio y video vinculados',
    }));
    setSelection([visual[0].id], visual[0].id);
  },

  pasteAttributes: () =>
    set((state) => {
      const { project, clipboard } = state;
      const from = { visual: clipboard.find((c) => c.kind !== 'audio'), audio: clipboard.find((c) => c.kind === 'audio') };
      const ids = new Set(editableIds(project, getSelectedIds(state)));
      let count = 0;
      const clips = project.clips.map((c) => {
        const source = c.kind === 'audio' ? from.audio : from.visual;
        if (!ids.has(c.id) || !source) return c;
        count += 1;
        const { transform, effects, color, audio, keyframes, effectStack } = cloneClip(source);
        return c.kind === 'audio' ? { ...c, audio, keyframes } : { ...c, transform, effects, color, keyframes, effectStack };
      });
      if (count === 0) return { statusMessage: 'Copia un clip (Ctrl+C) y selecciona a cuáles pasarles sus atributos' };
      return { ...pushHistory(state, { ...project, clips }), statusMessage: `Atributos pegados en ${count} clip(s)` };
    }),

  removeAttributes: (clipIds) =>
    set((state) => {
      const ids = new Set(editableIds(state.project, clipIds));
      if (ids.size === 0) return state;
      const clips = state.project.clips.map((c) => (ids.has(c.id) ? { ...c, ...makeDefaultClipFields(), effectStack: undefined, matting: c.matting, reversed: c.reversed, freezeFrameSec: c.freezeFrameSec } : c));
      return { ...pushHistory(state, { ...state.project, clips }), statusMessage: 'Atributos eliminados: movimiento, efectos, color y audio originales' };
    }),

  renameTrack: (trackId, name) =>
    set((state) => {
      const clean = name.trim().slice(0, 40);
      if (!clean) return state;
      return pushHistory(state, { ...state.project, tracks: state.project.tracks.map((t) => (t.id === trackId ? { ...t, name: clean } : t)) });
    }),

  deleteTrack: (trackId) =>
    set((state) => {
      const track = state.project.tracks.find((t) => t.id === trackId);
      if (!track) return state;
      if (track.locked) return { statusMessage: LOCKED_MESSAGE };
      if (state.project.tracks.filter((t) => t.kind === track.kind).length === 1) return { statusMessage: 'Debe quedar al menos una pista de cada tipo' };
      const gone = new Set(state.project.clips.filter((c) => c.trackId === trackId).map((c) => c.id));
      return {
        ...pushHistory(state, {
          ...state.project,
          tracks: state.project.tracks.filter((t) => t.id !== trackId),
          overlays: (state.project.overlays ?? []).filter((o) => o.trackId !== trackId),
          clips: state.project.clips
            .filter((c) => !gone.has(c.id))
            .map((c) => (c.linkedClipId && gone.has(c.linkedClipId) ? { ...c, linkedClipId: null } : c)),
          subtitleCues: state.project.subtitleCues.filter((cue) => cue.trackId !== trackId),
        }),
        selectedClipId: null,
        selectedClipIds: [],
        statusMessage: `Pista ${track.name} eliminada${gone.size > 0 ? ` con ${gone.size} clip(s)` : ''}`,
      };
    }),

  rollingTrimClip: (clipId, edge, deltaSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const clips = rollingTrim(from, clipId, edge, deltaSec);
      const change = clips
        ? clips.find((c) => c.id === clipId)!.durationSec - from.clips.find((c) => c.id === clipId)!.durationSec
        : 0;
      return commitClips(state, from, clips, `Rolling: corte movido ${signed(edge === 'end' ? change : -change)}`);
    }),

  slipClipBy: (clipId, deltaSec, base) =>
    set((state) => {
      const from = base ?? state.project;
      const clips = slipClip(from, clipId, deltaSec);
      const inSec = (clips ?? from.clips).find((c) => c.id === clipId)?.sourceInSec ?? 0;
      return commitClips(state, from, clips, `Slip: el material empieza en ${inSec.toFixed(2)} s`);
    }),

  splitClipAtTime: (timeSec, target) =>
    set((state) => {
      const cutTime = roundSec(timeSec);
      const idsToCut = new Set<string>();

      const targetIds = target === undefined ? null : asList(target);
      const candidates = targetIds
        ? state.project.clips.filter((c) => targetIds.includes(c.id))
        : state.project.clips.filter(
            (c) => cutTime > c.startSec + MIN_CLIP_SEC && cutTime < c.startSec + c.durationSec - MIN_CLIP_SEC
          );

      for (const c of candidates) {
        if (cutTime <= c.startSec + MIN_CLIP_SEC || cutTime >= c.startSec + c.durationSec - MIN_CLIP_SEC) continue;
        // La pareja solo se corta si el punto también cae dentro de ella.
        for (const id of editableIds(state.project, [c.id])) {
          const part = state.project.clips.find((x) => x.id === id)!;
          if (cutTime >= part.startSec + MIN_CLIP_SEC && cutTime <= clipEnd(part) - MIN_CLIP_SEC) idsToCut.add(id);
        }
      }

      if (idsToCut.size === 0) return state;

      const nextClips = splitClips(state.project.clips, idsToCut, cutTime, makeId);
      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        statusMessage: `Corte realizado en ${cutTime.toFixed(2)} s`,
      };
    }),

  unlinkClip: (target) =>
    set((state) => {
      const ids = new Set(
        withLinked(state.project.clips, asList(target)).filter(
          (id) => state.project.clips.find((c) => c.id === id)?.linkedClipId
        )
      );
      if (ids.size === 0) return state;
      const nextClips = state.project.clips.map((c) => (ids.has(c.id) ? { ...c, linkedClipId: null } : c));
      return {
        ...pushHistory(state, { ...state.project, clips: nextClips }),
        selectedClipIds: state.selectedClipId ? [state.selectedClipId] : [],
        statusMessage: 'Audio y video desvinculados: ya puedes moverlos independientemente',
      };
    }),

  deleteClip: (target) =>
    set((state) => {
      const clips = deleteClips(state.project, asList(target));
      if (!clips) return { statusMessage: LOCKED_MESSAGE };
      const removed = state.project.clips.length - clips.length;
      const keepsPrimary = clips.some((c) => c.id === state.selectedClipId);
      return {
        ...pushHistory(state, { ...state.project, clips }),
        selectedClipId: keepsPrimary ? state.selectedClipId : null,
        statusMessage: removed > 2 ? `${removed} clips eliminados` : 'Clip eliminado',
      };
    }),

  rippleDeleteClip: (target) =>
    set((state) => {
      const result = rippleDeleteClips(state.project, asList(target));
      if (!result) return { statusMessage: LOCKED_MESSAGE };
      return {
        ...pushHistory(state, { ...state.project, clips: result.clips }),
        selectedClipId: null,
        selectedClipIds: [],
        statusMessage:
          result.closed > 0
            ? 'Borrado ripple aplicado'
            : 'Clip borrado; el hueco sigue abierto porque hay otro clip vinculado en ese tramo',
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

  setTransformAtPlayhead: (clipId, patch) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      const localSec = roundSec(Math.min(target.durationSec, Math.max(0, state.playheadSec - target.startSec)));
      const halfFrame = 0.5 / (state.project.settings.fps || 30);
      let base = target;
      const keyframes = { ...target.keyframes };
      for (const [key, value] of Object.entries(patch) as [KeyframeableProp, number][]) {
        if (value == null) continue;
        const track = keyframes[key];
        if (track && track.length > 0) keyframes[key] = setKeyframeValue(track, localSec, value, halfFrame, makeId);
        else base = withPropValue(base, key, value);
      }
      const clips = state.project.clips.map((c) => (c.id === clipId ? { ...base, keyframes } : c));
      return pushHistory(state, { ...state.project, clips });
    }),

  toggleAnimation: (clipId, prop) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      const timeSec = roundSec(Math.min(target.durationSec, Math.max(0, state.playheadSec - target.startSec)));
      const value = evaluateClipStateAtTime(target, timeSec)[prop];
      const animated = (target.keyframes[prop]?.length ?? 0) > 0;
      const next: TimelineClip = {
        ...target,
        keyframes: { ...target.keyframes, [prop]: animated ? [] : [{ id: makeId('kf'), timeSec, value, easing: 'linear' }] },
      };
      return pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (c.id === clipId ? withPropValue(next, prop, value) : c)) });
    }),

  setUniformScale: (clipId, uniform) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      const { scaleY } = evaluateClipStateAtTime(target, Math.max(0, state.playheadSec - target.startSec));
      const next = {
        ...target,
        transform: { ...target.transform, scaleY: uniform ? null : scaleY },
        // Si el ancho ya está animado, el alto empieza con la misma animación.
        keyframes: { ...target.keyframes, scaleY: uniform ? [] : (target.keyframes.scale ?? []).map((k) => ({ ...k, id: makeId('kf') })) },
      };
      return pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (c.id === clipId ? next : c)) });
    }),

  updateKeyframe: (clipId, prop, keyframeId, patch) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      const track = target && trackAt(target, prop);
      const current = track?.find((k) => k.id === keyframeId);
      if (!target || !track || !current) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      const changed = { ...current, ...patch };
      changed.timeSec = roundSec(Math.min(target.durationSec, changed.timeSec));
      // Dos keyframes no pueden quedar en el mismo instante: el que se mueve se detiene antes de encimarse.
      if (track.some((k) => k !== current && Math.abs(k.timeSec - changed.timeSec) < 0.01)) return state;
      const next = track.map((k) => (k === current ? changed : k)).sort((a, b) => a.timeSec - b.timeSec);
      const clips = state.project.clips.map((c) => (c.id === clipId ? withTrack(c, prop, next) : c));
      return pushHistory(state, { ...state.project, clips });
    }),

  editEffects: (clipId, change, statusMessage) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      const next = change(target, atPlayhead(state, target), makeId);
      if (next === target) return state;
      const mask = state.activeMask;
      const removed = mask?.clipId === clipId && !next.effectStack?.some((e) => e.id === mask.effectId && e.params.maskShape);
      return { ...pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (c === target ? next : c)) }), ...(removed ? { activeMask: null } : {}), ...(statusMessage ? { statusMessage } : {}) };
    }),

  patchClipEffects: (clipId, patch) =>
    set((state) => {
      const target = state.project.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
      return pushHistory(state, { ...state.project, clips: state.project.clips.map((c) => (c.id === clipId ? syncStack(c, patchClip(c, patch), atPlayhead(state, c), makeId) : c)) });
    }),

  applyCatalogEffect: (itemId, clipIds, edge) => {
    const item = EFFECT_CATALOG.find((i) => i.id === itemId);
    if (!item) return;
    if (item.action.type === 'text') {
      const state = get();
      const ids = clipIds ?? getSelectedIds(state);
      const target = state.project.clips.find(c => c.kind !== 'audio' && ids.includes(c.id));
      state.addOverlayFromTemplate('text', target?.startSec);
      return;
    }
    let newMask: EditorState['activeMask'] = null;
    set((state) => {
      const { project, playheadSec } = state;
      // Un efecto de audio sobre un video se aplica a su audio vinculado, y al revés.
      const ids = new Set(withLinked(project.clips, clipIds ?? getSelectedIds(state)));
      if (ids.size === 0) return { statusMessage: 'Selecciona un clip o arrastra el efecto hasta él' };
      const { action } = item;
      if (action.type === 'meter') {
        const sound = project.clips.find(c => c.kind === 'audio' && ids.has(c.id));
        if (!sound || project.assets.find(a => a.id === sound.assetId)?.sequenceId) {
          return { statusMessage: 'Selecciona un clip de audio dentro de su secuencia de origen' };
        }
        return { meter: { clipId: sound.id, radar: action.radar } };
      }
      if (action.type === 'transition' || action.type === 'fade') {
        // Entre dos clips pegados la transición es del corte; en un extremo libre, del clip.
        const cuts = new Map<string, CutTransition>();
        const clean = new Map<string, 'in' | 'out'>();
        const single: string[] = [];
        let short = false;
        for (const c of project.clips) {
          if (!ids.has(c.id) || (c.kind === 'audio') !== (item.media === 'audio')) continue;
          const side = edge ?? (playheadSec < c.startSec + c.durationSec / 2 ? 'in' : 'out');
          const left = side === 'out' ? c : project.clips.find((o) => nextAtCut(project.clips, o)?.id === c.id);
          const right = left && nextAtCut(project.clips, left);
          if (!left || !right || isClipLocked(project, c)) {
            single.push(c.id);
            continue;
          }
          const cut: CutTransition = {
            type: action.type === 'transition' ? action.transition : 'cross-dissolve',
            durationSec: activeCut(project.clips, left)?.cut.durationSec ?? transitionDuration(left.kind, project.settings.fps),
            align: activeCut(project.clips, left)?.cut.align ?? 'center',
            nextId: right.id,
            ...(action.type === 'fade' ? { curve: action.curve } : {}),
          };
          cuts.set(left.id, cut);
          clean.set(right.id, 'in');
          if (action.type === 'transition' && cut.type !== 'dip-to-black') short ||= missingMedia(left, right, cut, project.assets) > 0.02;
        }
        if (cuts.size > 0) {
          const clips = project.clips.map((c) => {
            const next = cuts.has(c.id) ? { ...withoutInnerFades(c, false, true), cutOut: cuts.get(c.id) } : c;
            return clean.has(c.id) ? withoutInnerFades(next, true, false) : next;
          });
          return {
            ...pushHistory(state, { ...project, clips }),
            selectedCutId: [...cuts.keys()][0],
            selectedClipId: null,
            selectedClipIds: [],
            selectedOverlayId: null,
            statusMessage: `${item.name} centrada en el corte${short ? ': falta material y se repite el fotograma del borde' : ''}${single.length ? '. En los extremos libres aplícala por separado' : ''}`,
          };
        }
      }
      let applied = 0;
      let locked = false;
      let nested = false;
      const clips = project.clips.map((c) => {
        if (!ids.has(c.id) || (c.kind === 'audio') !== (item.media === 'audio')) return c;
        if (isClipLocked(project, c)) {
          locked = true;
          return c;
        }
        if (action.type === 'effect' && c.kind === 'audio' && project.assets.find((a) => a.id === c.assetId)?.sequenceId) {
          nested = true;
          return c;
        }
        // Sin borde indicado, la transición va en el extremo más cercano al cabezal.
        const side = edge ?? (playheadSec < c.startSec + c.durationSec / 2 ? 'in' : 'out');
        const next = applyCatalogItem(c, item, side, {
          at: atPlayhead(state, c),
          asset: project.assets.find((a) => a.id === c.assetId),
          frame: project.settings,
          makeId,
          animate: (target, preset) => ({ ...target, keyframes: { ...target.keyframes, ...buildAnimationPreset(target, preset) } }),
        });
        if (!next) return c;
        applied += 1;
        if (item.id === 'opacity-mask') {
          const effect = next.effectStack?.at(-1);
          newMask = applied === 1 && effect ? { clipId: next.id, effectId: effect.id } : null;
        }
        return next;
      });
      if (applied === 0) {
        if (action.type === 'frame' && !locked) return { statusMessage: 'Sitúa el cabezal sobre un clip visible y espera a que se muestre su imagen' };
        if (nested) return { statusMessage: 'En una secuencia anidada, aplica el efecto de audio a los clips de adentro' };
        return { statusMessage: locked ? LOCKED_MESSAGE : `«${item.name}» es para clips de ${item.media === 'audio' ? 'audio' : 'video o imagen'}` };
      }
      const tip = item.id === 'gl-stabilize' ? ' · Pulsa Analizar movimiento en Controles de efectos' : '';
      return { ...pushHistory(state, { ...project, clips }), statusMessage: `Aplicado: ${item.name}${applied > 1 ? ` (${applied} clips)` : ''}${tip}` };
    });
    if (newMask) get().setActiveMask(newMask);
  },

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
        clips: state.project.clips.map((c) => (c.id === clipId ? syncStack(c, { ...c, color: { ...c.color, ...patch } }, atPlayhead(state, c), makeId) : c)),
      }),
    })),

  updateClipEffects: (clipId, patch) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          const prev = cloneEffects(c.effects);
          const next = {
            ...c,
            effects: {
              ...prev,
              ...patch,
              chromaKey: patch.chromaKey ? { ...prev.chromaKey, ...patch.chromaKey } : prev.chromaKey,
              pixelArt: patch.pixelArt ? { ...prev.pixelArt, ...patch.pixelArt } : prev.pixelArt,
              crop: patch.crop ? { ...prev.crop, ...patch.crop } : prev.crop,
            },
          };
          return syncStack(c, next, atPlayhead(state, c), makeId);
        }),
      }),
    })),

  updateClipMatting: (clipId, patch) =>
    get().editEffects(clipId, (clip) => ({ ...clip, matting: { ...(clip.matting ?? DEFAULT_MATTING), ...patch } })),

  updateClipTransition: (clipId, edge, transition) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          const key = edge === 'in' ? 'transitionIn' : 'transitionOut';
          const current = c[key];
          const durationSec = current.type === 'none' && transition.type && transition.type !== 'none'
            ? transitionDuration(c.kind, state.project.settings.fps, c.durationSec)
            : current.durationSec;
          return { ...c, [key]: { ...current, durationSec, ...transition } };
        }),
      }),
    })),

  updateClipSpeed: (clipId, speed, opts = {}) =>
    set((state) => {
      const from = opts.base ?? state.project;
      const target = from.clips.find((c) => c.id === clipId);
      if (!target) return state;
      if (isClipLocked(from, target)) return { statusMessage: LOCKED_MESSAGE };
      return commitClips(state, from, setClipSpeed(from, clipId, speed, opts.stopAtNeighbor ?? false));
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
      if (isClipLocked(state.project, target)) return { statusMessage: LOCKED_MESSAGE };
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
      const spaced = openSpace(state.project, [target.trackId], freezeClip.startSec, freezeClip.durationSec);
      return {
        ...pushHistory(state, { ...state.project, clips: placeClips(spaced, [freezeClip], makeId) }),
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
          const existing = [...trackAt(c, prop)];
          const hitIdx = existing.findIndex((k) => Math.abs(k.timeSec - clampedTime) < 0.04);
          if (hitIdx >= 0) {
            existing[hitIdx] = { ...existing[hitIdx], value, easing, bezier: bezier ?? existing[hitIdx].bezier };
          } else {
            existing.push({ id: makeId('kf'), timeSec: clampedTime, value, easing, bezier });
          }
          existing.sort((a, b) => a.timeSec - b.timeSec);
          return withTrack(c, prop, existing);
        }),
      }),
    })),

  removeClipKeyframe: (clipId, prop, keyframeId) =>
    set((state) => ({
      ...pushHistory(state, {
        ...state.project,
        clips: state.project.clips.map((c) => {
          if (c.id !== clipId) return c;
          return withTrack(c, prop, trackAt(c, prop).filter((k) => k.id !== keyframeId));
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

  splitSubtitleCue: (cueId) =>
    set((state) => {
      const cue = state.project.subtitleCues.find((c) => c.id === cueId);
      const parts = cue && splitCue(cue, state.playheadSec, makeId('cue'));
      if (!parts) return { statusMessage: 'Este subtítulo es demasiado corto para dividirlo' };
      return pushHistory(state, { ...state.project, subtitleCues: state.project.subtitleCues.flatMap((c) => (c.id === cueId ? parts : [c])) });
    }),

  mergeSubtitleCue: (cueId) =>
    set((state) => {
      const { subtitleCues } = state.project;
      const cue = subtitleCues.find((c) => c.id === cueId);
      const next = cue && subtitleCues.filter((c) => c.id !== cueId && c.trackId === cue.trackId && c.startSec >= cue.startSec).sort((a, b) => a.startSec - b.startSec)[0];
      if (!cue || !next) return { statusMessage: 'No hay un subtítulo siguiente para unir' };
      return pushHistory(state, { ...state.project, subtitleCues: subtitleCues.flatMap((c) => (c.id === next.id ? [] : [c.id === cueId ? mergeCues(cue, next) : c])) });
    }),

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
      // En una pista ocupada, la plantilla va después del bloque que ya está
      const trackId = trackForGraphic(state.project, candidateStart, dur);
      if (!trackId) return { statusMessage: 'Las pistas de gráficos están bloqueadas' };
      let safety = 0;
      // Los textos y formas sí pueden coincidir: se reparten la altura de la pista.
      while (kind !== 'text' && kind !== 'shape' && safety < 40) {
        const conflict = existing.find(
          (o) => o.trackId === trackId && candidateStart < o.startSec + o.durationSec - 0.01 && candidateStart + dur > o.startSec + 0.01
        );
        if (!conflict) break;
        candidateStart = roundSec(conflict.startSec + conflict.durationSec + 0.1);
        safety += 1;
      }
      const ov: GraphicOverlay = {
        id: makeId('ov'),
        trackId,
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
        ...(kind === 'shape' ? { shape: { ...DEFAULT_SHAPE } } : {}),
        ...(kind === 'text'
          ? { textStyle: { ...DEFAULT_TEXT_STYLE, size: Math.round(Math.min(state.project.settings.width, state.project.settings.height) / 11) } }
          : {}),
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
      const later = state.project.clips.filter((c) => c.startSec >= fromSec - 0.01).map((c) => c.id);
      const clips = moveClips(state.project, later, deltaSec, 0, 'video', makeId) ?? state.project.clips;
      const overlays = (state.project.overlays ?? []).map((o) =>
        o.startSec < fromSec - 0.01 ? o : { ...o, startSec: Math.max(0, Math.round((o.startSec + deltaSec) * 1000) / 1000) }
      );
      return {
        ...pushHistory(state, { ...state.project, clips, overlays }),
        statusMessage: `Desplazamiento hacia adelante: ${deltaSec >= 0 ? '+' : ''}${deltaSec.toFixed(2)}s`,
      };
    }),
}));
