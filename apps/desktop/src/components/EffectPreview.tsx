import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getClipRenderer } from '../engine/clipRenderer';
import { currentLayer } from '../engine/programFrame';
import { SHADER_EFFECTS, SHADER_TRANSITIONS } from '../engine/shaders';
import { defaultParams } from '../engine/effects/stackEffects';
import type { CatalogItem } from '../engine/effects/catalog';
import type { EffectOp } from '../engine/effectOps';
import { useEditorStore } from '../store/editorStore';

const size: [number, number] = [320, 180];

// Una imagen de referencia cuando no hay clip seleccionado y una segunda toma para las transiciones.
function sample(second: boolean) {
  const c = document.createElement('canvas');
  [c.width, c.height] = size;
  const ctx = c.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 320, 180);
  gradient.addColorStop(0, second ? '#ffac46' : '#153175');
  gradient.addColorStop(1, second ? '#a12867' : '#35d7c2');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, ...size);
  ctx.fillStyle = second ? '#fee9b2' : '#e6fcfc';
  ctx.beginPath();
  ctx.arc(second ? 220 : 92, 70, 35, 0, Math.PI * 2);
  ctx.fill();
  for (let layer = 0; layer < 3; layer++) {
    ctx.fillStyle = ['#442a6855', '#301e5677', '#151432'][layer];
    ctx.beginPath();
    ctx.moveTo(0, 180);
    for (let i = 0; i <= 8; i++) ctx.lineTo(i * 40, 92 + 25 * layer + 23 * Math.sin(i * 1.6 + layer + Number(second)));
    ctx.lineTo(320, 180);
    ctx.fill();
  }
  return c;
}

function draw(ctx: CanvasRenderingContext2D, item: CatalogItem, a: HTMLCanvasElement, b: HTMLCanvasElement, t: number) {
  const { action } = item;
  ctx.clearRect(0, 0, ...size);
  if (action.type === 'transition') {
    if (SHADER_TRANSITIONS.has(action.transition)) {
      ctx.drawImage(getClipRenderer().transition(action.transition, {}, t, a, b, size, size, 1), 0, 0);
    } else {
      const dip = action.transition === 'dip-to-black';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, ...size);
      ctx.globalAlpha = dip ? Math.abs(t * 2 - 1) : 1;
      ctx.drawImage(dip && t >= 0.5 ? b : a, 0, 0);
      if (!dip) { ctx.globalAlpha = t; ctx.drawImage(b, 0, 0); }
      ctx.globalAlpha = 1;
    }
  } else if (action.type === 'effect') {
    const { type } = action.def;
    const params = defaultParams(action.def);
    const op: EffectOp = SHADER_EFFECTS.has(type)
      ? { type: 'shader', shader: type, params, time: t, duration: 1 }
      : { type, ...params } as EffectOp;
    ctx.drawImage(getClipRenderer().render({ source: a, size, sourceSize: size, projectSize: size, ops: [op], luts: new Map() }), 0, 0);
  }
}

export function EffectPreview({ item, row }: { item: CatalogItem; row: HTMLElement }) {
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const visual = item.action.type === 'transition' || (item.media === 'video' && item.action.type === 'effect'
    && !['trackMatte', 'lut', 'stabilize'].includes(item.action.def.type));
  useEffect(() => {
    const timer = window.setTimeout(() => setOpen(true), 300);
    const hide = () => { clearTimeout(timer); setOpen(false); };
    window.addEventListener('scroll', hide, true);
    return () => { hide(); window.removeEventListener('scroll', hide, true); };
  }, [row]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!open || !ctx) return;
    const a = sample(false), b = sample(true);
    const { project, selectedClipId } = useEditorStore.getState();
    const selected = project.clips.find(c => c.id === selectedClipId);
    const source = currentLayer((selected?.kind === 'audio' ? selected.linkedClipId : selected?.id) ?? '');
    let label = 'Ejemplo';
    if (source && (!(source instanceof HTMLVideoElement) || source.readyState >= 2)) {
      const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
      const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
      if (width && height) {
        const k = Math.min(size[0] / width, size[1] / height);
        const input = a.getContext('2d')!;
        input.clearRect(0, 0, ...size);
        input.drawImage(source, (320 - width*k)/2, (180 - height*k)/2, width*k, height*k);
        label = 'Clip seleccionado';
      }
    }
    let next = 0;
    const show = (t: number) => {
      try {
        draw(ctx, item, a, b, t);
        setCaption(label + (item.action.type === 'transition' ? ' · Desliza para recorrer' : ''));
      } catch {
        setCaption('Vista previa no disponible');
      }
    };
    show(0.5);
    const move = (e: MouseEvent) => {
      if (item.action.type !== 'transition') return;
      const rect = row.getBoundingClientRect();
      cancelAnimationFrame(next);
      next = requestAnimationFrame(() => show(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))));
    };
    row.addEventListener('mousemove', move);
    return () => { cancelAnimationFrame(next); row.removeEventListener('mousemove', move); };
  }, [item, row, open]);

  if (!open || !row.isConnected) return null;
  const rect = row.getBoundingClientRect();
  const left = rect.right + 240 < innerWidth ? rect.right + 8 : Math.max(6, rect.left - 240);
  const top = Math.max(6, Math.min(rect.top - 40, innerHeight - (visual ? 286 : 150)));
  return createPortal(<aside className="tl-fx-preview" role="tooltip" style={{ left, top }}>
    <b>{item.name}</b>
    <small>{item.root} · {item.folder}</small>
    {visual && <canvas ref={canvas} width={size[0]} height={size[1]} />}
    {visual && <small>{caption}</small>}
    <span>{item.description}</span>
    <small>Doble clic para aplicar</small>
  </aside>, document.body);
}
