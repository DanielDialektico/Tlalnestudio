import { useEffect } from 'react';
import { getDesktopApi } from '../services/desktopBridge';
import { saveProject } from '../services/projectFile';
import { discardRecovery, readRecovery, writeRecovery } from '../services/recovery';
import { useConfirmStore } from '../store/confirmStore';
import { hasUnsavedChanges, useEditorStore } from '../store/editorStore';

const IDLE_MS = 2000;
const MAX_WAIT_MS = 10000;

/** Autoguardado de recuperación, oferta de recuperar al abrir y aviso al cerrar. */
export function useProjectProtection() {
  useEffect(() => {
    const desktop = getDesktopApi();
    let timer: number | undefined;
    let pendingSince = 0;
    let ready = false;
    let disposed = false;

    const flush = () => {
      window.clearTimeout(timer);
      timer = undefined;
      pendingSince = 0;
      if (!ready || !hasUnsavedChanges(useEditorStore.getState())) return;
      writeRecovery().catch((err: Error) => {
        useEditorStore.getState().setStatusMessage(`No se pudo autoguardar: ${err.message}. Guarda el proyecto.`);
      });
    };

    const schedule = () => {
      if (!ready) return;
      const now = Date.now();
      pendingSince ||= now;
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, Math.min(IDLE_MS, Math.max(0, pendingSince + MAX_WAIT_MS - now)));
    };

    const reportState = () => {
      const s = useEditorStore.getState();
      desktop?.setUnsavedChanges({ dirty: hasUnsavedChanges(s), name: s.project.name });
    };

    const unsubscribe = useEditorStore.subscribe((s, prev) => {
      if (s.project === prev.project && s.savedProject === prev.savedProject) return;
      if (hasUnsavedChanges(s) !== hasUnsavedChanges(prev) || s.project.name !== prev.project.name) reportState();
      if (hasUnsavedChanges(s)) schedule();
    });
    reportState();

    const offerRecovery = async () => {
      const snap = await readRecovery().catch(() => null);
      if (disposed) return;
      if (snap) {
        const when = new Date(snap.savedAt).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
        const choice = await useConfirmStore.getState().ask({
          title: 'Recuperar proyecto',
          message: `Hay una copia autoguardada de «${snap.project.name}» (${when}) con cambios que no se guardaron.`,
          options: [
            { id: 'discard', label: 'Descartar copia' },
            { id: 'recover', label: 'Recuperar', primary: true },
          ],
        });
        if (disposed) return;
        if (choice === 'recover') {
          const { loadProject, setStatusMessage } = useEditorStore.getState();
          loadProject(snap.project, { path: snap.projectPath, dirty: true });
          setStatusMessage(`Proyecto recuperado: ${snap.project.name}. Guárdalo para conservar los cambios.`);
        } else if (choice === 'discard') {
          await discardRecovery();
        }
      }
      ready = true;
      if (hasUnsavedChanges(useEditorStore.getState())) schedule();
    };
    void offerRecovery();

    const stopSaveRequests = desktop?.onSaveBeforeClose(() => saveProject());

    // En Electron, beforeunload bloquearía el cierre en silencio: allí pregunta el proceso principal.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges(useEditorStore.getState())) return;
      flush();
      e.preventDefault();
      e.returnValue = '';
    };
    if (!desktop) window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      unsubscribe();
      stopSaveRequests?.();
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);
}
