import type { EffectEntry, MattingBgMode, MattingMode, MediaAsset, SubtitleCue, SubtitleStyle, TlalneProject } from '../types/project';

// La app de escritorio arranca su propio motor en un puerto libre; en el navegador se usa el de desarrollo.
export const WORKER_BASE_URL =
  (typeof window !== 'undefined' && window.tlalneDesktop?.workerUrl) || 'http://127.0.0.1:8765';

export interface WorkerHealth {
  status: string;
  version: string;
  hardware: {
    ffmpegPath: string | null;
    ffprobePath: string | null;
    ffmpegVersion: string | null;
    nvencEncoders: string[];
    gpuName: string | null;
    gpuVramMb: number | null;
  };
  capabilities: {
    subtitlesWhisper: boolean;
    whisperCudaAvailable?: boolean;
    mattingOnnx: boolean;
    mattingProvider?: string;
    rvmModelCached?: boolean;
    nvenc: boolean;
  };
}

export interface ExportJobStatus {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  encoderUsed: string;
  outputPath: string | null;
  downloadUrl: string | null;
  error: string | null;
}

export interface SubtitleJobStatus {
  jobId: string;
  status: 'queued' | 'extracting_audio' | 'loading_model' | 'transcribing' | 'completed' | 'failed';
  progress: number;
  deviceUsed: string;
  computeType: string;
  languageDetected: string | null;
  modelSize: string;
  cues: SubtitleCue[];
  error: string | null;
}

export interface MattingJobStatus {
  jobId: string;
  status: 'queued' | 'downloading_model' | 'processing' | 'encoding' | 'completed' | 'failed';
  progress: number;
  providerUsed: string;
  mode: MattingMode;
  matteId: string | null;
  alphaUrl: string | null;
  previewUrl: string | null;
  framesProcessed: number;
  totalFrames: number;
  fps: number;
  error: string | null;
}

export interface SilenceInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export function resolveWorkerUrl(path?: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('blob:')) {
    return path;
  }
  return `${WORKER_BASE_URL}${path}`;
}

export async function fetchWorkerHealth(): Promise<WorkerHealth | null> {
  try {
    const res = await fetch(`${WORKER_BASE_URL}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    return (await res.json()) as WorkerHealth;
  } catch {
    return null;
  }
}

export async function uploadMediaToWorker(file: File): Promise<MediaAsset> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${WORKER_BASE_URL}/api/media/import`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Error importando ${file.name}`);
  }
  const asset = (await res.json()) as MediaAsset;
  return await hydrateAssetWaveform(asset);
}

export async function importMediaPathToWorker(filePath: string): Promise<MediaAsset> {
  const res = await fetch(`${WORKER_BASE_URL}/api/media/import-path`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: filePath }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Error importando ${filePath}`);
  }
  const asset = (await res.json()) as MediaAsset;
  return await hydrateAssetWaveform(asset);
}

export async function hydrateAssetWaveform(asset: MediaAsset): Promise<MediaAsset> {
  if (asset.waveformUrl) {
    try {
      const wfRes = await fetch(resolveWorkerUrl(asset.waveformUrl)!);
      if (wfRes.ok) {
        const data = (await wfRes.json()) as { peaks?: number[] };
        if (Array.isArray(data.peaks) && data.peaks.every(Number.isFinite)) return { ...asset, waveformPeaks: data.peaks };
      }
    } catch {
      // Waveform optional on preview error
    }
  }
  return asset;
}

export type ExportFormat = 'mp4' | 'mov' | 'gif' | 'wav' | 'mp3';

