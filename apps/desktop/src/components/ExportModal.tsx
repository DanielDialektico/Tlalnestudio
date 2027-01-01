import { useEffect, useMemo, useState } from 'react';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { getDesktopApi } from '../services/desktopBridge';
import {
  pollExportJob,
  resolveWorkerUrl,
  startExportRender,
  type ExportJobStatus,
  type WorkerHealth,
} from '../services/workerClient';

interface ExportModalProps {
  open: boolean;
  health: WorkerHealth | null;
  onClose: () => void;
}

const EXPORT_PRESETS = [
  { id: 'match', label: 'Igual que la secuencia', width: 0, height: 0, fps: 0 },
  { id: 'yt-1080', label: 'YouTube 1080p (1920×1080 · 30 fps)', width: 1920, height: 1080, fps: 30 },
  { id: 'yt-720', label: 'Web ligero 720p (1280×720 · 30 fps)', width: 1280, height: 720, fps: 30 },
  { id: 'yt-4k', label: 'YouTube 4K (3840×2160 · 30 fps)', width: 3840, height: 2160, fps: 30 },
  { id: 'reels', label: 'Reels / Stories / TikTok (1080×1920 · 30 fps)', width: 1080, height: 1920, fps: 30 },
  { id: 'feed', label: 'Feed Dialéktico 4:5 (1080×1350 · 30 fps)', width: 1080, height: 1350, fps: 30 },
];

