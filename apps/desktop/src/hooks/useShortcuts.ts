import { useEffect } from 'react';
import { getProjectDuration, getSelectedIds, useEditorStore } from '../store/editorStore';
import { useConfirmStore } from '../store/confirmStore';
import { saveProject } from '../services/projectFile';
import { matchesCombo, useShortcutsStore, type ShortcutAction } from '../store/shortcutsStore';
import { runCommand } from '../services/commandBus';
import { clipAtPlayhead } from '../engine/timelineOps';
import type { EditorTool } from '../types/project';
import { getActivePanel, setActivePanel } from './useActivePanel';

/** `false` deja que la tecla haga lo que haría normalmente. */
type Run = () => void | false;

const S = () => useEditorStore.getState();
const selection = () => getSelectedIds(S());
const resizeTracks = (delta: number): Run => () => {
  for (const t of S().project.tracks) S().setTrackHeight(t.id, (t.height ?? 52) + delta);
};
const tool = (id: EditorTool): Run => () => S().setTool(id);

/** Con el foco en Origen, reproducir y desplazarse actúan sobre el material y no sobre la secuencia. */
const inSource = (command: string, arg?: unknown) =>
  getActivePanel() === 'source' && S().sourceAssetId !== null && runCommand(command, arg);

const step = (frames: number): Run => () => {
  if (inSource('source.step', frames)) return;
  const { playheadSec, setPlayheadSec, project } = S();
  setPlayheadSec(Math.max(0, playheadSec + frames / (project.settings.fps || 30)));
};

/** Con el foco en Origen marca el material; si no, marca la secuencia. */
const mark = (command: string, inSequence: () => void): Run => () => {
  if (!inSource(command)) inSequence();
};
const sequenceEnd = () => {
  const { project } = S();
  return getProjectDuration(project.clips, project.subtitleCues, project.overlays);
};
const nudge = (frames: number): Run => () => {
  const { project, selectedClipId, moveSelection } = S();
  const clip = project.clips.find((c) => c.id === selectedClipId);
  if (!clip) return false;
  moveSelection(selection(), frames / (project.settings.fps || 30), 0, clip.kind);
};

/** Lleva el rango de Origen al cabezal y avanza hasta el final de lo insertado, como en Premiere. */
const placeFromSource = (insert: boolean): Run => () => {
  const { sourceAssetId, sourceInSec, sourceOutSec, playheadSec, insertClipRange, setStatusMessage } = S();
  if (sourceAssetId === null) {
    setStatusMessage('Abre un medio en Origen (doble clic en Proyecto) para insertarlo');
    return;
  }
  const before = S().project;
  insertClipRange(sourceAssetId, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'both', insert });
  if (S().project === before) return;
  S().setPlayheadSec(playheadSec + sourceOutSec - sourceInSec);
  setActivePanel('timeline');
};

const matchFrame: Run = () => {
  const { project, playheadSec, setStatusMessage } = S();
  const clip = clipAtPlayhead(project, playheadSec, selection());
  if (!clip) {
    setStatusMessage('No hay un clip bajo el cabezal');
    return;
  }
  const local = (playheadSec - clip.startSec) * clip.speed;
  const atSec = clip.freezeFrameSec ?? (clip.reversed ? clip.sourceOutSec - local : clip.sourceInSec + local);
  runCommand('source.tab', 'source');
  runCommand('source.match', { assetId: clip.assetId, atSec });
};

const zoom = (factor: number): Run => () => S().setZoomPxPerSec(S().zoomPxPerSec * factor);

const removeSelection: Run = () => {
  const store = S();
  const ids = selection();
  if (ids.length > 0) store.deleteClip(ids);
  else if (store.selectedOverlayId) store.deleteOverlay(store.selectedOverlayId);
  else if (store.selectedCutId) store.setCut(store.selectedCutId, null);
  else return false;
};

/** Selección, o el clip bajo el cabezal si no hay nada seleccionado. */
const targetsAtPlayhead = () => {
  const under = clipAtPlayhead(S().project, S().playheadSec);
  return selection().length > 0 ? selection() : under ? [under.id] : [];
};

