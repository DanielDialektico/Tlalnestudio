import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { addEffect, effectValues, setEffectParams, withStack } from '../engine/effects/stack';
import { MAX_CURVE_POINTS, curveFunction, formatCurve, parseCurve, type CurvePoint } from '../engine/toneCurve';
import { useEditorStore } from '../store/editorStore';
import type { TimelineClip } from '../types/project';

type Values = Record<string, number | string>;

/** Lee y escribe el primer efecto de un tipo; lo agrega a la pila la primera vez que se cambia. */
function useEffectOf(clip: TimelineClip, type: 'colorWheels' | 'curves') {
  const editEffects = useEditorStore((s) => s.editEffects);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const entry = withStack(clip).effectStack.find((e) => e.type === type);
  const values = (entry ? effectValues(entry, Math.max(0, playheadSec - clip.startSec)) : {}) as Values;
  const change = (patch: Values) =>
    editEffects(clip.id, (c, at, makeId) => {
      const found = withStack(c).effectStack.find((e) => e.type === type);
      if (found) return setEffectParams(c, found.id, patch, at, makeId);
      return addEffect(c, type, patch, makeId);
    });
  return { values, change };
}

/** Sigue el puntero dentro de un recuadro y entrega su posición de 0 a 1. */
function follow(e: ReactPointerEvent<Element>, box: Element, move: (x: number, y: number) => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = box.getBoundingClientRect();
  const at = (ev: { clientX: number; clientY: number }) => move((ev.clientX - rect.left) / rect.width, (ev.clientY - rect.top) / rect.height);
  const onMove = (ev: PointerEvent) => at(ev);
  const end = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function ColorWheels({ clip }: { clip: TimelineClip }) {
  const { values, change } = useEffectOf(clip, 'colorWheels');
  return (
    <div className="tl-section">
      <h3 className="tl-section-title">Ruedas de color</h3>
      <div className="tl-wheels">
        {([['shadow', 'Sombras'], ['mid', 'Medios'], ['light', 'Iluminaciones']] as const).map(([zone, label]) => {
          const [x, y, light] = ['X', 'Y', 'L'].map((k) => Number(values[zone + k] ?? 0));
          const pick = (px: number, py: number) => {
            const v = { x: px * 2 - 1, y: 1 - py * 2 };
            const k = Math.max(1, Math.hypot(v.x, v.y));
            change({ [`${zone}X`]: r2(v.x / k), [`${zone}Y`]: r2(v.y / k) });
          };
          return (
            <div key={zone}>
              <div
                className="tl-wheel"
                role="slider"
                aria-label={`Tono de ${label.toLowerCase()}`}
                aria-valuetext={`${Math.round(Math.hypot(x, y) * 100)} %`}
                title="Arrastra para teñir; doble clic restablece"
                data-wheel={zone}
                onPointerDown={(e) => follow(e, e.currentTarget, pick)}
                onDoubleClick={() => change({ [`${zone}X`]: 0, [`${zone}Y`]: 0, [`${zone}L`]: 0 })}
              >
                <i style={{ left: `${(x + 1) * 50}%`, top: `${(1 - y) * 50}%` }} />
              </div>
              <input type="range" min={-1} max={1} step={0.02} value={light} aria-label={`Luz de ${label.toLowerCase()}`} onDoubleClick={() => change({ [`${zone}L`]: 0 })} onChange={(e) => change({ [`${zone}L`]: Number(e.target.value) })} />
              <span>{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const CHANNELS = [['master', 'RGB', 'var(--blanco)'], ['red', 'R', '#ff5a5a'], ['green', 'G', '#5ccb5f'], ['blue', 'B', '#6f9bff']] as const;

export function CurvesEditor({ clip }: { clip: TimelineClip }) {
  const { values, change } = useEffectOf(clip, 'curves');
  const [channel, setChannel] = useState<(typeof CHANNELS)[number][0]>('master');
  const points = parseCurve(String(values[channel] ?? ''));
  const save = (next: CurvePoint[]) => change({ [channel]: formatCurve(next) });

  const drag = (e: ReactPointerEvent<SVGElement>, list: CurvePoint[], index: number) =>
    follow(e, e.currentTarget.closest('svg')!, (px, py) => {
      // Cada punto se queda entre sus vecinos.
      const low = index === 0 ? 0 : list[index - 1][0] + 0.01;
      const high = index === list.length - 1 ? 1 : list[index + 1][0] - 0.01;
      save(list.map((p, i) => (i === index ? [Math.min(high, Math.max(low, px)), Math.min(1, Math.max(0, 1 - py))] : p)));
    });
  const add = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || points.length >= MAX_CURVE_POINTS) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    if (points.some((p) => Math.abs(p[0] - x) < 0.02)) return;
    const next = [...points, [x, Math.min(1, Math.max(0, 1 - (e.clientY - box.top) / box.height))] as CurvePoint].sort((a, b) => a[0] - b[0]);
    save(next);
    drag(e, next, next.findIndex((p) => p[0] === x));
  };

  return (
    <div className="tl-section">
      <h3 className="tl-section-title">Curvas RGB</h3>
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        {CHANNELS.map(([id, label, tone]) => (
          <button key={id} type="button" className={`tl-mini-btn ${channel === id ? 'active' : ''}`} style={{ color: tone }} aria-pressed={channel === id} onClick={() => setChannel(id)}>
            {label}
          </button>
        ))}
        <button type="button" className="tl-mini-btn" style={{ marginLeft: 'auto' }} onClick={() => change({ [channel]: '' })}>Restablecer</button>
      </div>
      <svg className="tl-curves" viewBox="0 0 100 100" preserveAspectRatio="none" data-curves onPointerDown={add}>
        <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" className="grid" />
        {CHANNELS.map(([id, , tone]) => {
          const text = String(values[id] ?? '');
          if (id !== channel && !text) return null;
          const f = curveFunction(parseCurve(text));
          return <polyline key={id} points={Array.from({ length: 65 }, (_, i) => `${(i / 64) * 100},${(1 - f(i / 64)) * 100}`).join(' ')} style={{ stroke: tone, opacity: id === channel ? 1 : 0.35 }} />;
        })}
        {points.map((p, i) => (
          <circle
            key={i}
            data-curve-point={i}
            cx={p[0] * 100}
            cy={(1 - p[1]) * 100}
            r={2.6}
            onPointerDown={(e) => {
              if (e.ctrlKey && i > 0 && i < points.length - 1) {
                e.stopPropagation();
                save(points.filter((_, n) => n !== i));
              } else drag(e, points, i);
            }}
          >
            <title>Arrastra para moverlo; Ctrl+clic lo quita</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}
