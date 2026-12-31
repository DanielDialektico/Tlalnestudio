import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TopBar, type EditSubWorkspace, type PremiereMode } from './components/TopBar';
import { MediaBin } from './components/MediaBin';
import { SourceMonitor } from './components/SourceMonitor';
import { ProgramMonitor } from './components/ProgramMonitor';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ImportWorkspace } from './components/ImportWorkspace';
import { ExportWorkspace } from './components/ExportWorkspace';
import { ShortcutsModal } from './components/ShortcutsModal';
import { useShortcuts } from './hooks/useShortcuts';
import { useEditorStore } from './store/editorStore';
import { fetchWorkerHealth, resolveWorkerUrl, type WorkerHealth } from './services/workerClient';

const SUBWS_TO_INSPECTOR: Record<EditSubWorkspace, 'effects' | 'audio' | 'subtitles' | 'matting'> = {
  editing: 'effects',
  audio: 'audio',
  subtitles: 'subtitles',
  ai: 'matting',
};

const TOOL_LABELS: Record<string, string> = {
  select: 'Selección (V)',
  'track-select': 'Selec. pista adelante (A)',
  'rate-stretch': 'Ampliar velocidad (R)',
  blade: 'Cuchilla (C)',
  hand: 'Mano (H)',
  text: 'Texto (T)',
};

