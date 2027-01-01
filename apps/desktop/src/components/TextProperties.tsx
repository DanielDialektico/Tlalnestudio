import { useEffect, useRef } from 'react';
import { TEXT_FONTS, textStyleOf } from '../engine/textLayout';
import { useCommands } from '../services/commandBus';
import { useEditorStore } from '../store/editorStore';
import type { GraphicOverlay, TextStyle } from '../types/project';
import { ScrubValue } from './ScrubValue';

const ALIGNS: [TextStyle['align'], string][] = [
  ['left', 'Izquierda'],
  ['center', 'Centro'],
  ['right', 'Derecha'],
];

/** Propiedades de un texto libre: mismas secciones que Premiere (Texto, Alinear y transformar, Aspecto). */
export function TextProperties({ overlay }: { overlay: GraphicOverlay }) {
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const deleteOverlay = useEditorStore((s) => s.deleteOverlay);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const style = textStyleOf(overlay);
  const font = TEXT_FONTS.find((f) => f.name === style.font) ?? TEXT_FONTS[0];
  const set = (patch: Partial<TextStyle>) => updateOverlay(overlay.id, { textStyle: { ...style, ...patch } });

  const focus = () => {
    area.current?.focus();
    area.current?.select();
  };
  useCommands({ 'text.edit': focus });
  // Un texto recién creado queda listo para escribir.
  useEffect(() => {
    if (overlay.title === 'Texto nuevo') focus();
  }, [overlay.id]);

  const number = (label: string, value: number, min: number, max: number, onChange: (v: number) => void, suffix = 'px', step = 1, decimals = 0) => (
    <div className="tl-field">
      <span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <ScrubValue label={label} value={value} min={min} max={max} step={step} decimals={decimals} suffix={suffix} onChange={onChange} />
    </div>
  );
  const color = (label: string, key: 'color' | 'strokeColor' | 'shadowColor' | 'backgroundColor') => (
    <label className="tl-field">
      <span>{label}</span>
      <input type="color" aria-label={`Color de ${label.toLowerCase()}`} value={style[key]} onChange={(e) => set({ [key]: e.target.value })} />
      <span className="tl-field-val">{style[key]}</span>
    </label>
  );

  return (
    <div className="tl-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span className="tl-section-title">Texto</span>
        <button type="button" className="tl-mini-btn" onClick={() => deleteOverlay(overlay.id)}>
          Eliminar
        </button>
      </div>
      <textarea
        ref={area}
        className="tl-select"
        aria-label="Contenido del texto"
        rows={3}
        style={{ width: '100%', resize: 'vertical', marginBottom: 8 }}
        value={overlay.title}
        onChange={(e) => updateOverlay(overlay.id, { title: e.target.value })}
      />
      <label className="tl-field">
        <span>Fuente</span>
        <select className="tl-select" style={{ gridColumn: 'span 2' }} value={style.font} onChange={(e) => set({ font: e.target.value })}>
          {TEXT_FONTS.map((f) => (
            <option key={f.name}>{f.name}</option>
          ))}
        </select>
      </label>
      {number('Tamaño', style.size, 10, 400, (size) => set({ size }))}
      {number('Interlineado', style.lineHeight, 0.7, 2.5, (lineHeight) => set({ lineHeight }), '', 0.05, 2)}
      <div style={{ display: 'flex', gap: 4, margin: '6px 0 12px', flexWrap: 'wrap' }}>
        <button type="button" className={`tl-mini-btn ${style.bold ? 'active' : ''}`} aria-pressed={style.bold} disabled={!font.bold} onClick={() => set({ bold: !style.bold })}>
          Negrita
        </button>
        <button type="button" className={`tl-mini-btn ${style.italic ? 'active' : ''}`} aria-pressed={style.italic} disabled={!font.italic} onClick={() => set({ italic: !style.italic })}>
          Cursiva
        </button>
        {ALIGNS.map(([align, label]) => (
          <button key={align} type="button" className={`tl-mini-btn ${style.align === align ? 'active' : ''}`} aria-pressed={style.align === align} onClick={() => set({ align })}>
            {label}
          </button>
        ))}
      </div>

      <div className="tl-section-title">Alinear y transformar</div>
      {number('Pos X', overlay.x, -2000, 2000, (x) => updateOverlay(overlay.id, { x }))}
      {number('Pos Y', overlay.y, -2000, 2000, (y) => updateOverlay(overlay.id, { y }))}
      {number('Escala', overlay.scale * 100, 15, 300, (v) => updateOverlay(overlay.id, { scale: v / 100 }), '%')}
      <button type="button" className="tl-mini-btn" style={{ marginBottom: 12 }} onClick={() => updateOverlay(overlay.id, { x: 0, y: 0 })}>
        Centrar en el cuadro
      </button>

      <div className="tl-section-title">Aspecto</div>
      {color('Relleno', 'color')}
      {color('Trazo', 'strokeColor')}
      {number('Ancho del trazo', style.strokeWidth, 0, 40, (strokeWidth) => set({ strokeWidth }))}
      {color('Fondo', 'backgroundColor')}
      {number('Opacidad del fondo', style.backgroundOpacity * 100, 0, 100, (v) => set({ backgroundOpacity: v / 100 }), '%')}
      {color('Sombra', 'shadowColor')}
      {number('Opacidad de la sombra', style.shadowOpacity * 100, 0, 100, (v) => set({ shadowOpacity: v / 100 }), '%')}
      {number('Distancia', style.shadowDistance, 0, 100, (shadowDistance) => set({ shadowDistance }))}
      {number('Ángulo', style.shadowAngle, 0, 360, (shadowAngle) => set({ shadowAngle }), '°')}

      <div className="tl-section-title" style={{ marginTop: 12 }}>Tiempo</div>
      {number('Inicio', overlay.startSec, 0, 36000, (startSec) => updateOverlay(overlay.id, { startSec }), 's', 0.1, 2)}
      {number('Duración', overlay.durationSec, 0.1, 600, (durationSec) => updateOverlay(overlay.id, { durationSec }), 's', 0.1, 2)}
    </div>
  );
}
