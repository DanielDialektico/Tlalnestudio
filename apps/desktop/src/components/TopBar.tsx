import { useRef } from 'react';
import { useEditorStore } from '../store/editorStore';
import { getDesktopApi } from '../services/desktopBridge';
import { exportInteropProject, importInteropFile, type WorkerHealth } from '../services/workerClient';
import { ASPECT_PRESETS, type TlalneProject } from '../types/project';

export type WorkspaceTab = 'editing' | 'color' | 'audio' | 'subtitles' | 'ai';

interface TopBarProps {
  health: WorkerHealth | null;
  workspace: WorkspaceTab;
  onSelectWorkspace: (ws: WorkspaceTab) => void;
  onOpenExport: () => void;
  onOpenShortcuts: () => void;
}

export function TopBar({ health, workspace, onSelectWorkspace, onOpenExport, onOpenShortcuts }: TopBarProps) {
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

  const saveText = async (content: string, filename: string, mime = 'text/plain;charset=utf-8') => {
    const desktop = getDesktopApi();
    if (desktop) {
      const saved = await desktop.saveTextFile({ defaultName: filename, content });
      if (saved) setStatusMessage(`Guardado en: ${saved}`);
      return;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Archivo guardado: ${filename}`);
  };

  const handleSave = () => {
    const safe = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
    void saveText(serializeProject(), `${safe}.tlalne`, 'application/json');
  };

  const handleOpenClick = async () => {
    const desktop = getDesktopApi();
    if (desktop) {
      const picked = await desktop.openProjectFile();
      if (!picked) return;
      const bytes = Uint8Array.from(atob(picked.base64), (c) => c.charCodeAt(0));
      const file = new File([bytes], picked.name);
      await handleOpenFile(file);
      return;
    }
    fileInputRef.current?.click();
  };

  const handleOpenFile = async (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.otio') || lower.endsWith('.xml') || lower.endsWith('.prproj')) {
        if (!health) {
          setStatusMessage('Enciende el worker local para importar .otio / Premiere .xml / .prproj.');
          return;
        }
        const imported = await importInteropFile(file);
        loadProject(imported);
        setStatusMessage(`Importado proyecto: ${imported.name}`);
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
      await saveText(content, `${safe}.${fmt}`);
    } catch (err) {
      setStatusMessage(`Error exportando: ${(err as Error).message}`);
    }
  };

  return (
    <header className="tl-topbar">
      <div className="tl-brand">
        <img
          src="./brand/isotipo-ia.svg"
          alt="Dialéktico"
          className="tl-brand-iso dk-pixel-icon"
          width={24}
          height={24}
        />
        <span className="tl-brand-title">TLALNESTUDIO</span>
        <input
          className="tl-project-name"
          aria-label="Nombre del proyecto"
          value={project.name}
          onChange={(e) => setProjectName(e.target.value)}
        />
      </div>

      <nav className="tl-workspaces" aria-label="Espacios de trabajo">
        {(
          [
            { id: 'editing', label: 'Edición' },
            { id: 'color', label: 'Color' },
            { id: 'audio', label: 'Audio' },
            { id: 'subtitles', label: 'Subtítulos' },
            { id: 'ai', label: 'IA Fondo' },
          ] as { id: WorkspaceTab; label: string }[]
        ).map((ws) => (
          <button
            key={ws.id}
            type="button"
            className={`tl-ws-btn ${workspace === ws.id ? 'active' : ''}`}
            onClick={() => onSelectWorkspace(ws.id)}
          >
            {ws.label}
          </button>
        ))}
      </nav>

      <div className="tl-topbar-actions">
        <button className="dk-btn-ghost" type="button" onClick={() => newProject()}>
          Nuevo
        </button>
        <button
          className="dk-btn-ghost"
          type="button"
          title="Abrir .tlalne, Premiere Pro (.prproj / .xml) u OpenTimelineIO (.otio)"
          onClick={() => void handleOpenClick()}
        >
          Abrir
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".tlalne,.json,.otio,.xml,.prproj"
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
              ? `GPU: ${health.hardware.gpuName ?? 'N/A'}\nNVENC: ${health.hardware.nvencEncoders.join(', ') || 'ninguno'}`
              : 'Worker local desconectado'
          }
        >
          <span className={`tl-dot ${health?.capabilities.nvenc ? 'tl-dot--nvenc' : health ? 'tl-dot--ok' : ''}`} />
          {health?.capabilities.nvenc ? 'RTX · NVENC' : health ? 'Worker' : 'Offline'}
        </div>

        <button className="dk-btn-primary" type="button" onClick={onOpenExport}>
          Exportar
        </button>
      </div>
    </header>
  );
}