const ACTIONS: [ShortcutAction, Run][] = [
  ['playPause', () => {
    if (!inSource('source.togglePlay')) S().setIsPlaying(!S().isPlaying);
  }],
  ['undo', () => S().undo()],
  ['redo', () => S().redo()],
  ['splitPlayhead', () => S().splitClipAtTime(S().playheadSec, selection().length > 0 ? selection() : undefined)],
  ['splitAll', () => S().splitClipAtTime(S().playheadSec)],
  ['unlink', () => {
    if (selection().length > 0) S().toggleLink(selection());
  }],
  ['freezeFrame', () => {
    const id = S().selectedClipId;
    if (id) S().createFreezeFrameAtPlayhead(id);
  }],
  ['selectAll', () => S().selectAllClips()],
  ['deselectAll', () => {
    S().setSelectedClipId(null);
    S().setSelectedOverlayId(null);
  }],
  ['selectAtPlayhead', () => {
    const clip = clipAtPlayhead(S().project, S().playheadSec);
    if (clip) S().setSelectedClipId(clip.id);
  }],
  // Sin clips seleccionados se conserva el copiado normal de texto.
  ['copy', () => (selection().length > 0 ? S().copySelection() : false)],
  ['cut', () => S().cutSelection()],
  ['paste', () => S().pasteAtPlayhead()],
  ['pasteInsert', () => S().pasteAtPlayhead(true)],
  ['newBin', () => void (runCommand('bin.new') || S().createBin(null))],
  ['audioGain', () => void runCommand('clip.gain')],
  ['rippleDelete', () => (selection().length > 0 ? S().rippleDeleteClip(selection()) : false)],
  ['deleteClip', removeSelection],
  ['toolSelect', tool('select')],
  ['toolBlade', tool('blade')],
  ['toolRipple', tool('ripple')],
  ['toolRolling', tool('rolling')],
  ['toolSlip', tool('slip')],
  ['toolTrackSelect', tool('track-select')],
  ['toolRateStretch', tool('rate-stretch')],
  ['toolHand', tool('hand')],
  ['toolText', () => {
    S().setTool('text');
    S().setStatusMessage('Texto: haz clic en el Monitor de Programa para crear un título');
  }],
  ['toggleSnap', () => S().toggleSnap()],
  ['shuttleRev', () => {
    S().setPlaybackRate(-1);
    S().setIsPlaying(true);
  }],
  ['shuttleStop', () => {
    S().setIsPlaying(false);
    S().setPlaybackRate(1);
  }],
  ['shuttleFwd', () => {
    const { isPlaying, playbackRate } = S();
    S().setPlaybackRate(isPlaying && playbackRate >= 1 ? Math.min(4, playbackRate * 2) : 1);
    S().setIsPlaying(true);
  }],
  ['stepBack', step(-1)],
  ['stepForward', step(1)],
  ['stepBackMany', step(-5)],
  ['stepForwardMany', step(5)],
  ['prevEdit', () => S().goToEdit(-1)],
  ['nextEdit', () => S().goToEdit(1)],
  ['goStart', () => {
    if (!inSource('source.goTo', 0)) S().setPlayheadSec(0);
  }],
  ['goEnd', () => {
    if (!inSource('source.goTo', Infinity)) S().setPlayheadSec(sequenceEnd());
  }],
  ['markIn', mark('source.markIn', () => S().setSequenceRange({ inSec: S().playheadSec }))],
  ['markOut', mark('source.markOut', () => S().setSequenceRange({ outSec: S().playheadSec }))],
  ['goIn', mark('source.goIn', () => S().setPlayheadSec(S().project.inSec ?? 0))],
  ['goOut', mark('source.goOut', () => S().setPlayheadSec(S().project.outSec ?? sequenceEnd()))],
  ['clearInOut', mark('source.clearMarks', () => S().setSequenceRange({ inSec: null, outSec: null }))],
  ['markSelection', () => S().markSelection()],
  ['lift', () => S().removeSequenceRange(false)],
  ['extract', () => S().removeSequenceRange(true)],
  ['addMarker', () => S().addMarker()],
  ['nextMarker', () => S().goToMarker(1)],
  ['prevMarker', () => S().goToMarker(-1)],
  ['toggleEnabled', () => S().toggleClipsEnabled(selection())],
  ['extendEdit', () => S().extendToPlayhead()],
  ['speedDialog', () => void runCommand('clip.speed')],
  ['pasteAttributes', () => S().pasteAttributes()],
  ['nudgeBack', nudge(-1)],
  ['nudgeForward', nudge(1)],
  ['fullscreen', () => void runCommand('program.fullscreen')],
  ['toggleLoop', () => S().toggleLoop()],
  ['toolSlide', tool('slide')],
  ['toolZoom', tool('zoom')],
  ['toolTrackSelectBack', tool('track-select-back')],
  ['toolPen', tool('pen')],
  ['trackTaller', resizeTracks(12)],
  ['trackShorter', resizeTracks(-12)],
  ['toolObjectMask', tool('object-mask')],
  ['insert', placeFromSource(true)],
  ['overwrite', placeFromSource(false)],
  ['matchFrame', matchFrame],
  ['trimStartToPlayhead', () => S().rippleTrimToPlayhead('start')],
  ['trimEndToPlayhead', () => S().rippleTrimToPlayhead('end')],
  ['zoomIn', zoom(1.4)],
  ['zoomOut', zoom(1 / 1.4)],
  ['zoomFit', () => void runCommand('timeline.fit')],
  ['importMedia', () => void (runCommand('media.import') || runCommand('app.mode', 'import'))],
  ['exportMedia', () => void runCommand('app.mode', 'export')],
  ['openProject', () => void runCommand('project.open')],
  ['modeImport', () => void runCommand('app.mode', 'import')],
  ['modeEdit', () => void runCommand('app.mode', 'edit')],
  ['modeColor', () => void runCommand('app.mode', 'color')],
  ['modeExport', () => void runCommand('app.mode', 'export')],
  ['panelProject', () => void runCommand('project.tab', 'media')],
  ['panelEffects', () => void runCommand('project.tab', 'effects')],
  ['panelSource', () => {
    runCommand('source.tab', 'source');
    setActivePanel('source');
  }],
  ['panelEffectControls', () => void runCommand('source.tab', 'controls')],
  ['panelTimeline', () => setActivePanel('timeline')],
  ['panelProgram', () => setActivePanel('program')],
  ['defaultVideoTransition', () => S().applyCatalogEffect('vt-cross-dissolve', targetsAtPlayhead())],
  ['defaultAudioTransition', () => S().applyCatalogEffect('at-qsin', targetsAtPlayhead())],
];

