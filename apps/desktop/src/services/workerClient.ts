import type { MattingBgMode, MattingMode, MediaAsset, SubtitleCue, SubtitleStyle, TlalneProject } from '../types/project';

export const WORKER_BASE_URL = 'http://127.0.0.1:8765';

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

async function hydrateAssetWaveform(asset: MediaAsset): Promise<MediaAsset> {
  if (asset.waveformUrl) {
    try {
      const wfRes = await fetch(resolveWorkerUrl(asset.waveformUrl)!);
      if (wfRes.ok) {
        const data = (await wfRes.json()) as { peaks?: number[] };
        asset.waveformPeaks = data.peaks ?? [];
      }
    } catch {
      // Waveform optional on preview error
    }
  }
  return asset;
}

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
