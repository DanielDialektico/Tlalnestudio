import { create } from 'zustand';

export type ShortcutAction =
  | 'playPause'
  | 'shuttleRev'
  | 'shuttleStop'
  | 'shuttleFwd'
  | 'toolSelect'
  | 'toolBlade'
  | 'toolRipple'
  | 'toolRolling'
  | 'toolSlip'
  | 'toggleSnap'
  | 'splitPlayhead'
  | 'unlink'
  | 'freezeFrame'
  | 'deleteClip'
  | 'rippleDelete'
  | 'selectAll'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'pasteInsert'
  | 'audioGain'
  | 'newBin'
  | 'undo'
  | 'redo'
  | 'save'
  | 'saveAs'
  | 'toolTrackSelect'
  | 'toolRateStretch'
  | 'toolHand'
  | 'toolText'
  | 'stepBack'
  | 'stepForward'
  | 'stepBackMany'
  | 'stepForwardMany'
  | 'prevEdit'
  | 'nextEdit'
  | 'goStart'
  | 'goEnd'
  | 'markIn'
  | 'markOut'
  | 'goIn'
  | 'goOut'
  | 'clearInOut'
  | 'insert'
  | 'overwrite'
  | 'matchFrame'
  | 'trimStartToPlayhead'
  | 'trimEndToPlayhead'
  | 'splitAll'
  | 'selectAtPlayhead'
  | 'deselectAll'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomFit'
  | 'importMedia'
  | 'exportMedia'
  | 'openProject'
  | 'modeImport'
  | 'modeEdit'
  | 'modeColor'
  | 'modeExport'
  | 'panelProject'
  | 'panelSource'
  | 'panelTimeline'
  | 'panelProgram'
  | 'panelEffectControls'
  | 'panelEffects'
  | 'defaultVideoTransition'
  | 'defaultAudioTransition'
  | 'toolSlide'
  | 'toolZoom'
  | 'toolTrackSelectBack'
  | 'toolObjectMask'
  | 'toolPen'
  | 'trackTaller'
  | 'trackShorter'
  | 'markSelection'
  | 'lift'
  | 'extract'
  | 'addMarker'
  | 'nextMarker'
  | 'prevMarker'
  | 'toggleEnabled'
  | 'extendEdit'
  | 'speedDialog'
  | 'pasteAttributes'
  | 'nudgeBack'
  | 'nudgeForward'
  | 'fullscreen'
  | 'toggleLoop';

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  playPause: 'Reproducir / Pausar',
  shuttleRev: 'Reversa (Shuttle J)',
  shuttleStop: 'Detener (Shuttle K)',
  shuttleFwd: 'Avanzar rápido (Shuttle L)',
  toolSelect: 'Herramienta Selección',
  toolBlade: 'Herramienta Cuchilla',
  toolRipple: 'Herramienta Ripple',
  toolRolling: 'Herramienta Rolling',
  toolSlip: 'Herramienta Slip',
  toggleSnap: 'Activar / desactivar Imán',
  splitPlayhead: 'Cortar en el cabezal',
  unlink: 'Vincular o desvincular audio y video',
  freezeFrame: 'Congelar cuadro (2 s)',
  deleteClip: 'Eliminar clip',
  rippleDelete: 'Borrado Ripple',
  selectAll: 'Seleccionar todo',
  copy: 'Copiar clips',
  cut: 'Cortar clips al portapapeles',
  paste: 'Pegar en el cabezal',
  pasteInsert: 'Pegar insertar',
  audioGain: 'Ganancia de audio',
  newBin: 'Nueva carpeta en Proyecto',
  undo: 'Deshacer',
  redo: 'Rehacer',
  save: 'Guardar proyecto',
  saveAs: 'Guardar como',
  toolTrackSelect: 'Herramienta Seleccionar pista adelante',
  toolRateStretch: 'Herramienta Ampliar velocidad',
  toolHand: 'Herramienta Mano',
  toolText: 'Herramienta Texto',
  stepBack: 'Un fotograma atrás',
  stepForward: 'Un fotograma adelante',
  stepBackMany: 'Cinco fotogramas atrás',
  stepForwardMany: 'Cinco fotogramas adelante',
  prevEdit: 'Ir a la edición anterior',
  nextEdit: 'Ir a la edición siguiente',
  goStart: 'Ir al inicio',
  goEnd: 'Ir al final',
  markIn: 'Marcar entrada',
  markOut: 'Marcar salida',
  goIn: 'Ir a la entrada',
  goOut: 'Ir a la salida',
  clearInOut: 'Borrar entrada y salida',
  insert: 'Insertar desde Origen',
  overwrite: 'Sobrescribir desde Origen',
  matchFrame: 'Hacer coincidir fotograma',
  trimStartToPlayhead: 'Recortar con rizo el inicio hasta el cabezal',
  trimEndToPlayhead: 'Recortar con rizo el final hasta el cabezal',
  splitAll: 'Cortar todas las pistas en el cabezal',
  selectAtPlayhead: 'Seleccionar el clip bajo el cabezal',
  deselectAll: 'Cancelar la selección',
  zoomIn: 'Acercar la cronología',
  zoomOut: 'Alejar la cronología',
  zoomFit: 'Ver toda la secuencia',
  importMedia: 'Importar medios',
  exportMedia: 'Exportar',
  openProject: 'Abrir proyecto',
  modeImport: 'Ver Importar',
  modeEdit: 'Ver Editar',
  modeColor: 'Ver Color',
  modeExport: 'Ver Exportar',
  panelProject: 'Ir a Proyecto',
  panelSource: 'Ir a Origen',
  panelTimeline: 'Ir a Cronología',
  panelProgram: 'Ir a Programa',
  panelEffectControls: 'Ir a Controles de efectos',
  panelEffects: 'Ir a Efectos',
  defaultVideoTransition: 'Aplicar disolución cruzada',
  defaultAudioTransition: 'Aplicar fundido de audio',
  toolSlide: 'Herramienta Slide',
  toolZoom: 'Herramienta Zoom',
  toolTrackSelectBack: 'Herramienta Seleccionar pista atrás',
  toolPen: 'Herramienta Pluma',
  trackTaller: 'Aumentar la altura de las pistas',
  trackShorter: 'Reducir la altura de las pistas',
  toolObjectMask: 'Herramienta Máscara de objeto',
  markSelection: 'Marcar el clip o la selección',
  lift: 'Levantar el rango marcado',
  extract: 'Extraer el rango marcado',
  addMarker: 'Agregar marcador',
  nextMarker: 'Ir al marcador siguiente',
  prevMarker: 'Ir al marcador anterior',
  toggleEnabled: 'Habilitar o deshabilitar clip',
  extendEdit: 'Ampliar la edición hasta el cabezal',
  speedDialog: 'Velocidad/duración',
  pasteAttributes: 'Pegar atributos',
  nudgeBack: 'Mover el clip un fotograma atrás',
  nudgeForward: 'Mover el clip un fotograma adelante',
  fullscreen: 'Monitor a pantalla completa',
  toggleLoop: 'Reproducir en bucle',
};

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  playPause: 'Space',
  shuttleRev: 'j',
  shuttleStop: 'k',
  shuttleFwd: 'l',
  toolSelect: 'v',
  toolBlade: 'c',
  toolRipple: 'b',
  toolRolling: 'n',
  toolSlip: 'y',
  toggleSnap: 's',
  splitPlayhead: 'ctrl+k',
  unlink: 'ctrl+l',
  // En Premiere la F es «Hacer coincidir fotograma» y congelar no tiene tecla.
  freezeFrame: '',
  deleteClip: 'Delete',
  rippleDelete: 'shift+Delete',
  selectAll: 'ctrl+a',
  copy: 'ctrl+c',
  cut: 'ctrl+x',
  paste: 'ctrl+v',
  pasteInsert: 'ctrl+shift+v',
  audioGain: 'g',
  newBin: 'ctrl+b',
  undo: 'ctrl+z',
  redo: 'ctrl+shift+z',
  save: 'ctrl+s',
  saveAs: 'ctrl+shift+s',
  toolTrackSelect: 'a',
  toolRateStretch: 'r',
  toolHand: 'h',
  toolText: 't',
  stepBack: 'ArrowLeft',
  stepForward: 'ArrowRight',
  stepBackMany: 'shift+ArrowLeft',
  stepForwardMany: 'shift+ArrowRight',
  prevEdit: 'ArrowUp',
  nextEdit: 'ArrowDown',
  goStart: 'Home',
  goEnd: 'End',
  markIn: 'i',
  markOut: 'o',
  goIn: 'shift+i',
  goOut: 'shift+o',
  clearInOut: 'ctrl+shift+x',
  insert: ',',
  overwrite: '.',
  matchFrame: 'f',
  trimStartToPlayhead: 'q',
  trimEndToPlayhead: 'w',
  splitAll: 'ctrl+shift+k',
  selectAtPlayhead: 'd',
  deselectAll: 'ctrl+shift+a',
  zoomIn: '+',
  zoomOut: '-',
  zoomFit: '¡',
  importMedia: 'ctrl+i',
  exportMedia: 'ctrl+m',
  openProject: 'ctrl+o',
  modeImport: 'alt+1',
  modeEdit: 'alt+2',
  modeColor: 'alt+3',
  modeExport: 'alt+4',
  panelProject: 'shift+1',
  panelSource: 'shift+2',
  panelTimeline: 'shift+3',
  panelProgram: 'shift+4',
  panelEffectControls: 'shift+5',
  panelEffects: 'shift+7',
  defaultVideoTransition: 'ctrl+d',
  defaultAudioTransition: 'ctrl+shift+d',
  toolSlide: 'u',
  toolZoom: 'z',
  toolTrackSelectBack: 'shift+a',
  toolPen: 'p',
  trackTaller: 'ctrl++',
  trackShorter: 'ctrl+-',
  toolObjectMask: '',
  markSelection: 'x',
  lift: 'ñ',
  extract: "'",
  addMarker: 'm',
  nextMarker: 'shift+m',
  prevMarker: 'ctrl+shift+m',
  toggleEnabled: 'shift+e',
  extendEdit: 'e',
  speedDialog: 'ctrl+r',
  pasteAttributes: 'ctrl+alt+v',
  nudgeBack: 'alt+ArrowLeft',
  nudgeForward: 'alt+ArrowRight',
  fullscreen: 'ctrl+p',
  toggleLoop: '',
};

