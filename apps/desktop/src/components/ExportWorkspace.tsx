import { useEffect, useMemo, useState } from 'react';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { projectForExport, sequenceRange } from '../engine/sequence';
import { getDesktopApi } from '../services/desktopBridge';
import {
  exportInteropProject,
  pollExportJob,
  resolveWorkerUrl,
  startExportRender,
  type ExportFormat,
  type ExportJobStatus,
  type WorkerHealth,
} from '../services/workerClient';
import { ProgramMonitor } from './ProgramMonitor';

interface ExportWorkspaceProps {
  health: WorkerHealth | null;
  onBackToEdit: () => void;
}

const EXPORT_PRESETS = [
  { id: 'match', label: 'Igual que la secuencia', width: 0, height: 0, fps: 0 },
  { id: 'yt-1080', label: 'YouTube 1080p (1920×1080 · 30 fps)', width: 1920, height: 1080, fps: 30 },
  { id: 'yt-720', label: 'Web ligero 720p (1280×720 · 30 fps)', width: 1280, height: 720, fps: 30 },
  { id: 'yt-4k', label: 'YouTube 4K (3840×2160 · 30 fps)', width: 3840, height: 2160, fps: 30 },
  { id: 'reels', label: 'Reels / Stories / TikTok (1080×1920 · 30 fps)', width: 1080, height: 1920, fps: 30 },
  { id: 'feed', label: 'Feed Dialéktico 4:5 (1080×1350 · 30 fps)', width: 1080, height: 1350, fps: 30 },
];

