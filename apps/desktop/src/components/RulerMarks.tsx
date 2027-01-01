import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { MARKER_COLORS } from '../engine/sequence';
import { useEditorStore } from '../store/editorStore';
import { formatTimecode, type SequenceMarker } from '../types/project';

function trackPointer(move: (ev: PointerEvent) => void) {
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

/** Entrada, salida y marcadores sobre la regla de la cronología. */
export function RulerMarks({ durationSec, snap }: { durationSec: number; snap: (sec: number) => number }) {
  const inSec = useEditorStore((s) => s.project.inSec ?? null);
  const outSec = useEditorStore((s) => s.project.outSec ?? null);
  const markers = useEditorStore((s) => s.project.markers);
  const fps = useEditorStore((s) => s.project.settings.fps);
  const zoom = useEditorStore((s) => s.zoomPxPerSec);
  const setSequenceRange = useEditorStore((s) => s.setSequenceRange);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const updateMarker = useEditorStore((s) => s.updateMarker);
  const deleteMarker = useEditorStore((s) => s.deleteMarker);
  const [editing, setEditing] = useState<{ id: string; x: number; y: number } | null>(null);
  const popup = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!editing) return;
    const close = (e: PointerEvent) => {
      if (!popup.current?.contains(e.target as Node)) setEditing(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [editing]);

  const dragEdge = (e: ReactPointerEvent, edge: 'inSec' | 'outSec', from: number) => {
    e.stopPropagation();
    const limit = edge === 'inSec' ? (outSec ?? Infinity) - 0.1 : (inSec ?? 0) + 0.1;
    trackPointer((ev) => {
      const sec = Math.max(0, snap(from + (ev.clientX - e.clientX) / zoom));
      setSequenceRange({ [edge]: edge === 'inSec' ? Math.min(limit, sec) : Math.max(limit, sec) });
    });
  };
  const dragMarker = (e: ReactPointerEvent, marker: SequenceMarker) => {
    e.stopPropagation();
    setPlayheadSec(marker.timeSec);
    trackPointer((ev) => {
      if (Math.abs(ev.clientX - e.clientX) < 3) return;
      updateMarker(marker.id, { timeSec: snap(marker.timeSec + (ev.clientX - e.clientX) / zoom) });
    });
  };

  const start = inSec ?? 0;
  const end = outSec ?? durationSec;
  const edited = markers?.find((m) => m.id === editing?.id);
  return (
    <>
      {(inSec !== null || outSec !== null) && end > start && (
        <div className="tl-range" style={{ left: start * zoom, width: (end - start) * zoom }}>
          {inSec !== null && <div className="tl-range-edge" title="Entrada (I)" onPointerDown={(e) => dragEdge(e, 'inSec', inSec)} />}
          {outSec !== null && <div className="tl-range-edge tl-range-edge--out" title="Salida (O)" onPointerDown={(e) => dragEdge(e, 'outSec', outSec)} />}
        </div>
      )}
      {markers?.map((m) => (
        <button
          key={m.id}
          type="button"
          className="tl-marker"
          style={{ left: m.timeSec * zoom, background: m.color }}
          aria-label={`Marcador ${m.name || 'sin nombre'} en ${formatTimecode(m.timeSec, fps)}`}
          title={`${m.name || 'Marcador sin nombre'} · ${formatTimecode(m.timeSec, fps)}\nDoble clic: nombre y color`}
          onPointerDown={(e) => dragMarker(e, m)}
          onDoubleClick={(e) => setEditing({ id: m.id, x: e.clientX, y: e.clientY })}
        />
      ))}
      {editing && edited && (
        <div
          ref={popup}
          className="tl-ctx-menu tl-marker-popup"
          style={{ left: Math.min(editing.x, window.innerWidth - 240), top: Math.max(8, editing.y - 96) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            className="tl-select"
            autoFocus
            placeholder="Nombre del marcador"
            aria-label="Nombre del marcador"
            value={edited.name}
            onChange={(e) => updateMarker(edited.id, { name: e.target.value })}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setEditing(null)}
          />
          <div style={{ display: 'flex', gap: 5, alignItems: 'center', padding: '6px 2px 2px' }}>
            {MARKER_COLORS.map((color) => (
              <span
                key={color}
                role="button"
                tabIndex={0}
                aria-label={`Color ${color}`}
                className={`tl-swatch ${edited.color === color ? 'active' : ''}`}
                style={{ background: color }}
                onClick={() => updateMarker(edited.id, { color })}
                onKeyDown={(e) => e.key === 'Enter' && updateMarker(edited.id, { color })}
              />
            ))}
            <button type="button" className="danger" style={{ marginLeft: 'auto' }} onClick={() => deleteMarker(edited.id)}>
              Eliminar
            </button>
          </div>
        </div>
      )}
    </>
  );
}
