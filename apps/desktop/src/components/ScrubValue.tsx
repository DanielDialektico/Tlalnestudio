import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

interface ScrubValueProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Cambio por cada píxel de arrastre; Mayús lo multiplica por 10 y Ctrl lo divide entre 10. */
  step: number;
  decimals?: number;
  suffix?: string;
  onChange: (value: number) => void;
}

/** Número como los de Premiere: se arrastra de lado para ajustarlo o se hace clic para escribirlo. */
export function ScrubValue({ label, value, min, max, step, decimals = 0, suffix = '', onChange }: ScrubValueProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const fix = (v: number) => Number(Math.min(max, Math.max(min, v)).toFixed(decimals));
  const text = String(Number(value.toFixed(decimals)));

  const commit = () => {
    const typed = Number((draft ?? '').replace(',', '.').replace(/[^\d.+-]/g, ''));
    if (!cancelled.current && draft !== null && draft.trim() !== '' && Number.isFinite(typed) && fix(typed) !== fix(value)) {
      onChange(fix(typed));
    }
    setDraft(null);
  };

  const edit = () => {
    cancelled.current = false;
    setDraft(text);
  };

  const startScrub = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    let lastX = e.clientX;
    let current = value;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - lastX) < 3) return;
      moved = true;
      current += (ev.clientX - lastX) * step * (ev.shiftKey ? 10 : ev.ctrlKey ? 0.1 : 1);
      current = Math.min(max, Math.max(min, current));
      lastX = ev.clientX;
      onChange(fix(current));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (!moved) edit();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (draft !== null) {
    return (
      <input
        type="text"
        className="tl-scrub-input"
        aria-label={label}
        autoFocus
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
    );
  }
  return (
    <button
      type="button"
      className="tl-scrub-value"
      aria-label={`${label}: ${text}${suffix}`}
      title="Arrastra de lado para ajustar o haz clic para escribir"
      onPointerDown={startScrub}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), edit())}
    >
      {text}
      {suffix}
    </button>
  );
}
