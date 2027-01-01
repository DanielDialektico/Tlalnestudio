import { useConfirmStore } from '../store/confirmStore';
import { hasUnsavedChanges, useEditorStore } from '../store/editorStore';
import { getDesktopApi } from './desktopBridge';
import { discardRecovery } from './recovery';

let saving: Promise<boolean> | null = null;

/** Guarda el proyecto. Devuelve false si se canceló o falló. */
export function saveProject(opts: { saveAs?: boolean } = {}): Promise<boolean> {
  saving ??= doSave(opts.saveAs ?? false).finally(() => {
    saving = null;
  });
  return saving;
}

async function doSave(saveAs: boolean): Promise<boolean> {
  const { project, projectPath, serializeProject, setStatusMessage } = useEditorStore.getState();
  const content = serializeProject();
  const defaultName = `${project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto'}.tlalne`;
  const desktop = getDesktopApi();
  let savedPath: string | null = null;

  if (desktop) {
    try {
      savedPath = await desktop.saveProjectFile({ filePath: projectPath, defaultName, content, saveAs });
    } catch (err) {
      setStatusMessage(`No se pudo guardar: ${(err as Error).message}. Prueba con «Guardar como».`);
      return false;
    }
    if (!savedPath) return false;
  } else {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  }

  // `project` es lo que se escribió: lo editado mientras tanto sigue pendiente de guardar.
  useEditorStore.getState().markSaved(project, savedPath);
  if (!hasUnsavedChanges(useEditorStore.getState())) await discardRecovery();
  setStatusMessage(savedPath ? `Guardado en: ${savedPath}` : `Archivo guardado: ${defaultName}`);
  return true;
}

/** Antes de reemplazar el proyecto abierto. true = se puede continuar. */
export async function confirmDiscardChanges(): Promise<boolean> {
  const state = useEditorStore.getState();
  if (!hasUnsavedChanges(state)) return true;
  const choice = await useConfirmStore.getState().ask({
    title: 'Cambios sin guardar',
    message: `«${state.project.name}» tiene cambios sin guardar. ¿Quieres guardarlos antes de continuar?`,
    options: [
      { id: 'cancel', label: 'Cancelar' },
      { id: 'discard', label: 'No guardar' },
      { id: 'save', label: 'Guardar', primary: true },
    ],
    cancelId: 'cancel',
  });
  if (choice === 'save') return saveProject();
  return choice === 'discard';
}
