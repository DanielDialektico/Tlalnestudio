import { historyLabel } from '../store/historyLabels';
import { useEditorStore } from '../store/editorStore';

/** Panel Historial: un clic lleva el proyecto a ese paso; los pasos posteriores quedan atenuados hasta editar de nuevo. */
export function HistoryPanel() {
  const past = useEditorStore((s) => s.past);
  const future = useEditorStore((s) => s.future);
  const goToHistory = useEditorStore((s) => s.goToHistory);
  const steps = ['Estado inicial', ...past.map(historyLabel), ...future.map(historyLabel)];
  return (
    <div className="tl-history dk-scrollbar" role="listbox" aria-label="Historial">
      {steps.map((label, i) => (
        <button
          key={i}
          type="button"
          role="option"
          aria-selected={i === past.length}
          className={i > past.length ? 'undone' : ''}
          ref={i === past.length ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onClick={() => goToHistory(i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
