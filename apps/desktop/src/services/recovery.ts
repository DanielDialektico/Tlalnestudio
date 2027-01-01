import { useEditorStore } from '../store/editorStore';
import type { TlalneProject } from '../types/project';
import { getDesktopApi } from './desktopBridge';

/** Copia de recuperación: se escribe sola y nunca toca el archivo .tlalne de la persona. */
export interface RecoverySnapshot {
  savedAt: string;
  projectPath: string | null;
  project: TlalneProject;
}

const STORAGE_KEY = 'tlalnestudio.recovery.v1';

// Escrituras y borrados en orden, para que un autoguardado en curso no reviva una copia descartada.
let queue: Promise<void> = Promise.resolve();
function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}

export function buildRecoveryContent(): string {
  const { serializeProject, projectPath } = useEditorStore.getState();
  const snapshot: RecoverySnapshot = {
    savedAt: new Date().toISOString(),
    projectPath,
    project: JSON.parse(serializeProject()) as TlalneProject,
  };
  return JSON.stringify(snapshot);
}

export function parseRecovery(raw: string | null): RecoverySnapshot | null {
  if (!raw) return null;
  try {
    const snap = JSON.parse(raw) as RecoverySnapshot;
    const p = snap?.project;
    return [p?.assets, p?.tracks, p?.clips, p?.subtitleCues].every(Array.isArray) ? snap : null;
  } catch {
    return null;
  }
}

export async function readRecovery(): Promise<RecoverySnapshot | null> {
  const desktop = getDesktopApi();
  return parseRecovery(desktop ? await desktop.readRecovery() : localStorage.getItem(STORAGE_KEY));
}

export function writeRecovery(): Promise<void> {
  const desktop = getDesktopApi();
  if (!desktop) {
    // Síncrono: también debe terminar cuando la página se está cerrando.
    try {
      localStorage.setItem(STORAGE_KEY, buildRecoveryContent());
      return Promise.resolve();
    } catch (err) {
      return Promise.reject(err);
    }
  }
  const content = buildRecoveryContent();
  return enqueue(() => desktop.writeRecovery(content));
}

export function discardRecovery(): Promise<void> {
  const desktop = getDesktopApi();
  if (!desktop) {
    localStorage.removeItem(STORAGE_KEY);
    return Promise.resolve();
  }
  return enqueue(() => desktop.clearRecovery()).catch(() => undefined);
}
