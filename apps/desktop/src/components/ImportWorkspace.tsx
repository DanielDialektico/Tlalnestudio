import { useMemo, useRef, useState } from 'react';
import { useEditorStore } from '../store/editorStore';
import { getDesktopApi } from '../services/desktopBridge';
import { useCommands } from '../services/commandBus';
import { importMediaPathToWorker, resolveWorkerUrl, uploadMediaToWorker, type WorkerHealth } from '../services/workerClient';
import { ASPECT_PRESETS } from '../types/project';
import { readLocalFallbackAsset } from './MediaBin';

interface ImportWorkspaceProps {
  health: WorkerHealth | null;
  onProceedToEdit: () => void;
}

export function ImportWorkspace({ health, onProceedToEdit }: ImportWorkspaceProps) {
  const project = useEditorStore((s) => s.project);
  const setProjectName = useEditorStore((s) => s.setProjectName);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const importAsset = useEditorStore((s) => s.importAsset);
  const addClipToTrack = useEditorStore((s) => s.addClipToTrack);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);

  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'audio' | 'image'>('all');
  const [query, setQuery] = useState('');
  const [cardSize, setCardSize] = useState(190);
  const [autoAddToTimeline, setAutoAddToTimeline] = useState(true);
  const [importing, setImporting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activePreset =
    ASPECT_PRESETS.find((p) => p.width === project.settings.width && p.height === project.settings.height)?.id ??
    'youtube-1080';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return project.assets.filter((a) => {
      if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [project.assets, kindFilter, query]);

  const handleNativeImport = async () => {
    const desktop = getDesktopApi();
    if (!desktop || !health) {
      inputRef.current?.click();
      return;
    }
    const paths = await desktop.openMediaFiles();
    if (paths.length === 0) return;
    setImporting(true);
    try {
      for (const filePath of paths) {
        try {
          const asset = await importMediaPathToWorker(filePath);
          importAsset(asset);
          if (autoAddToTimeline) addClipToTrack(asset.id);
        } catch (err) {
          setStatusMessage(`Error importando ${filePath}: ${(err as Error).message}`);
        }
      }
    } finally {
      setImporting(false);
    }
  };

  useCommands({ 'media.import': () => void handleNativeImport() });

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      for (const file of Array.from(fileList)) {
        const nativePath = (file as File & { path?: string }).path;
        let asset = null;
        if (health && nativePath) {
          try {
            asset = await importMediaPathToWorker(nativePath);
          } catch {
            // Fallback
          }
        }
        if (!asset && health) {
          try {
            asset = await uploadMediaToWorker(file);
          } catch {
            // Fallback
          }
        }
        if (!asset) asset = await readLocalFallbackAsset(file);
        importAsset(asset);
        if (autoAddToTimeline) addClipToTrack(asset.id);
      }
    } finally {
      setImporting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addSelectedAndEdit = () => {
    const targets = selectedIds.length > 0 ? selectedIds : project.assets.map((a) => a.id);
    if (project.clips.length === 0) {
      for (const id of targets) addClipToTrack(id);
    } else if (selectedIds.length > 0) {
      for (const id of selectedIds) addClipToTrack(id);
    }
    onProceedToEdit();
  };

  return (
    <div className="tl-import-layout">
      {/* Izquierda: Filtros locales estilo Premiere Importar */}
      <aside className="tl-panel tl-import-sidebar">
        <div className="tl-panel-header">
          <span className="dk-tab dk-tab--oro" style={{ fontSize: 12 }}>Biblioteca</span>
        </div>
        <div className="tl-panel-body">
          <div className="tl-section-title">FILTROS DE MEDIOS</div>
          {(
            [
              { id: 'all', label: `Todos (${project.assets.length})` },
              { id: 'video', label: `Videos (${project.assets.filter((a) => a.kind === 'video').length})` },
              { id: 'audio', label: `Audios (${project.assets.filter((a) => a.kind === 'audio').length})` },
              { id: 'image', label: `Imágenes (${project.assets.filter((a) => a.kind === 'image').length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tl-import-filter-btn ${kindFilter === item.id ? 'active' : ''}`}
              onClick={() => setKindFilter(item.id)}
            >
              {item.label}
            </button>
          ))}

          <div className="tl-section-title" style={{ marginTop: 18 }}>INGESTA NATIVA</div>
          <button
            type="button"
            className="dk-btn-primary"
            style={{ width: '100%' }}
            disabled={importing}
            onClick={() => void handleNativeImport()}
          >
            {importing ? 'Importando...' : '+ Elegir archivos'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="video/*,audio/*,image/*"
            multiple
            hidden
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </aside>

      {/* Centro: Explorador visual de medios en cuadrícula grande */}
      <section
        className={`tl-import-main ${isDragOver ? 'tl-bin-dragover' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragOver(false);
          void handleFiles(e.dataTransfer.files);
        }}
      >
        <div className="tl-import-toolbar">
          <span className="dk-tab dk-tab--cian" style={{ fontSize: 12 }}>
            Medios del proyecto · {project.name}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={130}
              max={280}
              value={cardSize}
              onChange={(e) => setCardSize(Number(e.target.value))}
              aria-label="Tamaño de tarjetas"
              style={{ width: 110, accentColor: 'var(--cian)' }}
            />
            <input
              type="search"
              className="tl-select"
              placeholder="Buscar archivo..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="tl-panel-body dk-scrollbar">
          {filtered.length === 0 ? (
            <div className="tl-import-empty" onClick={() => void handleNativeImport()} role="button" tabIndex={0}>
              <img src="./brand/characters/mmerf.png" alt="Mmerf" className="dk-pixel-icon" width={58} />
              <div style={{ fontFamily: 'var(--font-pixel)', fontSize: 18, color: 'var(--blanco)' }}>
                Arrastra videos, audios o imágenes aquí
              </div>
              <div style={{ fontSize: 12, color: 'var(--texto-suave)' }}>
                O haz clic para abrir el explorador nativo de Windows (ingesta instantánea sin copiar archivos).
              </div>
            </div>
          ) : (
            <div className="tl-import-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cardSize}px, 1fr))` }}>
              {filtered.map((asset) => {
                const thumb = resolveWorkerUrl(asset.thumbnailUrl);
                const checked = selectedIds.includes(asset.id);
                return (
                  <div
                    key={asset.id}
                    className={`tl-import-card ${checked ? 'selected' : ''}`}
                    onClick={() => toggleSelect(asset.id)}
                  >
                    <div className="tl-import-card-thumb">
                      {thumb ? (
                        <img src={thumb} alt={asset.name} />
                      ) : (
                        <img
                          src={asset.kind === 'audio' ? './brand/icons/sonido.png' : './brand/icons/programacion.png'}
                          alt=""
                          className="dk-pixel-icon"
                          style={{ width: 32, height: 32, objectFit: 'contain' }}
                        />
                      )}
                      <span className="tl-asset-card-dur">{asset.durationSec.toFixed(1)}s</span>
                    </div>
                    <div className="tl-import-card-meta">
                      <div className="tl-asset-name">{asset.name}</div>
                      <div className="tl-asset-sub">
                        {asset.kind.toUpperCase()}
                        {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="tl-import-bottombar">
          <span style={{ fontSize: 12, color: 'var(--texto-suave)' }}>
            {selectedIds.length > 0
              ? `${selectedIds.length} medio(s) seleccionado(s)`
              : `${project.assets.length} medio(s) en el proyecto · ${project.clips.length} en cronología`}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="dk-btn-ghost" onClick={onProceedToEdit}>
              Omitir
            </button>
            <button type="button" className="dk-btn-primary" onClick={addSelectedAndEdit}>
              {selectedIds.length > 0 ? 'Añadir y Editar →' : 'Ir a Editar →'}
            </button>
          </div>
        </div>
      </section>

      {/* Derecha: Importar configuración (como Premiere Pro 2027) */}
      <aside className="tl-panel tl-import-config">
        <div className="tl-panel-header">
          <span className="dk-tab" style={{ fontSize: 12 }}>Importar configuración</span>
        </div>
        <div className="tl-panel-body dk-scrollbar">
          <div className="tl-section">
            <div className="tl-section-title">SECUENCIA</div>
            <label className="tl-field">
              <span>Nombre</span>
              <input
                className="tl-select"
                style={{ gridColumn: 'span 2' }}
                value={project.name}
                onChange={(e) => setProjectName(e.target.value)}
              />
            </label>
            <label className="tl-field">
              <span>Formato</span>
              <select
                className="tl-select"
                style={{ gridColumn: 'span 2' }}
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
            </label>
          </div>

          <div className="tl-section">
            <div className="tl-section-title">AUTOMATIZACIÓN</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoAddToTimeline}
                onChange={(e) => setAutoAddToTimeline(e.target.checked)}
              />
              Colocar automáticamente en la cronología al importar
            </label>
          </div>

          <div className="tl-note-box">
            <strong>Motor local:</strong>{' '}
            {health?.capabilities.nvenc
              ? `${health.hardware.gpuName ?? 'GPU NVIDIA'} lista con NVENC, Whisper CUDA y RVM DirectML.`
              : health
              ? 'Worker activo en modo CPU.'
              : 'Worker local desconectado.'}
          </div>
        </div>
      </aside>
    </div>
  );
}
