import { useEffect, useState } from 'react';
import {
  eventToCombo,
  formatCombo,
  SHORTCUT_LABELS,
  useShortcutsStore,
  type ShortcutAction,
} from '../store/shortcutsStore';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const bindings = useShortcutsStore((s) => s.bindings);
  const setShortcut = useShortcutsStore((s) => s.setShortcut);
  const setCapturing = useShortcutsStore((s) => s.setCapturing);
  const resetDefaults = useShortcutsStore((s) => s.resetDefaults);
  const [query, setQuery] = useState('');
  const [editingAction, setEditingAction] = useState<ShortcutAction | null>(null);

  useEffect(() => {
    setCapturing(editingAction !== null);
    return () => setCapturing(false);
  }, [editingAction, setCapturing]);

  useEffect(() => {
    if (!editingAction) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setEditingAction(null);
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      setShortcut(editingAction, eventToCombo(e));
      setEditingAction(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editingAction, setShortcut]);

  if (!open) return null;

  const words = query.trim().toLowerCase();
  const actions = (Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).filter(
    (a) => !words || SHORTCUT_LABELS[a].toLowerCase().includes(words) || formatCombo(bindings[a]).toLowerCase() === words
  );

  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Atajos de teclado">
      <div className="tl-modal" style={{ width: 'min(520px, 94vw)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span className="dk-tab dk-tab--cian">Atajos estilo Premiere</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="dk-btn-ghost" onClick={resetDefaults}>
              Restaurar
            </button>
            <button type="button" className="dk-btn-ghost" onClick={onClose}>
              Cerrar
            </button>
          </div>
        </div>

        <p style={{ fontSize: 12, color: 'var(--texto-suave)', margin: '0 0 10px' }}>
          Haz clic en cualquier tecla y presiona la nueva combinación (Esc para cancelar). Se guardan automáticamente en este equipo.
          Si la combinación ya se usaba, la acción anterior queda sin asignar.
        </p>
        <input
          type="search"
          className="tl-select"
          style={{ width: '100%', marginBottom: 8 }}
          placeholder="Buscar una acción o una tecla"
          aria-label="Buscar atajos"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div className="dk-scrollbar" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          {actions.map((action) => (
            <div
              key={action}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '6px 0',
                borderBottom: '1px solid var(--borde-sutil)',
              }}
            >
              <span>{SHORTCUT_LABELS[action]}</span>
              <button
                type="button"
                className={`dk-btn-ghost ${editingAction === action ? 'active' : ''}`}
                style={{ fontFamily: 'var(--font-mono)', minWidth: 118 }}
                onClick={() => setEditingAction(action)}
              >
                {editingAction === action ? 'Presiona tecla...' : formatCombo(bindings[action])}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
