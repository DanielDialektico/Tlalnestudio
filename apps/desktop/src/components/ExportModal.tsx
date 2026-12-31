import { useEffect, useState } from 'react';
import { useEditorStore } from '../store/editorStore';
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

export function ExportModal({ open, health, onClose }: ExportModalProps) {
  const project = useEditorStore((s) => s.project);
  const [codec, setCodec] = useState<'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264'>('auto');
  const [crf, setCrf] = useState(20);
  const [outputName, setOutputName] = useState(project.name);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [job, setJob] = useState<ExportJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOutputName(project.name);
  }, [project.name, open]);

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

  const handleExport = async () => {
    setError(null);
    setJob(null);
    try {
      const created = await startExportRender(project, {
        outputName: outputName || project.name,
        codec,
        width: project.settings.width,
        height: project.settings.height,
        fps: project.settings.fps,
        crf,
        burnSubtitles,
      });
      setJob(created);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const downloadHref = resolveWorkerUrl(job?.downloadUrl);

  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Exportar video">
      <div className="tl-modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="dk-tab dk-tab--oro">Exportar · FFmpeg</span>
          <button type="button" className="dk-btn-ghost" onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 12 }}>
          <img src="/brand/characters/kagnadi_1.png" alt="Kagnadi" className="dk-pixel-icon" width={52} />
          <div className="dk-dialog dk-dialog--kagnadi" style={{ flex: 1 }}>
            <span className="dk-tab dk-tab--oro" style={{ fontSize: 12, padding: '2px 8px', marginBottom: 4 }}>
              Kagnadi
            </span>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--texto-suave)' }}>
              {health?.capabilities.nvenc
                ? `Aceleración lista en ${health.hardware.gpuName ?? 'GPU'} (${health.hardware.nvencEncoders.join(', ')}).`
                : health
                ? 'Worker activo sin NVENC: usaré libx264.'
                : 'El worker local no está encendido. Ejecuta .\\scripts\\dev.ps1 para exportar con FFmpeg NVENC.'}
            </p>
          </div>
        </div>

        <label className="tl-field">
          <span>Archivo</span>
          <input
            className="tl-select"
            style={{ gridColumn: 'span 2' }}
            value={outputName}
            onChange={(e) => setOutputName(e.target.value)}
          />
        </label>

        <label className="tl-field">
          <span>Códec</span>
          <select
            className="tl-select"
            style={{ gridColumn: 'span 2' }}
            value={codec}
            onChange={(e) => setCodec(e.target.value as 'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264')}
          >
            <option value="auto">Automático (NVENC si disponible)</option>
            <option value="h264_nvenc">H.264 NVENC (RTX)</option>
            <option value="hevc_nvenc">H.265 / HEVC NVENC</option>
            <option value="libx264">H.264 CPU (libx264)</option>
          </select>
        </label>

        <label className="tl-field">
          <span>Calidad</span>
          <input type="range" min={14} max={32} value={crf} onChange={(e) => setCrf(Number(e.target.value))} />
          <span className="tl-field-val">CQ {crf}</span>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={burnSubtitles}
            onChange={(e) => setBurnSubtitles(e.target.checked)}
          />
          Quemar subtítulos en el video (.ass · {project.subtitleCues.length} bloque(s))
        </label>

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
            {job.status === 'completed' && downloadHref && (
              <a
                href={downloadHref}
                download
                className="dk-btn-primary"
                style={{ display: 'inline-block', textDecoration: 'none', marginTop: 6 }}
              >
                Descargar MP4
              </a>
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
