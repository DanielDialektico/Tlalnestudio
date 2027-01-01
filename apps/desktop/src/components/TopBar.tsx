import { useRef } from 'react';
import { projectForExport } from '../engine/sequence';
import { useCommands } from '../services/commandBus';
import { hasUnsavedChanges, useEditorStore } from '../store/editorStore';
import { confirmDiscardChanges, saveProject } from '../services/projectFile';
import { discardRecovery } from '../services/recovery';
import { getDesktopApi } from '../services/desktopBridge';
import { exportInteropProject, importInteropFile, type WorkerHealth } from '../services/workerClient';
import { WorkspaceSelect } from './WorkspaceSelect';
import { ASPECT_PRESETS, type TlalneProject } from '../types/project';

export type PremiereMode = 'import' | 'edit' | 'color' | 'export';

interface TopBarProps {
  health: WorkerHealth | null;
  mode: PremiereMode;
  onSelectMode: (mode: PremiereMode) => void;
  onOpenShortcuts: () => void;
}

export function TopBar({
  health,
  mode,
  onSelectMode,
  onOpenShortcuts,
}: TopBarProps) {
  const project = useEditorStore((s) => s.project);
  const setProjectName = useEditorStore((s) => s.setProjectName);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const newProject = useEditorStore((s) => s.newProject);
  const loadProject = useEditorStore((s) => s.loadProject);
  const unsaved = useEditorStore(hasUnsavedChanges);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activePreset =
    ASPECT_PRESETS.find((p) => p.width === project.settings.width && p.height === project.settings.height)?.id ??
    'custom';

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

  const handleNew = async () => {
    if (!(await confirmDiscardChanges())) return;
    newProject();
    void discardRecovery();
  };

  const handleOpenClick = async () => {
    const desktop = getDesktopApi();
    if (desktop) {
      const picked = await desktop.openProjectFile();
      if (!picked) return;
      const bytes = Uint8Array.from(atob(picked.base64), (c) => c.charCodeAt(0));
      const file = new File([bytes], picked.name);
      await handleOpenFile(file, picked.filePath);
      return;
    }
    fileInputRef.current?.click();
  };

  useCommands({
    'project.open': () => void handleOpenClick(),
    'project.new': () => void handleNew(),
    'project.interop': (format) => void handleInteropExport(format as string),
  });

  const handleOpenFile = async (file: File | undefined, filePath: string | null = null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.otio') || lower.endsWith('.xml') || lower.endsWith('.prproj')) {
        if (!health) {
          setStatusMessage('Enciende el worker local para importar .otio / Premiere .xml / .prproj.');
          return;
        }
        const imported = await importInteropFile(file);
        if (!(await confirmDiscardChanges())) return;
        // Sin ruta: guardar nunca debe sobrescribir el archivo de Premiere / OTIO original.
        loadProject(imported, { dirty: true });
        setStatusMessage(`Importado proyecto: ${imported.name}`);
        return;
      }
      const parsed = JSON.parse(await file.text()) as TlalneProject;
      if (![parsed?.assets, parsed?.tracks, parsed?.clips, parsed?.subtitleCues].every(Array.isArray)) {
        throw new Error('no es un proyecto de Tlalnestudio');
      }
      if (!(await confirmDiscardChanges())) return;
      loadProject(parsed, { path: filePath });
      void discardRecovery();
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
      const content = await exportInteropProject(projectForExport(project, null), fmt);
      const safe = project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'proyecto';
      await saveText(content, `${safe}.${fmt}`);
    } catch (err) {
      setStatusMessage(`Error exportando: ${(err as Error).message}`);
    }
  };

  return (
    <header className="tl-topbar">
      {/* Izquierda: Identidad Dialéktico + 4 etapas estilo Premiere Pro 2027 */}
      <div className="tl-topbar-left">
        <div className="tl-brand" title="Tlalnestudio · Dialéktico Códice Pixel">
          <img
            src="./brand/isotipo-ia.svg"
            alt="Dialéktico"
            className="tl-brand-iso dk-pixel-icon"
            width={22}
            height={22}
          />
          <span className="tl-brand-title">TLALNESTUDIO</span>
        </div>

        <nav className="tl-mode-nav" aria-label="Modos principales estilo Premiere">
          {(
            [
              { id: 'import', label: 'Importar' },
              { id: 'edit', label: 'Editar' },
              { id: 'color', label: 'Color' },
              { id: 'export', label: 'Exportar' },
            ] as { id: PremiereMode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              className={`tl-mode-btn ${mode === m.id ? 'active' : ''}`}
              onClick={() => onSelectMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </nav>

        {mode === 'edit' && <WorkspaceSelect />}
      </div>

      {/* Centro: Nombre del proyecto (como Premiere Pro 2027) */}
      <div className="tl-topbar-center">
        <input
          className="tl-project-name"
          aria-label="Nombre del proyecto"
          value={project.name}
          onChange={(e) => setProjectName(e.target.value)}
        />
        <span
          className="tl-unsaved-dot"
          role="status"
          aria-label={unsaved ? 'Cambios sin guardar' : 'Proyecto guardado'}
          title={unsaved ? 'Cambios sin guardar' : 'Sin cambios pendientes'}
          style={{ visibility: unsaved ? 'visible' : 'hidden' }}
        >
          ●
        </span>
      </div>

      {/* Derecha: Acciones de archivo, formato, atajos, estado GPU */}
      <div className="tl-topbar-actions">
        <button className="dk-btn-ghost tl-top-compact-btn" type="button" onClick={() => void handleNew()}>
          Nuevo
        </button>
        <button
          className="dk-btn-ghost tl-top-compact-btn"
          type="button"
          title="Abrir .tlalne, Premiere Pro (.prproj / .xml) u OpenTimelineIO (.otio) (Ctrl+O)"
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
        <button className="dk-btn-ghost tl-top-compact-btn" type="button" title="Guardar proyecto (Ctrl+S)" onClick={() => void saveProject()}>
          Guardar
        </button>
        <button
          className="dk-btn-ghost tl-top-compact-btn"
          type="button"
          title="Guardar en otro archivo (Ctrl+Shift+S)"
          onClick={() => void saveProject({ saveAs: true })}
        >
          Guardar como
        </button>
        <select
          className="tl-select tl-top-compact-sel"
          aria-label="Exportar secuencia interoperable"
          defaultValue=""
          onChange={(e) => {
            void handleInteropExport(e.target.value);
            e.target.value = '';
          }}
        >
          <option value="" disabled>
            Interop
          </option>
          <option value="otio">.otio</option>
          <option value="xml">Premiere .xml</option>
          <option value="edl">CMX .edl</option>
        </select>

        <select
          className="tl-select tl-top-compact-sel"
          aria-label="Formato de secuencia"
          title={`${project.settings.width} × ${project.settings.height} · ${project.settings.fps} fps`}
          value={activePreset}
          onChange={(e) => {
            const preset = ASPECT_PRESETS.find((p) => p.id === e.target.value);
            if (preset) updateSettings({ width: preset.width, height: preset.height, fps: preset.fps });
          }}
        >
          {activePreset === 'custom' && <option value="custom">{project.settings.width} × {project.settings.height}</option>}
          {ASPECT_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        <button className="dk-btn-ghost tl-top-compact-btn" type="button" title="Personalizar atajos de teclado" onClick={onOpenShortcuts}>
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
          {health?.capabilities.nvenc ? 'RTX' : health ? 'CPU' : 'Off'}
        </div>
      </div>
    </header>
  );
}
