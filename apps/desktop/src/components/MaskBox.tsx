import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { MAX_MASK_POINTS, formatMaskPoints, isDraftPath, parseMaskPoints, type MaskParams } from '../engine/maskShape';
import { localPoint, posePoint, type Point, type Pose, type Size } from '../engine/monitorTransform';

interface MaskBoxProps {
  mask: MaskParams;
  pose: Pose;
  media: Size;
  frame: Size;
  toStage: (p: Point) => Point;
  fromClient: (e: { clientX: number; clientY: number }) => Point;
  onChange: (patch: Partial<MaskParams>) => void;
  onCancel: () => void;
}

const turn = (p: Point, deg: number): Point => {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};
const r1 = (v: number) => Math.round(v * 100) / 100;

/** Contorno y tiradores de una máscara. Sus medidas van en % de la imagen, así que siguen al clip. */
export function MaskBox({ mask, pose, media, frame, toStage, fromClient, onChange, onCancel }: MaskBoxProps) {
  // Los gestos leen siempre el último valor: el efecto se vuelve a dibujar durante el arrastre.
  const now = useRef({ mask, pose });
  now.current = { mask, pose };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const half = { x: (mask.maskW / 200) * media.width, y: (mask.maskH / 200) * media.height };
  const center = { x: (mask.maskX / 100 - 0.5) * media.width, y: (mask.maskY / 100 - 0.5) * media.height };
  const points = mask.maskShape === 'path' ? parseMaskPoints(mask.maskPoints) : [];
  const drawing = isDraftPath(mask);

  /** De la caja de la máscara (-1 a 1) al área del monitor. */
  const at = (u: number, v: number, extra = 0): Point => {
    const p = turn({ x: u * half.x, y: v * half.y + extra }, mask.maskRotation);
    return toStage(posePoint(pose, media, frame, (center.x + p.x) / (media.width / 2), (center.y + p.y) / (media.height / 2)));
  };
  /** Puntero en píxeles de la imagen, desde el centro de la máscara y sin su giro. */
  const inside = (e: { clientX: number; clientY: number }): Point => {
    const p = localPoint(now.current.pose, frame, fromClient(e));
    return turn({ x: p.x - center.x, y: p.y - center.y }, -mask.maskRotation);
  };

  const drag = (e: ReactPointerEvent<SVGElement>, move: (from: Point, to: Point, ev: PointerEvent) => Partial<MaskParams>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const from = inside(e);
    const onMove = (ev: PointerEvent) => onChange(move(from, inside(ev), ev));
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stop.current = null;
    };
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const moveAll = (e: ReactPointerEvent<SVGElement>) =>
    drag(e, (from, to) => {
      const d = turn({ x: to.x - from.x, y: to.y - from.y }, mask.maskRotation);
      return { maskX: r1(mask.maskX + (d.x / media.width) * 100), maskY: r1(mask.maskY + (d.y / media.height) * 100) };
    });
  const resize = (e: ReactPointerEvent<SVGElement>, u: number, v: number) =>
    drag(e, (_from, to, ev) => {
      const w = u ? Math.max(0.2, (Math.abs(to.x) / media.width) * 200) : mask.maskW;
      const h = v ? Math.max(0.2, (Math.abs(to.y) / media.height) * 200) : mask.maskH;
      if (u && v && ev.shiftKey) {
        const k = Math.max(w / mask.maskW, h / mask.maskH);
        return { maskW: r1(mask.maskW * k), maskH: r1(mask.maskH * k) };
      }
      return { maskW: r1(w), maskH: r1(h) };
    });
  const spin = (e: ReactPointerEvent<SVGElement>) => {
    const start = mask.maskRotation;
    drag(e, (_from, to) => ({ maskRotation: r1(start + (Math.atan2(to.y, to.x) * 180) / Math.PI + 90) }));
  };

  const asPoint = (p: Point): [number, number] => [p.x / half.x, p.y / half.y];
  /** Un punto y coma al final marca la forma cerrada. */
  const save = (list: [number, number][], closed: boolean) => onChange({ maskPoints: formatMaskPoints(list) + (closed ? ';' : '') });
  useEffect(() => {
    if (!drawing) return;
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],[role=dialog]')) return;
      if (!['Enter', 'Escape', 'Backspace', 'Delete'].includes(e.key)) return;
      if (e.key === 'Enter' && (e.target as HTMLElement)?.closest?.('.tl-object-bar button')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'Escape') onCancel();
      else if (e.key === 'Enter') {
        if (points.length >= 3) save(points, true);
      } else if (points.length) save(points.slice(0, -1), false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const movePoint = (e: ReactPointerEvent<SVGElement>, index: number) => {
    if (e.button !== 0) return;
    if (drawing && index === 0 && points.length >= 3) {
      e.stopPropagation();
      save(points, true);
      return;
    }
    if (e.ctrlKey && points.length > 3) {
      e.stopPropagation();
      save(points.filter((_, i) => i !== index), !drawing);
      return;
    }
    drag(e, (_from, to) => ({ maskPoints: formatMaskPoints(points.map((p, i) => (i === index ? asPoint(to) : p))) + (drawing ? '' : ';') }));
  };
  const addPoint = (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (points.length < MAX_MASK_POINTS) save([...points, asPoint(inside(e))], false);
  };

  const radius = Math.min(mask.maskRadius, half.x, half.y);
  const outline: Point[] =
    mask.maskShape === 'path'
      ? points.map(([x, y]) => at(x, y))
      : mask.maskShape === 'rect'
        ? [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([u, v], corner) =>
            Array.from({ length: radius ? 10 : 1 }, (_, i) => {
              const a = (corner + i / 9) * Math.PI / 2;
              return at(u + (Math.cos(a) - u) * radius / half.x, v + (Math.sin(a) - v) * radius / half.y);
            }))
        : Array.from({ length: 72 }, (_, i) => at(Math.cos((i * Math.PI) / 36), Math.sin((i * Math.PI) / 36)));
  const line = outline.map((p) => `${p.x},${p.y}`).join(' ');
  const middle = at(0, 0);
  const top = at(0, -1);
  const reach = Math.hypot(top.x - middle.x, top.y - middle.y) || 1;
  const knob = { x: top.x + ((top.x - middle.x) / reach) * 24, y: top.y + ((top.y - middle.y) / reach) * 24 };
  const handle = (p: Point, key: string, cursor: string, onDown: (e: ReactPointerEvent<SVGElement>) => void) => (
    <rect key={key} data-mask-handle={key} className="tl-mask-handle" x={p.x - 5} y={p.y - 5} width={10} height={10} style={{ cursor }} onPointerDown={onDown} />
  );

  return (
    <>
    <svg className="tl-transform-box" aria-label="Máscara del efecto">
      {drawing && <rect width="100%" height="100%" fill="transparent" style={{ pointerEvents: 'all', cursor: 'crosshair' }} data-mask-canvas onPointerDown={addPoint} />}
      {drawing ? (
        <polyline points={line} className="tl-mask-outline" style={{ fill: 'none' }} />
      ) : (
        <polygon points={line} className="tl-mask-outline" style={{ pointerEvents: 'all', cursor: 'move' }} data-mask-body onPointerDown={moveAll} />
      )}
      {!drawing && points.length > 0 && points.length < MAX_MASK_POINTS && outline.map((a, i) => {
        const b = outline[(i + 1) % points.length];
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={9}
          style={{ pointerEvents: 'stroke', cursor: 'copy' }} onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            save([...points.slice(0, i + 1), asPoint(inside(e)), ...points.slice(i + 1)], true);
          }}><title>Clic para añadir un vértice</title></line>;
      })}
      {mask.maskShape === 'path'
        ? points.map(([x, y], i) => {
            const p = at(x, y);
            return (
              <circle key={i} data-mask-point={i} className="tl-mask-handle" cx={p.x} cy={p.y} r={drawing && i === 0 ? 7 : 5} style={{ cursor: 'pointer' }} onPointerDown={(e) => movePoint(e, i)}>
                <title>{drawing && i === 0 ? 'Clic para cerrar la forma' : 'Arrastra para mover; Ctrl+clic para quitar'}</title>
              </circle>
            );
          })
        : (
          <>
            <line x1={top.x} y1={top.y} x2={knob.x} y2={knob.y} className="tl-mask-outline" />
            <circle className="tl-mask-handle" data-mask-handle="rotate" cx={knob.x} cy={knob.y} r={5} style={{ cursor: 'grab' }} onPointerDown={spin} />
            {[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => handle(at(u, v), `${u},${v}`, 'move', (e) => resize(e, u, v)))}
            {[[0, -1], [1, 0], [0, 1], [-1, 0]].map(([u, v]) => handle(at(u, v), `${u},${v}`, u ? 'ew-resize' : 'ns-resize', (e) => resize(e, u, v)))}
          </>
        )}
    </svg>
    {drawing && (
      <div className="tl-object-bar" onPointerDown={(e) => e.stopPropagation()}>
        <span role="status">{points.length}/{MAX_MASK_POINTS} · {points.length < 3 ? 'Marca al menos 3 puntos' : 'Intro para cerrar'}</span>
        <button type="button" className="tl-mini-btn" disabled={!points.length} onClick={() => save(points.slice(0, -1), false)}>Quitar punto</button>
        <button type="button" className="tl-mini-btn" onClick={onCancel}>Cancelar</button>
        <button type="button" className="dk-btn-primary" disabled={points.length < 3} onClick={() => save(points, true)}>Cerrar</button>
      </div>
    )}
    </>
  );
}
