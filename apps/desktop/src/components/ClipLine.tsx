import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { evaluateClipStateAtTime } from '../engine/keyframes';
import { useEditorStore } from '../store/editorStore';
import type { Keyframe, TimelineClip } from '../types/project';

const MIN_DB = -48;
const MAX_DB = 12;
const PAD = 5;

interface ClipLineProps {
  clip: TimelineClip;
  width: number;
  height: number;
  pxPerSec: number;
  pen: boolean;
  locked: boolean;
}

/** Línea de opacidad o volumen sobre el clip: se arrastra para cambiar el nivel y, con la Pluma o Ctrl, se le ponen keyframes. */
export function ClipLine({ clip, width, height, pxPerSec, pen, locked }: ClipLineProps) {
  const [label, setLabel] = useState<{ x: number; y: number; text: string } | null>(null);
  const audio = clip.kind === 'audio';
  const prop = audio ? 'volumeDb' : 'opacity';
  const keys: Keyframe[] = clip.keyframes[prop] ?? [];
  const low = audio ? MIN_DB : 0;
  const high = audio ? MAX_DB : 1;
  const span = height - PAD * 2;

  const toY = (v: number) => PAD + (1 - (Math.min(high, Math.max(low, v)) - low) / (high - low)) * span;
  const clamp = (v: number) => {
    const inRange = Math.min(high, Math.max(low, v));
    return audio ? Math.round(inRange * 10) / 10 : Math.round(inRange * 100) / 100;
  };
  const perPx = (high - low) / span;
  const text = (v: number) => (audio ? `${v.toFixed(1)} dB` : `${Math.round(v * 100)} %`);
  const valueAt = (t: number) => evaluateClipStateAtTime(clip, t)[prop];

  const steps = keys.length ? Math.min(80, Math.max(2, Math.round(width / 5))) : 1;
  const times = [...new Set([...Array.from({ length: steps + 1 }, (_, i) => (i / steps) * clip.durationSec), ...keys.map((k) => k.timeSec)])]
    .filter((t) => t >= 0 && t <= clip.durationSec)
    .sort((a, b) => a - b);
  const line = times.map((t) => `${(t * pxPerSec).toFixed(1)},${toY(valueAt(t)).toFixed(1)}`).join(' ');

  const S = () => useEditorStore.getState();
  const drag = (e: ReactPointerEvent<SVGElement>, change: (dx: number, dy: number) => number) => {
    const box = e.currentTarget.closest('svg')!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const value = change(ev.clientX - e.clientX, ev.clientY - e.clientY);
      setLabel({ x: Math.min(width - 48, Math.max(2, ev.clientX - box.left + 8)), y: Math.min(height - 4, Math.max(12, toY(value) - 4)), text: text(value) });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setLabel(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const onLine = (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    S().setSelectedClipId(clip.id);
    const box = e.currentTarget.closest('svg')!.getBoundingClientRect();
    const at = Math.min(clip.durationSec, Math.max(0, (e.clientX - box.left) / pxPerSec));
    if (pen || e.ctrlKey || e.metaKey) {
      S().setClipKeyframe(clip.id, prop, at, clamp(valueAt(at)), 'linear');
      return;
    }
    if (!keys.length) {
      const start = valueAt(0);
      drag(e, (_dx, dy) => {
        const value = clamp(start - dy * perPx);
        if (audio) S().updateClipAudio(clip.id, { volumeDb: value });
        else S().updateClipTransform(clip.id, { opacity: value });
        return value;
      });
      return;
    }
    // Entre dos keyframes se mueve el tramo entero.
    const sorted = [...keys].sort((a, b) => a.timeSec - b.timeSec);
    const next = sorted.findIndex((k) => k.timeSec > at);
    const ends = next === -1 ? [sorted[sorted.length - 1]] : next === 0 ? [sorted[0]] : [sorted[next - 1], sorted[next]];
    drag(e, (_dx, dy) => {
      ends.forEach((k) => S().updateKeyframe(clip.id, prop, k.id, { value: clamp(k.value - dy * perPx) }));
      return clamp(ends[0].value - dy * perPx);
    });
  };

  const onKey = (e: ReactPointerEvent<SVGElement>, key: Keyframe) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    S().setSelectedClipId(clip.id);
    if (e.ctrlKey || e.metaKey || e.altKey) {
      S().removeClipKeyframe(clip.id, prop, key.id);
      return;
    }
    // No puede pasar sobre sus vecinos.
    const others = keys.filter((k) => k.id !== key.id).map((k) => k.timeSec);
    const from = Math.max(0, ...others.filter((t) => t < key.timeSec).map((t) => t + 0.01));
    const to = Math.min(clip.durationSec, ...others.filter((t) => t > key.timeSec).map((t) => t - 0.01));
    drag(e, (dx, dy) => {
      const value = clamp(key.value - dy * perPx);
      S().updateKeyframe(clip.id, prop, key.id, { value, timeSec: Math.min(to, Math.max(from, key.timeSec + dx / pxPerSec)) });
      return value;
    });
  };

  const events = locked ? 'none' : undefined;
  return (
    <svg className={`tl-clip-line tl-clip-line--${audio ? 'audio' : 'video'}`} width={width} height={height} aria-hidden="true">
      <polyline points={line} />
      <polyline points={line} className="tl-clip-line-hit" data-clip-line={prop} style={{ cursor: pen ? 'copy' : 'ns-resize', pointerEvents: events }} onPointerDown={onLine}>
        <title>{audio ? 'Volumen' : 'Opacidad'}: arrastra para cambiarlo; Ctrl+clic o la Pluma (P) agrega un keyframe</title>
      </polyline>
      {keys
        .filter((k) => k.timeSec >= 0 && k.timeSec <= clip.durationSec)
        .map((k) => {
          const x = k.timeSec * pxPerSec;
          const y = toY(k.value);
          return (
            <path key={k.id} data-clip-key={k.id} d={`M${x} ${y - 5}L${x + 5} ${y}L${x} ${y + 5}L${x - 5} ${y}Z`} style={{ pointerEvents: events }} onPointerDown={(e) => onKey(e, k)}>
              <title>{text(k.value)}: arrastra para moverlo; Ctrl+clic lo quita</title>
            </path>
          );
        })}
      {label && (
        <text x={label.x} y={label.y}>
          {label.text}
        </text>
      )}
    </svg>
  );
}
