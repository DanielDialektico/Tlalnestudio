import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar';
import { MediaBin } from './components/MediaBin';
import { ProgramMonitor } from './components/ProgramMonitor';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ExportModal } from './components/ExportModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { useShortcuts } from './hooks/useShortcuts';
import { useEditorStore } from './store/editorStore';
import { fetchWorkerHealth, type WorkerHealth } from './services/workerClient';

export function App() {
  useShortcuts();
  const [health, setHealth] = useState<WorkerHealth | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const statusMessage = useEditorStore((s) => s.statusMessage);
  const clipCount = useEditorStore((s) => s.project.clips.length);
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

  return (
    <div className="tl-app">
      <TopBar
        health={health}
        onOpenExport={() => setExportOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <main className="tl-workspace">
        <MediaBin health={health} />
        <ProgramMonitor />
        <InspectorPanel health={health} />
      </main>

      <TimelinePanel />

      <footer className="tl-statusbar">
        <span>{statusMessage ?? 'Listo · Atajos editables en «Atajos» · Espacio Play · V Selección · C Cuchilla · F Congelar'}</span>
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
