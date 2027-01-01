import { useEditorStore } from '../store/editorStore';
import { DEFAULT_SHAPE, type GraphicOverlay, type ShapeStyle } from '../types/project';
import { ScrubValue } from './ScrubValue';

/** Propiedades de una forma: tipo, medidas y aspecto. */
export function ShapeProperties({ overlay }: { overlay: GraphicOverlay }) {
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const deleteOverlay = useEditorStore((s) => s.deleteOverlay);
  const shape = overlay.shape ?? DEFAULT_SHAPE;
  const set = (patch: Partial<ShapeStyle>) => updateOverlay(overlay.id, { shape: { ...shape, ...patch } });
  const number = (label: string, value: number, min: number, max: number, onChange: (v: number) => void, suffix = 'px', step = 1, decimals = 0) => (
    <div className="tl-field">
      <span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <ScrubValue label={label} value={value} min={min} max={max} step={step} decimals={decimals} suffix={suffix} onChange={onChange} />
    </div>
  );
  return (
    <div className="tl-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span className="tl-section-title">Forma</span>
        <button type="button" className="tl-mini-btn" onClick={() => deleteOverlay(overlay.id)}>Eliminar</button>
      </div>
      <label className="tl-field">
        <span>Tipo</span>
        <select className="tl-select" style={{ gridColumn: 'span 2' }} value={shape.type} onChange={(e) => set({ type: e.target.value as ShapeStyle['type'] })}>
          <option value="rect">Rectángulo</option>
          <option value="ellipse">Elipse</option>
          <option value="polygon">Polígono</option>
        </select>
      </label>
      {number('Ancho', shape.width, 4, 4000, (width) => set({ width }))}
      {number('Alto', shape.height, 4, 4000, (height) => set({ height }))}
      {shape.type === 'rect' && number('Esquinas', shape.radius, 0, 500, (radius) => set({ radius }))}
      {shape.type === 'polygon' && number('Lados', shape.sides, 3, 12, (sides) => set({ sides }), '')}
      <div className="tl-section-title" style={{ marginTop: 12 }}>Alinear y transformar</div>
      {number('Pos X', overlay.x, -2000, 2000, (x) => updateOverlay(overlay.id, { x }))}
      {number('Pos Y', overlay.y, -2000, 2000, (y) => updateOverlay(overlay.id, { y }))}
      {number('Rotación', shape.rotation, -180, 180, (rotation) => set({ rotation }), '°', 0.5, 1)}
      <button type="button" className="tl-mini-btn" style={{ marginBottom: 12 }} onClick={() => updateOverlay(overlay.id, { x: 0, y: 0 })}>Centrar en el cuadro</button>
      <div className="tl-section-title">Aspecto</div>
      <label className="tl-field">
        <span>Relleno</span>
        <input type="color" aria-label="Color de relleno" value={shape.fill} onChange={(e) => set({ fill: e.target.value })} />
        <span className="tl-field-val">{shape.fill}</span>
      </label>
      {number('Opacidad del relleno', shape.fillOpacity * 100, 0, 100, (v) => set({ fillOpacity: v / 100 }), '%')}
      <label className="tl-field">
        <span>Trazo</span>
        <input type="color" aria-label="Color de trazo" value={shape.strokeColor} onChange={(e) => set({ strokeColor: e.target.value })} />
        <span className="tl-field-val">{shape.strokeColor}</span>
      </label>
      {number('Ancho del trazo', shape.strokeWidth, 0, 100, (strokeWidth) => set({ strokeWidth }))}
      <div className="tl-section-title" style={{ marginTop: 12 }}>Tiempo</div>
      {number('Inicio', overlay.startSec, 0, 36000, (startSec) => updateOverlay(overlay.id, { startSec }), 's', 0.1, 2)}
      {number('Duración', overlay.durationSec, 0.1, 600, (durationSec) => updateOverlay(overlay.id, { durationSec }), 's', 0.1, 2)}
    </div>
  );
}
