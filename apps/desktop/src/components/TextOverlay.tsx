import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { computeTextLayout, cssFamily } from '../engine/textLayout';
import { measureTextLine } from '../engine/textCanvas';
import { runCommand } from '../services/commandBus';
import type { GraphicOverlay } from '../types/project';

interface TextOverlayProps {
  overlay: GraphicOverlay;
  frameW: number;
  frameH: number;
  /** Píxeles de pantalla por píxel del proyecto, para que los tiradores no cambien de tamaño. */
  screenScale: number;
  selected: boolean;
  onPointerDown: (e: ReactPointerEvent<SVGElement>) => void;
  onScale: (scale: number) => void;
}

/** Texto libre en el Monitor de Programa; `overlays.py` dibuja lo mismo al exportar. */
export function TextOverlay({ overlay, frameW, frameH, screenScale, selected, onPointerDown, onScale }: TextOverlayProps) {
  const [, fontsReady] = useState(0);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && fontsReady((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [overlay.textStyle?.font, overlay.textStyle?.bold]);

  const { style, size, stroke, anchorX, lines, shadow, box } = computeTextLayout(overlay, frameW, frameH, measureTextLine);
  const px = 1 / screenScale;

  const glyphs = (dx: number, dy: number, fill: string, line: string) =>
    lines.map((l, i) => (
      <text
        key={i}
        x={anchorX + dx}
        y={l.baseline + dy}
        fill={fill}
        stroke={stroke > 0 ? line : 'none'}
        strokeWidth={stroke * 2}
        strokeLinejoin="round"
        style={{ paintOrder: 'stroke', whiteSpace: 'pre' }}
      >
        {l.text}
      </text>
    ));

  const startScale = (e: ReactPointerEvent<SVGRectElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!svg) return;
    const cx = svg.left + (anchorX * svg.width) / frameW;
    const cy = svg.top + ((frameH / 2 + overlay.y) * svg.height) / frameH;
    const start = Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy));
    const from = overlay.scale;
    const move = (ev: PointerEvent) => onScale((from * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / start);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <svg
      data-text-overlay={overlay.id}
      width={frameW}
      height={frameH}
      viewBox={`0 0 ${frameW} ${frameH}`}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'visible',
        pointerEvents: 'none',
        fontFamily: cssFamily(style.font),
        fontSize: size,
        fontWeight: style.bold ? 700 : 400,
        fontStyle: style.italic ? 'italic' : 'normal',
      }}
      textAnchor={{ left: 'start', center: 'middle', right: 'end' }[style.align] as 'start' | 'middle' | 'end'}
    >
      {style.backgroundOpacity > 0 && <rect {...box} fill={style.backgroundColor} opacity={style.backgroundOpacity} />}
      {style.shadowOpacity > 0 && <g opacity={style.shadowOpacity}>{glyphs(shadow.x, shadow.y, style.shadowColor, style.shadowColor)}</g>}
      {glyphs(0, 0, style.color, style.strokeColor)}
      <rect
        {...box}
        fill="transparent"
        stroke={selected ? 'var(--cian)' : 'none'}
        strokeWidth={1.5 * px}
        style={{ pointerEvents: 'auto', cursor: 'move' }}
        onPointerDown={onPointerDown}
        onDoubleClick={() => runCommand('text.edit')}
      />
      {selected &&
        [0, 1, 2, 3].map((n) => (
          <rect
            key={n}
            data-text-handle={n}
            x={box.x + (n % 2) * box.width - 5 * px}
            y={box.y + (n > 1 ? 1 : 0) * box.height - 5 * px}
            width={10 * px}
            height={10 * px}
            fill="var(--blanco)"
            stroke="var(--cian)"
            strokeWidth={1.5 * px}
            style={{ pointerEvents: 'auto', cursor: n === 0 || n === 3 ? 'nwse-resize' : 'nesw-resize' }}
            onPointerDown={startScale}
          />
        ))}
    </svg>
  );
}
