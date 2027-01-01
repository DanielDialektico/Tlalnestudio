import { useState } from 'react';
import type { EffectEntry, TimelineClip } from '../types/project';
import { useEditorStore } from '../store/editorStore';
import { WORKER_BASE_URL } from '../services/workerClient';
import { isClipLocked } from '../engine/timelineOps';

export function StabilizeControl({ clip, entry }: { clip: TimelineClip; entry: EffectEntry }) {
  const [busy, setBusy] = useState(false);
  const analyze = async () => {
    const { project } = useEditorStore.getState();
    if (isClipLocked(project, clip) || clip.kind !== 'video' || clip.adjustment || clip.freezeFrameSec != null ||
        project.assets.find(a => a.id === clip.assetId)?.sequenceId) {
      useEditorStore.setState({ statusMessage: 'Selecciona un archivo de vídeo en movimiento en una pista desbloqueada.' });
      return;
    }
    setBusy(true);
    try {
      const query = new URLSearchParams({ start: String(clip.sourceInSec), end: String(clip.sourceOutSec) });
      const res = await fetch(`${WORKER_BASE_URL}/api/media/stabilize/${encodeURIComponent(clip.assetId)}?${query}`);
      const data = await res.json() as { detail?: string; fps: number; first: number; samples: number[][] };
      if (!res.ok) throw new Error(data.detail || 'No se pudo analizar el movimiento.');
      const state = useEditorStore.getState();
      if (state.project.id !== project.id) return;
      const current = state.project.clips.find(c => c.id === clip.id);
      if (!current || current.sourceInSec !== clip.sourceInSec || current.sourceOutSec !== clip.sourceOutSec ||
          current.speed !== clip.speed || current.reversed !== clip.reversed || current.assetId !== clip.assetId ||
          !current.effectStack?.includes(entry)) throw new Error('El clip o el efecto cambió. Vuelve a analizar el vídeo.');
      const samples = clip.reversed ? [...data.samples].reverse() : data.samples;
      state.editEffects(clip.id, (c, _at, makeId) => {
        const keyframes = { ...entry.keyframes };
        ['camX', 'camY', 'camRoll'].forEach((name, axis) => {
          keyframes[name] = samples.map((values, i) => ({
            id: makeId('kf'), easing: 'linear', value: values[axis],
            timeSec: (clip.reversed ? clip.sourceOutSec - (data.first + samples.length - i) / data.fps
              : (data.first + i) / data.fps - clip.sourceInSec) / clip.speed,
          }));
        });
        return { ...c, effectStack: c.effectStack!.map(e => e === entry ? { ...e, params: { ...e.params, analyzed: true }, keyframes } : e) };
      }, `Estabilización lista · ${samples.length} fotogramas. Si cambias la velocidad o el sentido, vuelve a analizar.`);
    } catch (error) {
      useEditorStore.setState({ statusMessage: error instanceof Error ? error.message : 'Error al analizar el vídeo' });
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className="tl-mini-btn" disabled={busy} onClick={analyze}>
    {busy ? 'Analizando…' : entry.params.analyzed ? 'Volver a analizar' : 'Analizar movimiento'}
  </button>;
}
