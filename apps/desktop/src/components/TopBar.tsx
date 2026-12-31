import { useRef } from 'react';
import { useEditorStore } from '../store/editorStore';
import { ASPECT_PRESETS, type TlalneProject } from '../types/project';
import type { WorkerHealth } from '../services/workerClient';

interface TopBarProps {
  health: WorkerHealth | null;
  onOpenExport: () => void;
}

export function TopBar({ health, onOpenExport }: TopBarProps) {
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

  const handleSave = () => {
    const json = serializeProject();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safe = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
    a.href = url;
    a.download = `${safe}.tlalne`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Proyecto guardado: ${safe}.tlalne`);
  };

  const handleOpenFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as TlalneProject;
      loadProject(parsed);
    } catch {
      setStatusMessage('Error: archivo .tlalne inválido');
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
        <button className="dk-btn-ghost" type="button" onClick={() => fileInputRef.current?.click()}>
          Abrir .tlalne
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".tlalne,.json"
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

        <div
          className="tl-gpu-badge"
          title={
            health
              ? `FFmpeg: ${health.hardware.ffmpegVersion ?? 'N/A'}\nEncoders NVENC: ${health.hardware.nvencEncoders.join(', ') || 'ninguno'}`
              : 'Worker local desconectado — modo preview en navegador'
          }
        >
          <span
            className={`tl-dot ${
              health?.capabilities.nvenc ? 'tl-dot--nvenc' : health ? 'tl-dot--ok' : ''
            }`}
          />
          {health
            ? health.capabilities.nvenc
              ? `${health.hardware.gpuName ?? 'GPU'} · NVENC`
              : 'Worker local · x264'
            : 'Sin worker (offline)'}
        </div>

        <button className="dk-btn-primary" type="button" onClick={onOpenExport}>
          Exportar
        </button>
      </div>
    </header>
  );
}
