import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { MediaBin } from './components/MediaBin';
import { SourceMonitor } from './components/SourceMonitor';
import { ProgramMonitor } from './components/ProgramMonitor';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ExportModal } from './components/ExportModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { useShortcuts } from './hooks/useShortcuts';
import { useEditorStore } from './store/editorStore';
import { fetchWorkerHealth, type WorkerHealth } from './services/workerClient';

const WS_TO_INSPECTOR: Record<WorkspaceTab, 'effects' | 'color' | 'audio' | 'subtitles' | 'matting'> = {
  editing: 'effects',
  color: 'color',
  audio: 'audio',
  subtitles: 'subtitles',
  ai: 'matting',
};

export function App() {
  useShortcuts();
  const [health, setHealth] = useState<WorkerHealth | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceTab>('editing');
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [leftWidth, setLeftWidth] = useState(280);
  const [rightWidth, setRightWidth] = useState(320);
  const [timelineHeight, setTimelineHeight] = useState(320);

  const statusMessage = useEditorStore((s) => s.statusMessage);
  const clipCount = useEditorStore((s) => s.project.clips.length);
  const tool = useEditorStore((s) => s.tool);
  const hasSource = useEditorStore((s) => s.sourceAssetId !== null);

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
    axis: 'left' | 'right' | 'timeline'
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initL = leftWidth;
    const initR = rightWidth;
    const initT = timelineHeight;

    const onMove = (ev: PointerEvent) => {
      if (axis === 'left') setLeftWidth(Math.min(480, Math.max(210, initL + (ev.clientX - startX))));
      else if (axis === 'right') setRightWidth(Math.min(520, Math.max(250, initR - (ev.clientX - startX))));
      else setTimelineHeight(Math.min(540, Math.max(210, initT - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className="tl-app"
      style={{ gridTemplateRows: `48px 1fr 5px ${timelineHeight}px 24px` }}
    >
      <TopBar
        health={health}
        workspace={workspace}
        onSelectWorkspace={setWorkspace}
        onOpenExport={() => setExportOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <main
        className="tl-workspace"
        style={{ gridTemplateColumns: `${leftWidth}px 5px minmax(360px, 1fr) 5px ${rightWidth}px` }}
      >
        <MediaBin health={health} />
        <div className="tl-splitter tl-splitter--v" title="Redimensionar panel Medios" onPointerDown={(e) => startResize(e, 'left')} />

        <div className={`tl-monitors-pair ${hasSource ? 'tl-monitors-pair--dual' : ''}`}>
          {hasSource && <SourceMonitor />}
          <ProgramMonitor />
        </div>

        <div className="tl-splitter tl-splitter--v" title="Redimensionar Inspector" onPointerDown={(e) => startResize(e, 'right')} />
        <InspectorPanel health={health} forcedTab={WS_TO_INSPECTOR[workspace]} />
      </main>

      <div className="tl-splitter tl-splitter--h" title="Redimensionar Timeline" onPointerDown={(e) => startResize(e, 'timeline')} />

      <TimelinePanel />

      <footer className="tl-statusbar">
        <span>{statusMessage ?? 'Listo · Arrastra medios al timeline · Doble clic abre Origen · Clic derecho en clips para menú rápido'}</span>
        <span>
          Herramienta: <strong style={{ color: 'var(--cian)' }}>{tool === 'blade' ? 'Cuchilla' : 'Selección'}</strong> ·{' '}
          {clipCount} clip(s)
        </span>
      </footer>

      <ExportModal open={exportOpen} health={health} onClose={() => setExportOpen(false)} />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