export function App() {
  useShortcuts();
  const [health, setHealth] = useState<WorkerHealth | null>(null);
  const [mode, setMode] = useState<PremiereMode>('edit');
  const [editSubWorkspace, setEditSubWorkspace] = useState<EditSubWorkspace>('editing');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Dimensiones redimensionables del layout exacto de Adobe Premiere Pro 2027
  const [projectBinWidth, setProjectBinWidth] = useState(310);
  const [propsWidth, setPropsWidth] = useState(330);
  const [bottomHeight, setBottomHeight] = useState(325);
  const [colorControlsHeight, setColorControlsHeight] = useState(275);

  const statusMessage = useEditorStore((s) => s.statusMessage);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClipId = useEditorStore((s) => s.setSelectedClipId);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const tool = useEditorStore((s) => s.tool);

  useEffect(() => {
    let active = true;
    const check = async () => {
      const h = await fetchWorkerHealth();
      if (active) setHealth(h);
    };
    void check();
    const timer = window.setInterval(() => void check(), 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const startResize = (
    e: ReactPointerEvent<HTMLDivElement>,
    axis: 'projectBin' | 'props' | 'bottom' | 'colorBottom'
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initBin = projectBinWidth;
    const initProps = propsWidth;
    const initBot = bottomHeight;
    const initCol = colorControlsHeight;

    const onMove = (ev: PointerEvent) => {
      if (axis === 'projectBin') setProjectBinWidth(Math.min(520, Math.max(220, initBin + (ev.clientX - startX))));
      else if (axis === 'props') setPropsWidth(Math.min(520, Math.max(260, initProps - (ev.clientX - startX))));
      else if (axis === 'bottom') setBottomHeight(Math.min(540, Math.max(210, initBot - (ev.clientY - startY))));
      else setColorControlsHeight(Math.min(460, Math.max(190, initCol - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const visualClips = project.clips.filter((c) => c.kind === 'video' || c.kind === 'image');
  const assetMap = new Map(project.assets.map((a) => [a.id, a]));

  return (
    <div className="tl-app-shell">
      <TopBar
        health={health}
        mode={mode}
        editSubWorkspace={editSubWorkspace}
        onSelectMode={setMode}
        onSelectEditSubWorkspace={setEditSubWorkspace}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {mode === 'import' && (
        <ImportWorkspace health={health} onProceedToEdit={() => setMode('edit')} />
      )}

      {/* MODO EDITAR: Organización idéntica a Adobe Premiere Pro 2027 */}
      {mode === 'edit' && (
        <div
          className="tl-premiere-edit"
          style={{ gridTemplateRows: `1fr 5px ${bottomHeight}px` }}
        >
          {/* Fila superior: ORIGEN | PROGRAMA | PROPIEDADES */}
          <div
            className="tl-premiere-top"
            style={{ gridTemplateColumns: `minmax(0, 1fr) 2px minmax(0, 1fr) 5px ${propsWidth}px` }}
          >
            <SourceMonitor />
            <div className="tl-divider-static" />
            <ProgramMonitor />
            <div
              className="tl-splitter tl-splitter--v"
              title="Redimensionar Propiedades"
              onPointerDown={(e) => startResize(e, 'props')}
            />
            <InspectorPanel health={health} forcedTab={SUBWS_TO_INSPECTOR[editSubWorkspace]} />
          </div>

          <div
            className="tl-splitter tl-splitter--h"
            title="Redimensionar Cronología y Proyecto"
            onPointerDown={(e) => startResize(e, 'bottom')}
          />

          {/* Fila inferior: PROYECTO (izq) | [HERRAMIENTAS + CRONOLOGÍA + MEDIDOR dB] (der) */}
          <div
            className="tl-premiere-bottom"
            style={{ gridTemplateColumns: `${projectBinWidth}px 5px minmax(0, 1fr)` }}
          >
            <MediaBin health={health} />
            <div
              className="tl-splitter tl-splitter--v"
              title="Redimensionar panel Proyecto"
              onPointerDown={(e) => startResize(e, 'projectBin')}
            />
            <TimelinePanel />
          </div>
        </div>
      )}

      {/* MODO COLOR: Monitor grande arriba, controles Lumetri/LUT/PixelArt abajo, ClipGrid a la derecha (como Premiere Pro 2027) */}
      {mode === 'color' && (
        <div className="tl-color-layout">
          <div className="tl-color-left" style={{ gridTemplateRows: `1fr 5px ${colorControlsHeight}px` }}>
            <ProgramMonitor />
            <div
              className="tl-splitter tl-splitter--h"
              title="Redimensionar controles de Color"
              onPointerDown={(e) => startResize(e, 'colorBottom')}
            />
            <div className="tl-color-bottom-panel">
              <InspectorPanel health={health} forcedTab="color" />
            </div>
          </div>

          <aside className="tl-panel tl-clipgrid">
            <div className="tl-panel-header">
              <span className="dk-tab dk-tab--oro" style={{ fontSize: 12 }}>
                ClipGrid ({visualClips.length})
              </span>
            </div>
            <div className="tl-panel-body dk-scrollbar">
              {visualClips.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--gris)', textAlign: 'center', marginTop: 24 }}>
                  No hay clips de video o imagen en la cronología. Añade clips en <strong>Editar</strong> para ajustar color.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {visualClips.map((clip) => {
                    const asset = assetMap.get(clip.assetId);
                    const thumb = resolveWorkerUrl(asset?.thumbnailUrl);
                    const sel = clip.id === selectedClipId;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        className={`tl-clipgrid-item ${sel ? 'selected' : ''}`}
                        onClick={() => {
                          setSelectedClipId(clip.id);
                          setPlayheadSec(clip.startSec + 0.05);
                        }}
                      >
                        {thumb ? (
                          <img src={thumb} alt={clip.name} className="tl-asset-thumb" />
                        ) : (
                          <div className="tl-asset-thumb" />
                        )}
                        <div style={{ minWidth: 0, textAlign: 'left' }}>
                          <div className="tl-asset-name">{clip.name}</div>
                          <div className="tl-asset-sub">
                            {clip.startSec.toFixed(1)}s · {clip.durationSec.toFixed(1)}s
                            {clip.color.lutId ? ' · LUT' : ''}
                            {clip.effects.pixelArt.enabled ? ' · Pixel' : ''}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* MODO EXPORTAR: Pantalla completa estilo Premiere Pro 2027 */}
      {mode === 'export' && (
        <ExportWorkspace health={health} onBackToEdit={() => setMode('edit')} />
      )}

      <footer className="tl-statusbar">
        <span>
          {statusMessage ??
            'Premiere Layout · Arrastra medios de Proyecto a Cronología · Doble clic abre Origen · Herramientas V/A/R/C/H/T'}
        </span>
        <span>
          Herramienta: <strong style={{ color: 'var(--cian)' }}>{TOOL_LABELS[tool] ?? tool}</strong> ·{' '}
          {project.clips.length} clip(s)
        </span>
      </footer>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
