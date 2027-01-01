import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TopBar, type PremiereMode } from './components/TopBar';
import { MediaBin } from './components/MediaBin';
import { EffectControlsPanel } from './components/EffectControlsPanel';
import { SourceMonitor } from './components/SourceMonitor';
import { ProgramMonitor } from './components/ProgramMonitor';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ImportWorkspace } from './components/ImportWorkspace';
import { ExportWorkspace } from './components/ExportWorkspace';
import { ShortcutsModal } from './components/ShortcutsModal';
import { MenuBar } from './components/MenuBar';
import { GainModal } from './components/GainModal';
import { LoudnessModal } from './components/LoudnessModal';
import { SpeedModal } from './components/SpeedModal';
import { ConfirmModal } from './components/ConfirmModal';
import { useActivePanel } from './hooks/useActivePanel';
import { useEditGestures } from './hooks/useEditGestures';
import { useProjectProtection } from './hooks/useProjectProtection';
import { useShortcuts } from './hooks/useShortcuts';
import { useCommands } from './services/commandBus';
import { useEditorStore } from './store/editorStore';
import { currentLayout, useWorkspaceStore, type WorkspaceLayout } from './store/workspaceStore';
import { fetchWorkerHealth, hydrateAssetWaveform, resolveWorkerUrl, type WorkerHealth } from './services/workerClient';

const TOOL_LABELS: Record<string, string> = {
  select: 'Selección (V)',
  'track-select': 'Selec. pista adelante (A)',
  ripple: 'Ripple (B)',
  rolling: 'Rolling (N)',
  slip: 'Slip (Y)',
  'rate-stretch': 'Ampliar velocidad (R)',
  blade: 'Cuchilla (C)',
  slide: 'Slide (U)',
  zoom: 'Zoom (Z)',
  'track-select-back': 'Selec. pista atrás (Mayús+A)',
  'object-mask': 'Máscara de objeto',
  pen: 'Pluma (P)',
  rect: 'Rectángulo',
  ellipse: 'Elipse',
  polygon: 'Polígono',
  hand: 'Mano (H)',
  text: 'Texto (T)',
};

export function App() {
  useShortcuts();
  useActivePanel();
  useEditGestures();
  useProjectProtection();
  const [health, setHealth] = useState<WorkerHealth | null>(null);
  const [mode, setMode] = useState<PremiereMode>('edit');
  const workspace = useWorkspaceStore(currentLayout);
  const setLayout = useWorkspaceStore((s) => s.setLayout);
  const { sourceTab } = workspace;
  const setSourceTab = (tab: WorkspaceLayout['sourceTab']) => {
    if (currentLayout(useWorkspaceStore.getState()).sourceTab !== tab) setLayout({ sourceTab: tab });
  };
  const sourceAssetId = useEditorStore((s) => s.sourceAssetId);
  // Abrir un medio en Origen trae ese monitor al frente.
  useEffect(() => {
    if (sourceAssetId) setSourceTab('source');
  }, [sourceAssetId]);
  useCommands({
    'app.mode': (next) => setMode(next as PremiereMode),
    'app.shortcuts': () => setShortcutsOpen(true),
    'source.tab': (tab) => setSourceTab(tab as typeof sourceTab),
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Dimensiones redimensionables del layout exacto de Adobe Premiere Pro 2027
  const { binWidth: projectBinWidth, propsWidth, bottomHeight, colorHeight: colorControlsHeight } = workspace;

  const statusMessage = useEditorStore((s) => s.statusMessage);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClipId = useEditorStore((s) => s.setSelectedClipId);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const tool = useEditorStore((s) => s.tool);

  // Los picos se omiten al guardar. Restaurarlos después de abrir un proyecto o recuperar el motor.
  const ready = Boolean(health);
  const fetchingPeaks = useRef(new WeakSet<object>());
  useEffect(() => {
    if (!ready) return;
    for (const asset of project.assets) {
      if (asset.waveformPeaks || asset.waveformUrl !== '/api/media/waveform/' + asset.id || !/^[\w-]+$/.test(asset.id)) continue;
      if (fetchingPeaks.current.has(asset)) continue;
      fetchingPeaks.current.add(asset);
      void hydrateAssetWaveform(asset).then(({ waveformPeaks }) => {
        fetchingPeaks.current.delete(asset);
        const state = useEditorStore.getState();
        if (state.project.assets.includes(asset)) state.updateAssetWaveform(asset.id, waveformPeaks ?? []);
      });
    }
  }, [project.assets, ready]);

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
      if (axis === 'projectBin') setLayout({ binWidth: Math.min(520, Math.max(220, initBin + (ev.clientX - startX))) });
      else if (axis === 'props') setLayout({ propsWidth: Math.min(520, Math.max(260, initProps - (ev.clientX - startX))) });
      else if (axis === 'bottom') setLayout({ bottomHeight: Math.min(540, Math.max(210, initBot - (ev.clientY - startY))) });
      else setLayout({ colorHeight: Math.min(460, Math.max(190, initCol - (ev.clientY - startY))) });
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
      <MenuBar />
      <TopBar
        health={health}
        mode={mode}
        onSelectMode={setMode}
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
            <div className="tl-source-group">
              <div className="tl-tabs-row" role="tablist">
                <button type="button" role="tab" aria-selected={sourceTab === 'source'} className={`tl-tab-btn ${sourceTab === 'source' ? 'active' : ''}`} onClick={() => setSourceTab('source')}>
                  Origen
                </button>
                <button type="button" role="tab" aria-selected={sourceTab === 'controls'} className={`tl-tab-btn ${sourceTab === 'controls' ? 'active' : ''}`} onClick={() => setSourceTab('controls')}>
                  Controles de efectos
                </button>
              </div>
              <SourceMonitor hidden={sourceTab !== 'source'} />
              {sourceTab === 'controls' && <EffectControlsPanel />}
            </div>
            <div className="tl-divider-static" />
            <ProgramMonitor />
            <div
              className="tl-splitter tl-splitter--v"
              title="Redimensionar Propiedades"
              onPointerDown={(e) => startResize(e, 'props')}
            />
            <InspectorPanel health={health} forcedTab={workspace.inspectorTab} />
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
            'Premiere Layout · Arrastra medios de Proyecto a Cronología · Doble clic abre Origen · Herramientas V/A/B/N/R/Y/C/H/T'}
        </span>
        <span>
          Herramienta: <strong style={{ color: 'var(--cian)' }}>{TOOL_LABELS[tool] ?? tool}</strong> ·{' '}
          {project.clips.length} clip(s)
        </span>
      </footer>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <SpeedModal />
      <GainModal />
      <LoudnessModal />
      <ConfirmModal />
    </div>
  );
}