const STORAGE_KEY = 'tlalnestudio.shortcuts.v1';

/**
 * Une lo guardado con los atajos nuevos. Un atajo nuevo no le quita su tecla a uno que el
 * usuario ya eligió, salvo la F de Congelar cuadro, que era un valor de fábrica.
 */
export function mergeSavedShortcuts(saved: Partial<Record<ShortcutAction, string>>): Record<ShortcutAction, string> {
  const old = { ...saved };
  if (old.matchFrame === undefined && old.freezeFrame === 'f') old.freezeFrame = '';
  const taken = new Set(Object.values(old).filter(Boolean).map((c) => c.toLowerCase()));
  const merged = { ...DEFAULT_SHORTCUTS, ...old };
  for (const action of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
    if (old[action] === undefined && taken.has(merged[action].toLowerCase())) merged[action] = '';
  }
  return merged;
}

function loadSavedShortcuts(): Record<ShortcutAction, string> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutAction, string>>;
    return mergeSavedShortcuts(parsed);
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

function saveShortcuts(map: Record<ShortcutAction, string>) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota / private mode
  }
}

export function eventToCombo(e: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  // Con Mayús, la fila de números escribe signos que cambian con cada teclado: se usa el número.
  const digit = e.shiftKey ? /^Digit(\d)$/.exec(e.code ?? '')?.[1] : undefined;
  const k = digit ? digit : e.code === 'Space' || e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  parts.push(k);
  return parts.join('+');
}

