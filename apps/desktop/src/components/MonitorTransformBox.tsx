import type { PointerEvent as ReactPointerEvent } from 'react';
import { poseCenter, posePoint, type Point, type Pose, type Size } from '../engine/monitorTransform';

export type HandleMode = 'scale' | 'scale-x' | 'scale-y' | 'rotate' | 'anchor';

interface MonitorTransformBoxProps {
  pose: Pose;
  media: Size;
  frame: Size;
  /** Convierte píxeles del proyecto en píxeles del área del monitor. */
  toStage: (p: Point) => Point;
  guides: { x: number | null; y: number | null };
  onHandleDown: (e: ReactPointerEvent<SVGElement>, mode: HandleMode) => void;
}

const HANDLES = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
] as const;
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" fill="none" stroke-linecap="round"><path d="M17 7a7.5 7.5 0 1 0 1.5 5M17.5 2.5V7H13" stroke="black" stroke-width="4"/><path d="M17 7a7.5 7.5 0 1 0 1.5 5M17.5 2.5V7H13" stroke="white" stroke-width="1.8"/></svg>'
)}") 11 11, grab`;

/** Marco azul con ocho tiradores y centro, como la manipulación directa de Premiere. */
export function MonitorTransformBox({ pose, media, frame, toStage, guides, onHandleDown }: MonitorTransformBoxProps) {
  const at = (u: number, v: number) => toStage(posePoint(pose, media, frame, u, v));
  const center = toStage(poseCenter(pose, frame));
  const outline = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)].map((p) => `${p.x},${p.y}`).join(' ');
  const topLeft = toStage({ x: 0, y: 0 });
  const bottomRight = toStage({ x: frame.width, y: frame.height });
  const small = Math.hypot(at(1, 0).x - at(-1, 0).x, at(1, 0).y - at(-1, 0).y) < 44 ||
    Math.hypot(at(0, 1).x - at(0, -1).x, at(0, 1).y - at(0, -1).y) < 44;

  return (
    <svg className="tl-transform-box" aria-label="Tiradores del clip">
      {guides.x !== null && (
        <line className="tl-snap-guide" x1={toStage({ x: guides.x, y: 0 }).x} x2={toStage({ x: guides.x, y: 0 }).x} y1={topLeft.y} y2={bottomRight.y} />
      )}
      {guides.y !== null && (
        <line className="tl-snap-guide" y1={toStage({ x: 0, y: guides.y }).y} y2={toStage({ x: 0, y: guides.y }).y} x1={topLeft.x} x2={bottomRight.x} />
      )}
      <polygon points={outline} className="tl-transform-outline" />
      {HANDLES.filter(([u, v]) => u !== 0 && v !== 0).map(([u, v]) => {
        const p = at(u, v);
        return (
          <circle
            key={`r${u}${v}`}
            className="tl-transform-rotate"
            data-rotate={`${u},${v}`}
            cx={p.x}
            cy={p.y}
            r={20}
            style={{ cursor: ROTATE_CURSOR }}
            onPointerDown={(e) => onHandleDown(e, 'rotate')}
          />
        );
      })}
      {HANDLES.filter(([u, v]) => !small || (u !== 0 && v !== 0)).map(([u, v]) => {
        const p = at(u, v);
        const angle = (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
        const cursor = u !== 0 && v !== 0
          ? CURSORS[(Math.floor((((angle % 180) + 180) % 180) / 90) * 2 + 1) % 4]
          : CURSORS[Math.round((((angle % 180) + 180) % 180) / 45) % 4];
        return (
          <rect
            key={`h${u}${v}`}
            className="tl-transform-handle"
            data-handle={`${u},${v}`}
            x={p.x - 5}
            y={p.y - 5}
            width={10}
            height={10}
            style={{ cursor }}
            onPointerDown={(e) => onHandleDown(e, u === 0 ? 'scale-y' : v === 0 ? 'scale-x' : 'scale')}
          />
        );
      })}
      <g className="tl-transform-anchor" data-anchor style={{ cursor: 'move', pointerEvents: 'all' }} onPointerDown={(e) => onHandleDown(e, 'anchor')}>
        <title>Punto de anclaje: la escala y el giro parten de aquí</title>
        <circle cx={center.x} cy={center.y} r={9} fill="transparent" stroke="none" />
        <circle cx={center.x} cy={center.y} r={4.5} fill="none" />
        <path d={`M${center.x - 8} ${center.y}h16M${center.x} ${center.y - 8}v16`} />
      </g>
    </svg>
  );
}