export function ExportModal({ open, health, onClose }: ExportModalProps) {
  const project = useEditorStore((s) => s.project);
  const [presetId, setPresetId] = useState('match');
  const [codec, setCodec] = useState<'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264'>('auto');
  const [crf, setCrf] = useState(20);
  const [fpsOverride, setFpsOverride] = useState(project.settings.fps);
  const [outputName, setOutputName] = useState(project.name);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [job, setJob] = useState<ExportJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const duration = useMemo(() => getProjectDuration(project.clips, project.subtitleCues, project.overlays), [project.clips, project.subtitleCues, project.overlays]);

  useEffect(() => {
    setOutputName(project.name);
    setFpsOverride(project.settings.fps);
  }, [project.name, project.settings.fps, open]);

  useEffect(() => {
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await pollExportJob(job.jobId);
        setJob(updated);
      } catch (err) {
        setError((err as Error).message);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [job]);

  if (!open) return null;

  const chosenPreset = EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0];
  const outWidth = chosenPreset.width || project.settings.width;
  const outHeight = chosenPreset.height || project.settings.height;
  const outFps = chosenPreset.fps || fpsOverride || project.settings.fps;

  // Estimación aproximada del tamaño en MB según resolución y CQ
  const pixelsFactor = (outWidth * outHeight) / (1920 * 1080);
  const qualityFactor = Math.pow(2, (20 - crf) / 6);
  const estMb = Math.max(0.2, duration * 1.1 * pixelsFactor * qualityFactor);

  const handleExport = async () => {
    setError(null);
    setJob(null);
    try {
      const created = await startExportRender(project, {
        outputName: outputName || project.name,
        codec,
        width: outWidth,
        height: outHeight,
        fps: outFps,
        crf,
        burnSubtitles,
      });
      setJob(created);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const downloadHref = resolveWorkerUrl(job?.downloadUrl);
  const desktop = getDesktopApi();

  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Exportar video">
      <div className="tl-modal" style={{ width: 'min(580px, 94vw)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="dk-tab dk-tab--oro">Exportar · Medios FFmpeg</span>
          <button type="button" className="dk-btn-ghost" onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 12 }}>
          <img src="./brand/characters/kagnadi_1.png" alt="Kagnadi" className="dk-pixel-icon" width={48} />
          <div className="dk-dialog dk-dialog--kagnadi" style={{ flex: 1 }}>
            <span className="dk-tab dk-tab--oro" style={{ fontSize: 12, padding: '2px 8px', marginBottom: 4 }}>
              Kagnadi
            </span>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--texto-suave)' }}>
              {health?.capabilities.nvenc
                ? `Aceleración lista en ${health.hardware.gpuName ?? 'GPU'} (${health.hardware.nvencEncoders.join(', ')}).`
                : health
                ? 'Worker activo sin NVENC: usaré libx264.'
                : 'Worker local desconectado.'}
            </p>
          </div>
        </div>

        <label className="tl-field">
          <span>Archivo</span>
          <input className="tl-select" style={{ gridColumn: 'span 2' }} value={outputName} onChange={(e) => setOutputName(e.target.value)} />
        </label>

        <label className="tl-field">
          <span>Preset</span>
          <select className="tl-select" style={{ gridColumn: 'span 2' }} value={presetId} onChange={(e) => setPresetId(e.target.value)}>
            {EXPORT_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>

        <label className="tl-field">
          <span>Códec</span>
          <select
            className="tl-select"
            style={{ gridColumn: 'span 2' }}
            value={codec}
            onChange={(e) => setCodec(e.target.value as 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264')}
          >
            <option value="auto">Automático (H.264 NVENC si disponible)</option>
            <option value="h264_nvenc">H.264 NVENC (RTX hardware)</option>
            <option value="hevc_nvenc">H.265 / HEVC NVENC</option>
            <option value="libx264">H.264 CPU (libx264)</option>
          </select>
        </label>

        <label className="tl-field">
          <span>FPS</span>
          <select className="tl-select" style={{ gridColumn: 'span 2' }} value={outFps} onChange={(e) => setFpsOverride(Number(e.target.value))}>
            <option value={24}>24 fps (Cine)</option>
            <option value={30}>30 fps (Estándar)</option>
            <option value={60}>60 fps (Fluido)</option>
          </select>
        </label>

        <label className="tl-field">
          <span>Calidad</span>
          <input type="range" min={14} max={32} value={crf} onChange={(e) => setCrf(Number(e.target.value))} />
          <span className="tl-field-val">CQ {crf}</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}>
          <input type="checkbox" checked={burnSubtitles} onChange={(e) => setBurnSubtitles(e.target.checked)} />
          Quemar subtítulos (.ass · {project.subtitleCues.length} bloque(s)) · Overlays Códice Pixel: {project.overlays?.length ?? 0}
        </label>

        <div style={{ marginTop: 10, padding: '6px 10px', background: 'var(--noche)', fontSize: 11, color: 'var(--texto-suave)', display: 'flex', justifyContent: 'space-between' }}>
          <span>Salida: <strong>{outWidth}×{outHeight}</strong> · {outFps} fps · AAC 192 kbps</span>
          <span>Duración: {duration.toFixed(1)}s · ~{estMb.toFixed(1)} MB</span>
        </div>

        {error && <div className="tl-note-box" style={{ borderLeftColor: 'var(--senal)' }}>{error}</div>}

        {job && (
          <div style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span>
                Estado: <strong>{job.status}</strong> ({job.encoderUsed})
              </span>
              <span>{Math.round(job.progress * 100)}%</span>
            </div>
            <div className="tl-progress-track">
              <div className="tl-progress-fill" style={{ width: `${Math.round(job.progress * 100)}%` }} />
            </div>
            {job.error && <div style={{ color: 'var(--senal)', fontSize: 12 }}>{job.error}</div>}
            {job.status === 'completed' && (
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {desktop && job.outputPath && (
                  <button type="button" className="dk-btn-primary" onClick={() => void desktop.revealPath(job.outputPath!)}>
                    Abrir carpeta del MP4
                  </button>
                )}
                {downloadHref && (
                  <a href={downloadHref} download className="dk-btn-ghost" style={{ textDecoration: 'none' }}>
                    Guardar copia MP4
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button
            type="button"
            className="dk-btn-primary"
            disabled={!health || project.clips.length === 0 || job?.status === 'running'}
            onClick={() => void handleExport()}
          >
            {job?.status === 'running' ? 'Renderizando...' : 'Iniciar exportación'}
          </button>
        </div>
      </div>
    </div>
  );
}
