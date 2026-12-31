import type { MediaAsset, TlalneProject } from '../types/project';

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
    mattingOnnx: boolean;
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
  options: { outputName: string; codec: 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264'; width: number; height: number; fps: number; crf: number }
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

export async function requestSubtitleContract(assetId: string): Promise<{ status: string; message: string; installCommand?: string }> {
  const res = await fetch(`${WORKER_BASE_URL}/api/subtitles/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetId, language: 'es', modelSize: 'large-v3-turbo', wordTimestamps: true }),
  });
  return (await res.json()) as { status: string; message: string; installCommand?: string };
}

export async function requestMattingContract(
  assetId: string,
  mode: 'fast_rvm' | 'quality_birefnet',
  featherPx: number,
  choke: number
): Promise<{ status: string; message: string; installCommand?: string }> {
  const res = await fetch(`${WORKER_BASE_URL}/api/matting/remove-bg`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assetId, mode, featherPx, choke }),
  });
  return (await res.json()) as { status: string; message: string; installCommand?: string };
}