export function ExportWorkspace({ health, onBackToEdit }: ExportWorkspaceProps) {
  const project = useEditorStore((s) => s.project);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const [presetId, setPresetId] = useState('match');
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const audioOnly = format === 'wav' || format === 'mp3';
  const [codec, setCodec] = useState<'auto' | 'h264_nvenc' | 'hevc_nvenc' | 'libx264'>('auto');
  const [crf, setCrf] = useState(20);
  const [fpsOverride, setFpsOverride] = useState(project.settings.fps);
  const [outputName, setOutputName] = useState(project.name);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [job, setJob] = useState<ExportJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fullDuration = useMemo(() => getProjectDuration(project.clips, project.subtitleCues, project.overlays), [project.clips, project.subtitleCues, project.overlays]);
  // Con entrada y salida marcadas se exporta ese rango, como en Premiere; se puede cambiar a toda la secuencia.
  const marked = sequenceRange(project, fullDuration);
  const [wholeSequence, setWholeSequence] = useState(false);
  const range = wholeSequence ? null : marked;
  const duration = range ? range.outSec - range.inSec : fullDuration;

  useEffect(() => {
    setOutputName(project.name);
    setFpsOverride(project.settings.fps);
  }, [project.name, project.settings.fps]);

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

  const chosenPreset = EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0];
  const outWidth = chosenPreset.width || project.settings.width;
  const outHeight = chosenPreset.height || project.settings.height;
  const outFps = chosenPreset.fps || fpsOverride || project.settings.fps;
  const pixelsFactor = (outWidth * outHeight) / (1920 * 1080);
  const qualityFactor = Math.pow(2, (20 - crf) / 6);
  const estMb = Math.max(0.2, duration * 1.1 * pixelsFactor * qualityFactor);

  const handleExport = async () => {
    setError(null);
    setJob(null);
    try {
      const created = await startExportRender(projectForExport(project, range), {
        outputName: outputName || project.name,
        codec,
        width: outWidth,
        height: outHeight,
        fps: outFps,
        crf,
        burnSubtitles,
        format,
      });
      setJob(created);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleInterop = async (fmt: 'otio' | 'xml' | 'edl') => {
    if (!health) return;
    try {
      const content = await exportInteropProject(projectForExport(project, null), fmt);
      const safe = (outputName || project.name).toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
      const desktop = getDesktopApi();
      if (desktop) {
        const saved = await desktop.saveTextFile({ defaultName: `${safe}.${fmt}`, content });
        if (saved) setStatusMessage(`Exportado en ${saved}`);
      } else {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safe}.${fmt}`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const desktop = getDesktopApi();
  const downloadHref = resolveWorkerUrl(job?.downloadUrl);

  return (
    <div className="tl-export-layout">
      {/* Columna 1: Destinos (igual que Premiere Pro 2027) */}
      <aside className="tl-panel">
        <div className="tl-panel-header">
          <span className="dk-tab dk-tab--oro" style={{ fontSize: 12 }}>Destinos</span>
        </div>
        <div className="tl-panel-body">
          <div className="tl-export-dest active">
            <strong>Archivo de medios (.{format})</strong>
            <div style={{ fontSize: 11, color: 'var(--cian)' }}>FFmpeg · {health?.capabilities.nvenc ? 'NVENC RTX' : 'CPU'}</div>
          </div>

          <div className="tl-section-title" style={{ marginTop: 18 }}>INTERCAMBIO NLE</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button type="button" className="dk-btn-ghost" disabled={!health} onClick={() => void handleInterop('xml')}>
              Premiere Pro XML (.xml)
            </button>
            <button type="button" className="dk-btn-ghost" disabled={!health} onClick={() => void handleInterop('otio')}>
              OpenTimelineIO (.otio)
            </button>
            <button type="button" className="dk-btn-ghost" disabled={!health} onClick={() => void handleInterop('edl')}>
              CMX 3600 (.edl)
            </button>
          </div>
        </div>
      </aside>

      {/* Columna 2: Ajustes (igual que Premiere Pro 2027) */}
      <aside className="tl-panel">
        <div className="tl-panel-header">
          <span className="dk-tab" style={{ fontSize: 12 }}>Ajustes · {project.name}</span>
        </div>
        <div className="tl-panel-body dk-scrollbar">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <img src="./brand/characters/kagnadi_1.png" alt="Kagnadi" className="dk-pixel-icon" width={40} />
            <div style={{ fontSize: 11, color: 'var(--texto-suave)' }}>
              {health?.capabilities.nvenc
                ? `Hardware listo: ${health.hardware.gpuName ?? 'GPU NVIDIA'}`
                : 'Renderizado por software (libx264).'}
            </div>
          </div>

          <label className="tl-field">
            <span>Archivo</span>
            <input className="tl-select" style={{ gridColumn: 'span 2' }} value={outputName} onChange={(e) => setOutputName(e.target.value)} />
          </label>

          <label className="tl-field">
            <span>Ajuste</span>
            <select className="tl-select" style={{ gridColumn: 'span 2' }} value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {EXPORT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="tl-field">
            <span>Rango</span>
            <select
              className="tl-select"
              style={{ gridColumn: 'span 2' }}
              value={range ? 'range' : 'all'}
              onChange={(e) => setWholeSequence(e.target.value === 'all')}
            >
              <option value="all">Secuencia completa ({fullDuration.toFixed(1)} s)</option>
              <option value="range" disabled={!marked}>
                {marked ? `De entrada a salida (${(marked.outSec - marked.inSec).toFixed(1)} s)` : 'De entrada a salida (marca I y O)'}
              </option>
            </select>
          </label>

          <label className="tl-field">
            <span>Formato</span>
            <select className="tl-select" style={{ gridColumn: 'span 2' }} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
              <option value="mp4">Vídeo MP4 (H.264 o H.265)</option>
              <option value="mov">QuickTime ProRes 422 HQ (.mov)</option>
              <option value="gif">GIF animado (640 px, 15 fps)</option>
              <option value="wav">Solo audio WAV</option>
              <option value="mp3">Solo audio MP3 (320 kbps)</option>
            </select>
          </label>

          {format === 'mp4' && <label className="tl-field">
            <span>Códec</span>
            <select
              className="tl-select"
              style={{ gridColumn: 'span 2' }}
              value={codec}
              onChange={(e) => setCodec(e.target.value as typeof codec)}
            >
              <option value="auto">Automático (H.264 NVENC)</option>
              <option value="h264_nvenc">H.264 NVENC (Hardware RTX)</option>
              <option value="hevc_nvenc">H.265 / HEVC NVENC</option>
              <option value="libx264">H.264 CPU (libx264)</option>
            </select>
          </label>}

          {!audioOnly && format !== 'gif' && (<label className="tl-field">
            <span>FPS</span>
            <select className="tl-select" style={{ gridColumn: 'span 2' }} value={outFps} onChange={(e) => setFpsOverride(Number(e.target.value))}>
              <option value={24}>24 fps (Cine)</option>
              <option value={30}>30 fps (Estándar)</option>
              <option value={60}>60 fps (Fluido)</option>
            </select>
          </label>)}

          {format === 'mp4' && (<label className="tl-field">
            <span>Calidad</span>
            <input type="range" min={14} max={32} value={crf} onChange={(e) => setCrf(Number(e.target.value))} />
            <span className="tl-field-val">CQ {crf}</span>
          </label>)}

          {!audioOnly && (<label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 12 }}>
            <input type="checkbox" checked={burnSubtitles} onChange={(e) => setBurnSubtitles(e.target.checked)} />
            Quemar subtítulos (.ass · {project.subtitleCues.length})
          </label>)}

          <div style={{ marginTop: 12, fontSize: 11, color: 'var(--gris)' }}>
            Audio Master: {project.audioMaster?.normalizeLufs ? `EBU R128 (${project.audioMaster.targetLufs} LUFS)` : 'Directo'} · Overlays Códice Pixel: {project.overlays?.length ?? 0}
          </div>

          {error && <div className="tl-note-box" style={{ borderLeftColor: 'var(--senal)' }}>{error}</div>}

          {job && (
            <div style={{ marginTop: 12 }}>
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
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  {desktop && job.outputPath && (
                    <button type="button" className="dk-btn-primary" onClick={() => void desktop.revealPath(job.outputPath!)}>
                      Abrir carpeta del archivo
                    </button>
                  )}
                  {downloadHref && (
                    <a href={downloadHref} download className="dk-btn-ghost" style={{ textDecoration: 'none' }}>
                      Guardar copia
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Columna 3: Preview grande + Resumen Origen vs Salida + Botón Exportar (exacto a Premiere Pro 2027) */}
      <section className="tl-export-preview-col">
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <ProgramMonitor />
        </div>

        <div className="tl-export-summary">
          <div>
            <div className="tl-section-title" style={{ marginBottom: 4 }}>ORIGEN</div>
            <div>Vídeo: {project.settings.width}×{project.settings.height} · {project.settings.fps} fps</div>
            <div>Clips: {project.clips.length} · Duración: {duration.toFixed(1)} s</div>
          </div>
          <div>
            <div className="tl-section-title" style={{ marginBottom: 4 }}>SALIDA</div>
            <div>{audioOnly ? 'Solo audio' : format === 'gif' ? 'Vídeo sin audio, hasta 640 px y 15 fps' : `Vídeo: ${outWidth}×${outHeight} · ${outFps} fps`} · {format === 'mp4' ? codec.toUpperCase() : format.toUpperCase()}</div>
            {format === 'mp4' && <div>Audio: AAC 192 kbps · Tamaño estimado: <strong>~{estMb.toFixed(1)} MB</strong></div>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="dk-btn-ghost" onClick={onBackToEdit}>
              ← Volver a Editar
            </button>
            <button
              type="button"
              className="dk-btn-primary"
              disabled={!health || project.clips.length === 0 || job?.status === 'running'}
              onClick={() => void handleExport()}
            >
              {job?.status === 'running' ? 'Exportando...' : `Exportar ${format.toUpperCase()}`}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
