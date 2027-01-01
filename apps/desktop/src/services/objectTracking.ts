import { create } from 'zustand';
import { isClipLocked } from '../engine/timelineOps';
import { useEditorStore } from '../store/editorStore';
import type { TimelineClip } from '../types/project';
import { pollMattingJob, startObjectMask } from './workerClient';

export const useTracking = create<Record<string, number>>(() => ({}));

/** El seguimiento continúa si se reproduce el clip o se cierra el monitor. */
export async function trackSelection(clip: TimelineClip, selection: Omit<Parameters<typeof startObjectMask>[0], 'assetId' | 'sourceInSec' | 'sourceOutSec'>) {
  const { project } = useEditorStore.getState();
  const source = project.clips.find((c) => c.id === clip.id);
  if (!source || useTracking.getState()[clip.id] !== undefined) return;
  if (isClipLocked(project, source)) throw new Error('Desbloquea la pista para crear la máscara.');
  useTracking.setState({ [clip.id]: 0 });
  try {
    let job = await startObjectMask({ ...selection, assetId: clip.assetId, sourceInSec: clip.sourceInSec, sourceOutSec: clip.sourceOutSec });
    while (job.status !== 'completed' && job.status !== 'failed') {
      useTracking.setState({ [clip.id]: job.progress });
      await new Promise((resolve) => setTimeout(resolve, 500));
      job = await pollMattingJob(job.jobId);
    }
    if (job.status === 'failed' || !job.matteId || !job.alphaUrl) throw new Error(job.error || 'No se obtuvo la máscara.');
    const state = useEditorStore.getState();
    if (state.project.id !== project.id) return;
    const current = state.project.clips.find((c) => c.id === source.id);
    if (!current || current.assetId !== source.assetId || current.sourceInSec !== source.sourceInSec ||
        current.sourceOutSec !== source.sourceOutSec || current.matting?.matteId !== source.matting?.matteId || isClipLocked(state.project, current)) {
      throw new Error('Cambió el clip o su pista durante el seguimiento. No se aplicó la máscara.');
    }
    state.updateClipMatting(clip.id, {
      enabled: true, matteId: job.matteId, alphaUrl: job.alphaUrl, previewUrl: null,
      featherPx: selection.featherPx ?? 0, choke: selection.choke ?? 0,
    });
    useEditorStore.setState({ statusMessage: 'Máscara de objeto lista. Puedes desactivarla en Controles de efectos.' });
    if (state.tool === 'object-mask' && state.selectedClipId === clip.id) state.setTool('select');
  } catch (error) {
    if (useEditorStore.getState().project.id === project.id) useEditorStore.setState({ statusMessage: String(error) });
    throw error;
  } finally {
    const remaining = { ...useTracking.getState() };
    delete remaining[clip.id];
    useTracking.setState(remaining, true);
  }
}
