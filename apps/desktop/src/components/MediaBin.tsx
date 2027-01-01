import { useRef, useState } from 'react';
import { MarkersPanel } from './MarkersPanel';
import { HistoryPanel } from './HistoryPanel';
import { ProjectItems } from './ProjectItems';
import { useEditorStore } from '../store/editorStore';
import { getDesktopApi } from '../services/desktopBridge';
import { EffectsPanel } from './EffectsPanel';
import { runCommand, useCommands } from '../services/commandBus';
import { importMediaPathToWorker, uploadMediaToWorker, type WorkerHealth } from '../services/workerClient';
import { GRAPHIC_TEMPLATES, type MediaAsset } from '../types/project';

interface MediaBinProps {
  health: WorkerHealth | null;
}

export async function readLocalFallbackAsset(file: File): Promise<MediaAsset> {
  const objectUrl = URL.createObjectURL(file);
  const isVideo = file.type.startsWith('video/');
  const isAudio = file.type.startsWith('audio/');
  const kind = isVideo ? 'video' : isAudio ? 'audio' : 'image';
  let durationSec = 5;
  let width: number | null = null;
  let height: number | null = null;

  if (isVideo || isAudio) {
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.preload = 'metadata';
    el.src = objectUrl;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      el.onloadedmetadata = done;
      el.onerror = done;
      setTimeout(done, 2500);
    });
    if (Number.isFinite(el.duration) && el.duration > 0) {
      durationSec = Math.round(el.duration * 1000) / 1000;
    }
    if (el instanceof HTMLVideoElement && el.videoWidth > 0) {
      width = el.videoWidth;
      height = el.videoHeight;
    }
  } else {
    const img = new Image();
    img.src = objectUrl;
    await img.decode().catch(() => undefined);
    width = img.naturalWidth || null;
    height = img.naturalHeight || null;
  }

  return {
    id: `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    kind,
    sourcePath: file.name,
    durationSec,
    width,
    height,
    fps: 30,
    hasVideo: isVideo || kind === 'image',
    hasAudio: isVideo || isAudio,
    localObjectUrl: objectUrl,
    streamUrl: objectUrl,
  };
}

export function MediaBin({ health }: MediaBinProps) {
  const [subTab, setSubTab] = useState<'media' | 'effects' | 'templates' | 'markers' | 'history'>('media');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [thumbScale, setThumbScale] = useState(110);

  const projectName = useEditorStore((s) => s.project.name);
  const assets = useEditorStore((s) => s.project.assets);
  const overlays = useEditorStore((s) => s.project.overlays ?? []);
  const hasBins = useEditorStore((s) => (s.project.bins?.length ?? 0) > 0);
  const createBin = useEditorStore((s) => s.createBin);
  const [binId, setOpenBin] = useState<string | null>(null);
  // Si se borró o deshizo la carpeta abierta, se vuelve a la raíz.
  const openBin = useEditorStore((s) => (s.project.bins?.some((b) => b.id === binId) ? binId : null));
  /** Lo importado cae en la carpeta abierta. */
  const importAsset = (asset: MediaAsset) => useEditorStore.getState().importAsset({ ...asset, binId: viewMode === 'grid' ? openBin : null });
  const addOverlayFromTemplate = useEditorStore((s) => s.addOverlayFromTemplate);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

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
        } catch (err) {
          setStatusMessage(`Error importando ${filePath}: ${(err as Error).message}`);
        }
      }
    } finally {
      setImporting(false);
    }
  };

  useCommands({
    'media.import': () => void handleNativeImport(),
    'project.tab': (tab) => setSubTab(tab as typeof subTab),
  });

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      for (const file of Array.from(fileList)) {
        const nativePath = (file as File & { path?: string }).path;
        if (health && nativePath) {
          try {
            const imported = await importMediaPathToWorker(nativePath);
            importAsset(imported);
            continue;
          } catch {
            // Fall through to upload
          }
        }
        if (health) {
          try {
            const uploaded = await uploadMediaToWorker(file);
            importAsset(uploaded);
            continue;
          } catch (err) {
            setStatusMessage(`Worker rechazó ${file.name}, usando modo local: ${(err as Error).message}`);
          }
        }
        const fallback = await readLocalFallbackAsset(file);
        importAsset(fallback);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <aside className="tl-panel tl-project-bin">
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
      <div className="tl-tabs-row" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'media'}
          className={`tl-tab-btn ${subTab === 'media' ? 'active' : ''}`}
          onClick={() => setSubTab('media')}
          title={`Proyecto: ${projectName}`}
        >
          Proyecto ({assets.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'effects'}
          className={`tl-tab-btn ${subTab === 'effects' ? 'active' : ''}`}
          onClick={() => setSubTab('effects')}
        >
          Efectos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'templates'}
          className={`tl-tab-btn ${subTab === 'templates' ? 'active' : ''}`}
          onClick={() => setSubTab('templates')}
          title="Plantillas de gráficos">
          Plantillas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'markers'}
          className={`tl-tab-btn ${subTab === 'markers' ? 'active' : ''}`}
          onClick={() => setSubTab('markers')}
          title="Marcadores de la secuencia">
          Marcadores
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'history'}
          className={`tl-tab-btn ${subTab === 'history' ? 'active' : ''}`}
          onClick={() => setSubTab('history')}
          title="Pasos del proyecto: un clic vuelve a cualquiera">
          Historial
        </button>
      </div>

      {subTab === 'media' && (
        <div className="tl-bin-searchbar">
          <input
            type="search"
            className="tl-select tl-bin-search"
            placeholder="Buscar medios..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Buscar en Proyecto"
          />
          <button
            className="dk-btn-ghost"
            style={{ padding: '3px 7px', fontSize: 11 }}
            type="button"
            onClick={() => void handleNativeImport()}
            disabled={importing}
          >
            {importing ? '...' : '+ Medios'}
          </button>
        </div>
      )}

      <div
        className={`tl-panel-body dk-scrollbar ${isDragOver ? 'tl-bin-dragover' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setIsDragOver(true);
          }
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          if (e.dataTransfer.files.length > 0) {
            e.preventDefault();
            setIsDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }
        }}
      >
        {subTab === 'history' ? (
          <HistoryPanel />
        ) : subTab === 'markers' ? (
          <MarkersPanel />
        ) : subTab === 'effects' ? (
          <EffectsPanel />
        ) : subTab === 'media' ? (
          <>
            {assets.length === 0 && !hasBins && (
              <>
                <div
                  className={`tl-dropzone ${isDragOver ? 'dragover' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleNativeImport()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') void handleNativeImport();
                  }}
                >
                  Importar medios para empezar
                  <div style={{ fontSize: 11, color: 'var(--gris)', marginTop: 2 }}>
                    Haz clic o arrastra video, audio o imagen aquí
                  </div>
                </div>
                <div className="tl-empty-mmerf">
                  <img src="./brand/characters/mmerf.png" alt="Mmerf" className="dk-pixel-icon" />
                  <div className="dk-dialog dk-dialog--mmerf" style={{ flex: 1 }}>
                    <span className="dk-tab dk-tab--rosa">Mmerf</span>
                    <p style={{ margin: 0, fontSize: 11, color: 'var(--texto-suave)' }}>
                      Arrastra clips al <strong>Timeline</strong> o haz doble clic para abrirlos en <strong>Origen</strong>.
                    </p>
                  </div>
                </div>
              </>
            )}
            <ProjectItems view={viewMode} query={query} thumbScale={thumbScale} binId={openBin} onOpenBin={setOpenBin} />
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--gris)' }}>
              Plantillas <strong>Códice Pixel</strong> (pistas <code>G</code>, arrastrables en Monitor y Timeline).
            </div>
            {GRAPHIC_TEMPLATES.map((tpl) => (
              <div key={tpl.kind} className="tl-template-card" style={{ borderLeftColor: tpl.defaultAccent }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--font-pixel)', fontSize: 12 }}>{tpl.label}</div>
                  <div style={{ fontSize: 10, color: 'var(--gris)' }}>{tpl.description}</div>
                </div>
                <button type="button" className="dk-btn-ghost" style={{ padding: '3px 7px', fontSize: 11 }} onClick={() => addOverlayFromTemplate(tpl.kind)}>
                  + Poner
                </button>
              </div>
            ))}

            {overlays.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div className="tl-section-title">En pistas de gráficos ({overlays.length})</div>
                {overlays.map((ov) => (
                  <button
                    key={ov.id}
                    type="button"
                    className="dk-btn-ghost"
                    style={{ width: '100%', textAlign: 'left', marginBottom: 4, borderLeft: `3px solid ${ov.accentColor}` }}
                    onClick={() => setSelectedOverlayId(ov.id)}
                  >
                    {ov.title} · {ov.startSec.toFixed(1)}s
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Barra inferior del Panel Proyecto (exacta a Premiere Pro 2027: Lista/Iconos + Zoom + Conteo) */}
      {subTab === 'media' && (
        <div className="tl-bin-footer">
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className={`tl-mini-btn ${viewMode === 'list' ? 'active' : ''}`}
              title="Vista de lista"
              onClick={() => setViewMode('list')}
            >
              ☰
            </button>
            <button
              type="button"
              className={`tl-mini-btn ${viewMode === 'grid' ? 'active' : ''}`}
              title="Vista de iconos"
              onClick={() => setViewMode('grid')}
            >
              ⊞
            </button>
            <button type="button" className="tl-mini-btn" title="Nueva carpeta" aria-label="Nueva carpeta" onClick={() => runCommand('bin.new') || createBin(null)}>
              📁+
            </button>
          </div>
          {viewMode === 'grid' && (
            <input
              type="range"
              min={84}
              max={170}
              value={thumbScale}
              onChange={(e) => setThumbScale(Number(e.target.value))}
              aria-label="Tamaño de miniaturas"
              style={{ width: 72, accentColor: 'var(--cian)' }}
            />
          )}
          <span style={{ fontSize: 10, color: 'var(--gris)' }}>
            {assets.length} el.
          </span>
        </div>
      )}
    </aside>
  );
}