export async function startExportRender(
  project: TlalneProject,
  options: {
    outputName: string;
    codec: 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264';
    width: number;
    height: number;
    fps: number;
    crf: number;
    burnSubtitles: boolean;
    format?: ExportFormat;
  }
): Promise<ExportJobStatus> {
  const res = await fetch(`${WORKER_BASE_URL}/api/export/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, ...options }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo iniciar la exportación');
  }
  return (await res.json()) as ExportJobStatus;
}

export async function pollExportJob(jobId: string): Promise<ExportJobStatus> {
  const res = await fetch(`${WORKER_BASE_URL}/api/export/jobs/${jobId}`);
  if (!res.ok) {
    throw new Error('No se pudo consultar el progreso de exportación');
  }
  return (await res.json()) as ExportJobStatus;
}

// --- Fase 4: Subtítulos Whisper y silencios ---

export async function startSubtitleJob(payload: {
  assetId: string;
  trackId?: string;
  language: string;
  modelSize: 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo';
  wordTimestamps: boolean;
  vadFilter?: boolean;
  maxWordsPerCue: number;
  sourceInSec?: number;
  sourceOutSec?: number;
  timelineOffsetSec?: number;
}): Promise<SubtitleJobStatus> {
  requireFile(payload.assetId);
  const res = await fetch(`${WORKER_BASE_URL}/api/subtitles/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo iniciar la transcripción Whisper');
  }
  return (await res.json()) as SubtitleJobStatus;
}

export async function pollSubtitleJob(jobId: string): Promise<SubtitleJobStatus> {
  const res = await fetch(`${WORKER_BASE_URL}/api/subtitles/jobs/${jobId}`);
  if (!res.ok) {
    throw new Error('No se pudo consultar el progreso de subtítulos');
  }
  return (await res.json()) as SubtitleJobStatus;
}

export async function detectAssetSilences(
  assetId: string,
  noiseDb = -35,
  minDurationSec = 0.45
): Promise<SilenceInterval[]> {
  requireFile(assetId);
  const res = await fetch(`${WORKER_BASE_URL}/api/subtitles/detect-silences`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetId, noiseDb, minDurationSec }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudieron detectar los silencios');
  }
  const data = (await res.json()) as { silences: SilenceInterval[] };
  return data.silences;
}

/** Procesa el audio de un tramo con sus efectos y devuelve la dirección del resultado. */
export interface LoudnessReading {
  integrated: number | null;
  range: number | null;
  peak: number | null;
  history: number[];
}

export async function measureAudio(payload: Parameters<typeof processAudio>[0], signal: AbortSignal): Promise<LoudnessReading> {
  requireFile(payload.assetId);
  const response = await fetch(`${WORKER_BASE_URL}/api/audio/loudness`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'No se pudo medir el audio');
  return data;
}

export async function processAudio(payload: { assetId: string; sourcePath: string; startSec: number; endSec: number; effects: EffectEntry[] }): Promise<string> {
  requireFile(payload.assetId);
  const res = await fetch(`${WORKER_BASE_URL}/api/audio/process`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; detail?: unknown };
  if (!res.ok || !data.url) throw new Error(typeof data.detail === 'string' ? data.detail : 'No se pudo procesar el audio');
  return resolveWorkerUrl(data.url)!;
}

export async function exportSubtitlesFile(payload: {
  format: 'srt' | 'ass';
  cues: SubtitleCue[];
  style: SubtitleStyle;
  width: number;
  height: number;
}): Promise<string> {
  const res = await fetch(`${WORKER_BASE_URL}/api/subtitles/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudieron exportar los subtítulos');
  }
  return await res.text();
}

// --- Fase 5: Eliminación de fondo sin pantalla verde (RVM / BiRefNet ONNX) ---

export async function fetchMattingPreviewFrame(payload: {
  assetId: string;
  timeSec: number;
  mode: MattingMode;
  featherPx: number;
  choke: number;
}): Promise<{ blobUrl: string; provider: string }> {
  requireFile(payload.assetId);
  const res = await fetch(`${WORKER_BASE_URL}/api/matting/preview-frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo generar la vista previa del recorte IA');
  }
  const provider = res.headers.get('X-Matting-Provider') ?? 'ONNX';
  const blob = await res.blob();
  return { blobUrl: URL.createObjectURL(blob), provider };
}

