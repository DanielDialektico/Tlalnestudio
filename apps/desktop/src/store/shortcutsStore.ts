import { create } from 'zustand';

export type ShortcutAction =
  | 'playPause'
  | 'shuttleRev'
  | 'shuttleStop'
  | 'shuttleFwd'
  | 'toolSelect'
  | 'toolBlade'
  | 'toggleSnap'
  | 'splitPlayhead'
  | 'unlink'
  | 'freezeFrame'
  | 'deleteClip'
  | 'rippleDelete'
  | 'undo'
  | 'redo';

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  playPause: 'Reproducir / Pausar',
  shuttleRev: 'Reversa (Shuttle J)',
  shuttleStop: 'Detener (Shuttle K)',
  shuttleFwd: 'Avanzar rápido (Shuttle L)',
  toolSelect: 'Herramienta Selección',
  toolBlade: 'Herramienta Cuchilla',
  toggleSnap: 'Activar / desactivar Imán',
  splitPlayhead: 'Cortar en el cabezal',
  unlink: 'Desvincular audio / video',
  freezeFrame: 'Congelar cuadro (2 s)',
  deleteClip: 'Eliminar clip',
  rippleDelete: 'Borrado Ripple',
  undo: 'Deshacer',
  redo: 'Rehacer',
};

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  playPause: 'Space',
  shuttleRev: 'j',
  shuttleStop: 'k',
  shuttleFwd: 'l',
  toolSelect: 'v',
  toolBlade: 'c',
  toggleSnap: 's',
  splitPlayhead: 'ctrl+k',
  unlink: 'ctrl+l',
  freezeFrame: 'f',
  deleteClip: 'Delete',
  rippleDelete: 'shift+Delete',
  undo: 'ctrl+z',
  redo: 'ctrl+shift+z',
};

const STORAGE_KEY = 'tlalnestudio.shortcuts.v1';

function loadSavedShortcuts(): Record<ShortcutAction, string> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutAction, string>>;
    return { ...DEFAULT_SHORTCUTS, ...parsed };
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
  const k = e.code === 'Space' || e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  parts.push(k);
  return parts.join('+');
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
      const next = { ...state.bindings, [action]: combo };
      saveShortcuts(next);
      return { bindings: next };
    }),
  resetDefaults: () => {
    const next = { ...DEFAULT_SHORTCUTS };
    saveShortcuts(next);
    set({ bindings: next });
  },
}));
