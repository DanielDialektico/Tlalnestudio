import { useRef } from 'react';
import { useEditorStore } from '../store/editorStore';
import { exportInteropProject, importInteropFile, type WorkerHealth } from '../services/workerClient';
import { ASPECT_PRESETS, type TlalneProject } from '../types/project';

interface TopBarProps {
  health: WorkerHealth | null;
  onOpenExport: () => void;
  onOpenShortcuts: () => void;
}

export function TopBar({ health, onOpenExport, onOpenShortcuts }: TopBarProps) {
  const project = useEditorStore((s) => s.project);
  const setProjectName = useEditorStore((s) => s.setProjectName);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const newProject = useEditorStore((s) => s.newProject);
  const loadProject = useEditorStore((s) => s.loadProject);
  const serializeProject = useEditorStore((s) => s.serializeProject);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activePreset =
    ASPECT_PRESETS.find((p) => p.width === project.settings.width && p.height === project.settings.height)?.id ??
    'youtube-1080';

  const downloadText = (content: string, filename: string, mime = 'text/plain;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    const safe = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
    downloadText(serializeProject(), `${safe}.tlalne`, 'application/json');
    setStatusMessage(`Proyecto guardado: ${safe}.tlalne`);
  };

  const handleOpenFile = async (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.otio') || lower.endsWith('.xml')) {
        if (!health) {
          setStatusMessage('Enciende el worker local para importar secuencias .otio / Premiere .xml.');
          return;
        }
        const imported = await importInteropFile(file);
        loadProject(imported);
        setStatusMessage(`Importada secuencia: ${imported.name}`);
        return;
      }
      const parsed = JSON.parse(await file.text()) as TlalneProject;
      loadProject(parsed);
    } catch (err) {
      setStatusMessage(`Error abriendo archivo: ${(err as Error).message}`);
    }
  };

  const handleInteropExport = async (format: string) => {
    if (!format) return;
    if (!health) {
      setStatusMessage('Enciende el worker local para exportar OTIO / XML / EDL.');
      return;
    }
    try {
      const fmt = format as 'otio' | 'xml' | 'edl';
      const content = await exportInteropProject(project, fmt);
      const safe = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
      downloadText(content, `${safe}.${fmt}`);
      setStatusMessage(`Secuencia exportada a ${safe}.${fmt}`);
    } catch (err) {
      setStatusMessage(`Error exportando: ${(err as Error).message}`);
    }
  };

  return (
    <header className="tl-topbar">
      <div className="tl-brand">
        <img
          src="/brand/isotipo-ia.svg"
          alt="Dialéktico"
          className="tl-brand-iso dk-pixel-icon"
          width={24}
          height={24}
        />
        <span className="tl-brand-title">TLALNESTUDIO</span>
        <span className="tl-brand-sep">|</span>
        <input
          className="tl-project-name"
          aria-label="Nombre del proyecto"
          value={project.name}
          onChange={(e) => setProjectName(e.target.value)}
        />
      </div>

      <div className="tl-topbar-actions">
        <button className="dk-btn-ghost" type="button" onClick={() => newProject()}>
          Nuevo
        </button>
        <button
          className="dk-btn-ghost"
          type="button"
          title="Abrir .tlalne, OpenTimelineIO (.otio) o Premiere XML (.xml)"
          onClick={() => fileInputRef.current?.click()}
        >
          Abrir
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".tlalne,.json,.otio,.xml"
          hidden
          onChange={(e) => {
            void handleOpenFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button className="dk-btn-ghost" type="button" onClick={handleSave}>
          Guardar
        </button>
        <select
          className="tl-select"
          aria-label="Exportar secuencia interoperable"
          defaultValue=""
          onChange={(e) => {
            void handleInteropExport(e.target.value);
            e.target.value = '';
          }}
        >
          <option value="" disabled>
            Interop...
          </option>
          <option value="otio">OpenTimelineIO (.otio)</option>
          <option value="xml">Premiere XML (.xml)</option>
          <option value="edl">CMX 3600 (.edl)</option>
        </select>

        <select
          className="tl-select"
          aria-label="Formato de secuencia"
          value={activePreset}
          onChange={(e) => {
            const preset = ASPECT_PRESETS.find((p) => p.id === e.target.value);
            if (preset) updateSettings({ width: preset.width, height: preset.height, fps: preset.fps });
          }}
        >
          {ASPECT_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        <button className="dk-btn-ghost" type="button" title="Personalizar atajos de teclado" onClick={onOpenShortcuts}>
          Atajos
        </button>

        <div
          className="tl-gpu-badge"
          title={
            health
              ? `FFmpeg: ${health.hardware.ffmpegVersion ?? 'N/A'}\nEncoders NVENC: ${health.hardware.nvencEncoders.join(', ') || 'ninguno'}`
              : 'Worker local desconectado — modo preview en navegador'
          }
        >
          <span
            className={`tl-dot ${health?.capabilities.nvenc ? 'tl-dot--nvenc' : health ? 'tl-dot--ok' : ''}`}
          />
          {health
            ? health.capabilities.nvenc
              ? `${health.hardware.gpuName ?? 'GPU'} · NVENC`
              : 'Worker · x264'
            : 'Offline'}
        </div>

        <button className="dk-btn-primary" type="button" onClick={onOpenExport}>
          Exportar
        </button>
      </div>
    </header>
  );
}
