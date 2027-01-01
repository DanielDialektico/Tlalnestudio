import { MARKER_COLORS } from '../engine/sequence';
import { useEditorStore } from '../store/editorStore';
import { formatTimecode } from '../types/project';

/** Panel Marcadores: lista de la secuencia; el tiempo lleva el cabezal al marcador. */
export function MarkersPanel() {
  const markers = useEditorStore((s) => s.project.markers) ?? [];
  const fps = useEditorStore((s) => s.project.settings.fps);
  const { updateMarker, deleteMarker, setPlayheadSec, addMarker } = useEditorStore.getState();
  return (
    <div className="tl-markers">
      {markers.length === 0 && <p style={{ color: 'var(--gris)', fontSize: 12 }}>Aún no hay marcadores. Pulsa M para poner uno en el cabezal.</p>}
      {markers.map((m) => (
        <div key={m.id} className="tl-marker-row" style={{ borderLeftColor: m.color }}>
          <button type="button" className="tl-mini-btn" title="Ir al marcador" onClick={() => setPlayheadSec(m.timeSec)}>
            {formatTimecode(m.timeSec, fps)}
          </button>
          <input className="tl-select" aria-label="Nombre del marcador" placeholder="Sin nombre" value={m.name} onChange={(e) => updateMarker(m.id, { name: e.target.value })} />
          <button
            type="button"
            className="tl-mini-btn"
            title="Cambiar de color"
            style={{ color: m.color }}
            onClick={() => updateMarker(m.id, { color: MARKER_COLORS[(MARKER_COLORS.indexOf(m.color) + 1) % MARKER_COLORS.length] })}
          >
            ■
          </button>
          <button type="button" className="tl-mini-btn" aria-label="Eliminar marcador" onClick={() => deleteMarker(m.id)}>×</button>
        </div>
      ))}
      <button type="button" className="dk-btn-ghost" style={{ marginTop: 8 }} onClick={() => addMarker()}>+ Marcador en el cabezal</button>
    </div>
  );
}
