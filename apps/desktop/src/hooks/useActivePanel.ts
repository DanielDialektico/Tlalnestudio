import { useEffect } from 'react';

export type PanelId = 'source' | 'program' | 'timeline';

const PANELS: [selector: string, id: PanelId][] = [
  ['.tl-source-monitor', 'source'],
  ['.tl-monitor', 'program'],
  ['.tl-timeline-shell', 'timeline'],
];

/** Panel que recibe los atajos de reproducción y marcas, como el borde azul de Premiere. */
export const getActivePanel = (): PanelId => (document.body.dataset.panel as PanelId | undefined) ?? 'timeline';
export const setActivePanel = (id: PanelId) => {
  document.body.dataset.panel = id;
};

export function useActivePanel() {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      const hit = PANELS.find(([selector]) => target?.closest?.(selector));
      if (hit) setActivePanel(hit[1]);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
}