/** Ejecuta un comando desde un menú, igual que con su atajo. */
export function runShortcutAction(action: ShortcutAction) {
  if (action === 'save' || action === 'saveAs') void saveProject({ saveAs: action === 'saveAs' });
  else ACTIONS.find(([id]) => id === action)?.[1]();
}

/** Segundas teclas de Premiere y equivalentes de otros teclados. */
function fallbackAction(e: KeyboardEvent): Run | undefined {
  if (matchesCombo(e, 'ctrl+y')) return () => S().redo();
  if (e.key === 'Backspace') return removeSelection;
  if (matchesCombo(e, 'shift++') || matchesCombo(e, '=')) return zoom(1.4);
  if (matchesCombo(e, '\\')) return () => void runCommand('timeline.fit');
  return undefined;
}

/** true si la tecla pertenece al campo que tiene el foco. */
function isTyping(target: HTMLElement, key: string): boolean {
  if (target instanceof HTMLInputElement && target.type === 'range') {
    return key.startsWith('Arrow') || key.startsWith('Page') || key === 'Home' || key === 'End';
  }
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useShortcutsStore.getState().isCapturing) return;
      const shortcuts = useShortcutsStore.getState().bindings;
      const wantsSaveAs = matchesCombo(e, shortcuts.saveAs);
      // Guardar funciona también mientras se escribe en un campo.
      if (wantsSaveAs || matchesCombo(e, shortcuts.save)) {
        e.preventDefault();
        if (!e.repeat && !useConfirmStore.getState().request) void saveProject({ saveAs: wantsSaveAs });
        return;
      }
      if (useConfirmStore.getState().request) return;
      const target = e.target as HTMLElement | null;
      if (target && isTyping(target, e.key)) return;

      const { bindings } = useShortcutsStore.getState();
      const run = ACTIONS.find(([action]) => matchesCombo(e, bindings[action]))?.[1] ?? fallbackAction(e);
      if (run && run() !== false) e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
