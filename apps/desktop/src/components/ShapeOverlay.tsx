import type { PointerEvent as ReactPointerEvent } from 'react';
import { shapeOutline } from '../engine/shapeOutline';
import type { GraphicOverlay } from '../types/project';

interface ShapeOverlayProps {
  overlay: GraphicOverlay;
  frameW: number;
  frameH: number;
  screenScale: number;
  selected: boolean;
  onPointerDown: (e: ReactPointerEvent<SVGElement>) => void;
  onChange: (patch: Partial<GraphicOverlay>) => void;
}

/** Forma en el Monitor de Programa; `shape_outline.py` dibuja lo mismo al exportar. */
export function ShapeOverlay({ overlay, frameW, frameH, screenScale, selected, onPointerDown, onChange }: ShapeOverlayProps) {
  const s = overlay.shape;
  if (!s) return null;
  const px = 1 / screenScale;
  const center = { x: frameW / 2 + overlay.x, y: frameH / 2 + overlay.y };
  const a = (s.rotation * Math.PI) / 180;
  const at = (u: number, v: number, extra = 0) => {
    const x = (u * s.width) / 2;
    const y = (v * s.height) / 2 + extra;
    return { x: center.x + x * Math.cos(a) - y * Math.sin(a), y: center.y + x * Math.sin(a) + y * Math.cos(a) };
  };
  const points = shapeOutline(overlay, s, frameW, frameH).map((p) => `${p.x},${p.y}`).join(' ');

  const drag = (e: ReactPointerEvent<SVGElement>, move: (dx: number, dy: number, ev: PointerEvent) => void) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => move(((ev.clientX - box.left) * frameW) / box.width - center.x, ((ev.clientY - box.top) * frameH) / box.height - center.y, ev);
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  /** La esquina opuesta se queda en su sitio; con Mayús se conserva la proporción. */
  const resize = (e: ReactPointerEvent<SVGElement>, u: number, v: number) =>
    drag(e, (dx, dy, ev) => {
      const p = { x: dx * Math.cos(a) + dy * Math.sin(a), y: -dx * Math.sin(a) + dy * Math.cos(a) };
      let width = Math.max(4, u * p.x + s.width / 2);
      let height = Math.max(4, v * p.y + s.height / 2);
      if (ev.shiftKey) {
        const k = Math.max(width / s.width, height / s.height);
        width = s.width * k;
        height = s.height * k;
      }
      const mid = { x: (u * (width - s.width)) / 2, y: (v * (height - s.height)) / 2 };
      onChange({
        x: Math.round(overlay.x + mid.x * Math.cos(a) - mid.y * Math.sin(a)),
        y: Math.round(overlay.y + mid.x * Math.sin(a) + mid.y * Math.cos(a)),
        shape: { ...s, width: Math.round(width), height: Math.round(height) },
      });
    });
  const knob = at(0, -1, -26 * px);
  const top = at(0, -1);

  return (
    <svg data-shape-overlay={overlay.id} width={frameW} height={frameH} viewBox={`0 0 ${frameW} ${frameH}`} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
      <polygon points={points} fill={s.fill} fillOpacity={s.fillOpacity} stroke={s.strokeWidth > 0 ? s.strokeColor : 'none'} strokeWidth={s.strokeWidth} strokeLinejoin="round" style={{ pointerEvents: 'all', cursor: 'move' }} onPointerDown={onPointerDown} />
      {selected && (
        <>
          <polygon points={[at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)].map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--cian)" strokeWidth={1.5 * px} />
          <line x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} stroke="var(--cian)" strokeWidth={1.5 * px} />
          <circle cx={knob.x} cy={knob.y} r={5 * px} fill="var(--blanco)" stroke="var(--cian)" strokeWidth={1.5 * px} data-shape-handle="rotate" style={{ pointerEvents: 'auto', cursor: 'grab' }}
            onPointerDown={(e) => drag(e, (dx, dy, ev) => {
              const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
              onChange({ shape: { ...s, rotation: ev.shiftKey ? Math.round(angle / 45) * 45 : Math.round(angle * 10) / 10 } });
            })} />
          {[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
            const p = at(u, v);
            return (
              <rect key={`${u},${v}`} data-shape-handle={`${u},${v}`} x={p.x - 5 * px} y={p.y - 5 * px} width={10 * px} height={10 * px} fill="var(--blanco)" stroke="var(--cian)" strokeWidth={1.5 * px}
                style={{ pointerEvents: 'auto', cursor: u === v ? 'nwse-resize' : 'nesw-resize' }} onPointerDown={(e) => resize(e, u, v)} />
            );
          })}
        </>
      )}
    </svg>
  );
}