const KEY_NAMES: Record<string, string> = {
  ctrl: 'Ctrl', shift: 'Mayús', alt: 'Alt', Space: 'Espacio', Delete: 'Supr', Home: 'Inicio', End: 'Fin',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
};

/** Combinación como se lee en el teclado: «Ctrl+Mayús+K». */
export function formatCombo(combo: string): string {
  if (!combo) return 'Sin asignar';
  const parts = combo.endsWith('+') ? [...combo.slice(0, -1).split('+').filter(Boolean), '+'] : combo.split('+');
  return parts.map((p) => KEY_NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join('+');
}

export function matchesCombo(e: KeyboardEvent, combo: string): boolean {
  return eventToCombo(e).toLowerCase() === combo.toLowerCase();
}

interface ShortcutsState {
  bindings: Record<ShortcutAction, string>;
  isCapturing: boolean;
  setCapturing: (flag: boolean) => void;
  setShortcut: (action: ShortcutAction, combo: string) => void;
  resetDefaults: () => void;
}

export const useShortcutsStore = create<ShortcutsState>((set) => ({
  bindings: loadSavedShortcuts(),
  isCapturing: false,
  setCapturing: (isCapturing) => set({ isCapturing }),
  setShortcut: (action, combo) =>
    set((state) => {
      // Una combinación pertenece a una sola acción: la anterior queda sin asignar.
      const next = { ...state.bindings };
      for (const other of Object.keys(next) as ShortcutAction[]) {
        if (next[other].toLowerCase() === combo.toLowerCase()) next[other] = '';
      }
      next[action] = combo;
      saveShortcuts(next);
      return { bindings: next };
    }),
  resetDefaults: () => {
    const next = { ...DEFAULT_SHORTCUTS };
    saveShortcuts(next);
    set({ bindings: next });
  },
}));
