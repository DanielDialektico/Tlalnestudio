import { useEffect, useState } from 'react';
import { processAudio } from '../services/workerClient';
import { useEditorStore } from '../store/editorStore';
import type { MediaAsset, TimelineClip } from '../types/project';
import { activeAudioEffects } from './shaders';

/** Resultado de cada tramo ya pedido: su dirección, o `null` si no se pudo. */
const results = new Map<string, string | null>();
const pending = new Map<string, Promise<void>>();

/** Lo que define cómo suena: el mismo texto da siempre el mismo archivo. Vacío si el clip no tiene efectos. */
function audioKey(clip: TimelineClip, asset: MediaAsset | undefined): string {
  const effects = asset?.sequenceId ? [] : activeAudioEffects(clip);
  return effects.length === 0 || !asset ? '' : JSON.stringify([asset.id, clip.sourceInSec, clip.sourceOutSec, effects.map((e) => [e.type, e.params])]);
}

function request(key: string, clip: TimelineClip, asset: MediaAsset): Promise<void> {
  const running = pending.get(key);
  if (running) return running;
  const { sourceInSec: startSec, sourceOutSec: endSec } = clip;
  const job = processAudio({ assetId: asset.id, sourcePath: asset.sourcePath ?? '', startSec, endSec, effects: activeAudioEffects(clip) })
    .then((url) => void results.set(key, url))
    .catch((err: unknown) => {
      results.set(key, null);
      useEditorStore.setState({ statusMessage: `Efecto de audio: ${err instanceof Error ? err.message : 'no se pudo procesar'}` });
    })
    .finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

/**
 * Archivo que suena en el monitor: el del clip, o el ya procesado con sus efectos, que empieza en `offset`.
 * Mientras se procesa un cambio se sigue oyendo lo anterior.
 */
export function useProcessedAudio(clip: TimelineClip, src: string): { src: string; offset: number } {
  const asset = useEditorStore((s) => s.project.assets.find((a) => a.id === clip.assetId));
  const key = audioKey(clip, asset);
  const [shown, setShown] = useState({ key: '', offset: 0, src });
  const done = results.get(key);

  useEffect(() => {
    if (!key || !asset) return;
    let live = true;
    const show = () => {
      const url = results.get(key);
      if (live && url) setShown({ key, offset: clip.sourceInSec, src: url });
    };
    if (results.has(key)) {
      show();
      return () => {
        live = false;
      };
    }
    // Al arrastrar un control llegan muchos valores seguidos: solo se procesa el último.
    const timer = setTimeout(() => void request(key, clip, asset).then(show), 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);

  if (!key || done === null) return { src, offset: 0 };
  if (done) return { src: done, offset: clip.sourceInSec };
  // Lo anterior solo sirve si cubre el mismo tramo.
  return shown.key && shown.offset === clip.sourceInSec ? shown : { src, offset: 0 };
}

/** Procesa de antemano los clips con efectos, para que al reproducir ya estén listos. */
export function usePreparedAudio(clips: TimelineClip[], assets: MediaAsset[]): void {
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const clip of clips) {
        if (clip.kind !== 'audio' || clip.disabled) continue;
        const asset = assets.find((a) => a.id === clip.assetId);
        const key = audioKey(clip, asset);
        if (key && asset && !results.has(key)) void request(key, clip, asset);
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [clips, assets]);
}