export async function startMattingJob(payload: {
  assetId: string;
  mode: MattingMode;
  featherPx: number;
  choke: number;
  backgroundMode: MattingBgMode;
  blurStrength: number;
  backgroundColor: string;
  sourceInSec?: number;
  sourceOutSec?: number;
}): Promise<MattingJobStatus> {
  requireFile(payload.assetId);
  const res = await fetch(`${WORKER_BASE_URL}/api/matting/remove-bg`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo iniciar la eliminación de fondo');
  }
  return (await res.json()) as MattingJobStatus;
}

/** Estas funciones leen el archivo original, que una secuencia anidada no tiene. */
function requireFile(assetId: string) {
  if (assetId.startsWith('seq_')) throw new Error('Esto trabaja sobre archivos: abre la secuencia y aplícalo a sus clips.');
}

export interface ObjectRegion {
  /** Recuadro en fracciones de la imagen original. */
  x: number;
  y: number;
  w: number;
  h: number;
  add: boolean;
}

interface ObjectMaskPayload {
  assetId: string;
  featherPx?: number;
  choke?: number;
  regions: ObjectRegion[];
  timeSec: number;
  invert: boolean;
  sourceInSec?: number;
  sourceOutSec?: number;
}

async function postObjectMask(path: string, payload: ObjectMaskPayload): Promise<Response> {
  requireFile(payload.assetId);
  const res = await fetch(`${WORKER_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, timeSec: Math.max(0, payload.timeSec) }),
  }).catch(() => {
    throw new Error('El motor local no responde. La máscara de objeto lo necesita encendido.');
  });
  if (!res.ok) {
    const detail = await res.json().then((d: { detail?: unknown }) => d.detail, () => null);
    throw new Error(typeof detail === 'string' ? detail : 'No se pudo crear la máscara de objeto.');
  }
  return res;
}

/** Selección en un cuadro: imagen blanca con la máscara en su transparencia. */
export async function previewObjectMask(payload: ObjectMaskPayload): Promise<string> {
  return URL.createObjectURL(await (await postObjectMask('/api/matting/object/preview', payload)).blob());
}

export async function startObjectMask(payload: ObjectMaskPayload): Promise<MattingJobStatus> {
  return (await (await postObjectMask('/api/matting/object', payload)).json()) as MattingJobStatus;
}

export async function pollMattingJob(jobId: string): Promise<MattingJobStatus> {
  const res = await fetch(`${WORKER_BASE_URL}/api/matting/jobs/${jobId}`);
  if (!res.ok) {
    throw new Error('No se pudo consultar el progreso de recorte IA');
  }
  return (await res.json()) as MattingJobStatus;
}

// --- Fase 3: LUTs .cube (Dialéktico + personalizados) ---

export interface LutItem {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  url: string;
}

export async function fetchLuts(): Promise<LutItem[]> {
  try {
    const res = await fetch(`${WORKER_BASE_URL}/api/luts`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return [];
    const data = (await res.json()) as { luts: LutItem[] };
    return data.luts ?? [];
  } catch {
    return [];
  }
}

export async function uploadCustomLut(file: File): Promise<LutItem> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${WORKER_BASE_URL}/api/luts/upload`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo subir la LUT .cube');
  }
  return (await res.json()) as LutItem;
}

export async function fetchLutContent(lutId: string): Promise<string | null> {
  try {
    const res = await fetch(`${WORKER_BASE_URL}/api/luts/${lutId}`);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

// --- Fase 6: Interoperabilidad OpenTimelineIO / Premiere Pro XML / CMX 3600 EDL ---

export async function exportInteropProject(project: TlalneProject, format: 'otio' | 'xml' | 'edl'): Promise<string> {
  const res = await fetch(`${WORKER_BASE_URL}/api/interop/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, format }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `No se pudo exportar a .${format}`);
  }
  return await res.text();
}

export async function importInteropFile(file: File): Promise<TlalneProject> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${WORKER_BASE_URL}/api/interop/import-file`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || 'No se pudo importar la secuencia OTIO/XML');
  }
  return (await res.json()) as TlalneProject;
}
