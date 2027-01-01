import type { BlendMode, GraphicOverlay, TimelineClip, TlalneProject } from '../types/project';
import { getClipRenderer } from './clipRenderer';
import { expandCuts } from './cutTransitions';
import { overlayOrder, visibleOverlays } from './graphicTracks';
import { computeOverlayLayout } from './overlayLayout';
import { computeClipPresentation } from './presentation';
import { SHADER_TRANSITIONS, growClip } from './shaders';
import { drawShapeOverlay } from './shapeOutline';
import { clipMattes, hiddenByMatte, matteScene } from './trackMatte';
import { drawTextOverlay } from './textCanvas';
import { SUBTITLE_LOOKS, activeCues, cueWords, layoutCue, measureEm, subtitleTexts } from './subtitleLayout';

/** Imagen ya procesada de cada capa visible en el monitor. */
export interface LayerSource {
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
  size: () => [number, number];
}

/** El lienzo llama de otra forma a dos modos de CSS. */
const COMPOSITE: Partial<Record<BlendMode, GlobalCompositeOperation>> = { normal: 'source-over', 'plus-lighter': 'lighter' };

const layers = new Map<string, LayerSource>();

/** Fuente ya decodificada para la vista previa del catálogo. No altera la reproducción. */
export function currentLayer(clipId: string) {
  return layers.get(clipId)?.element;
}

export function registerLayer(clipId: string, layer: LayerSource): () => void {
  layers.set(clipId, layer);
  return () => {
    if (layers.get(clipId) === layer) layers.delete(clipId);
  };
}

export function visibleClips(project: TlalneProject, timeSec: number): TimelineClip[] {
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  return expandCuts(project)
    .filter((c) => {
      const t = tracks.get(c.trackId);
      return !c.disabled && t?.kind === 'video' && t.visible && timeSec >= c.startSec && timeSec < c.startSec + c.durationSec;
    })
    .sort((a, b) => (tracks.get(a.trackId)?.order ?? 0) - (tracks.get(b.trackId)?.order ?? 0) || a.startSec - b.startSec);
}

/** Transición que dibuja la tarjeta gráfica: mezcla los encuadres del clip que sale y del que entra. */
export interface ActiveTransition {
  /** Clip que la lleva; da la altura y el modo de fusión. */
  owner: TimelineClip;
  from?: TimelineClip;
  to?: TimelineClip;
  type: string;
  params: Record<string, unknown>;
  progress: number;
  durationSec: number;
}

type Layer =
  | { clip: TimelineClip; overlay?: never; transition?: never }
  | { overlay: GraphicOverlay; clip?: never; transition?: never }
  | { transition: ActiveTransition; clip?: never; overlay?: never };

function transitionAt(clip: TimelineClip, timeSec: number, visible: TimelineClip[]): ActiveTransition | null {
  if (clip.adjustment) return null;
  const local = timeSec - clip.startSec;
  for (const [edge, t] of [['in', clip.transitionIn], ['out', clip.transitionOut]] as const) {
    if (!t || !SHADER_TRANSITIONS.has(t.type) || t.durationSec <= 0.02) continue;
    const durationSec = Math.min(t.durationSec, clip.durationSec * 0.5);
    const progress = edge === 'in' ? local / durationSec : 1 - (clip.durationSec - local) / durationSec;
    if (edge === 'in' ? progress >= 1 : progress < 0) continue;
    const sides = edge === 'in' ? { from: visible.find((c) => c.id === t.fromClipId), to: clip } : { from: clip };
    return { owner: clip, ...sides, type: t.type, params: t.params ?? {}, progress: Math.min(1, Math.max(0, progress)), durationSec };
  }
  return null;
}

/** Clips, transiciones y gráficos visibles, de abajo hacia arriba. En la misma altura, los gráficos van encima. */
export function visibleLayers(project: TlalneProject, timeSec: number): Layer[] {
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const hidden = hiddenByMatte(project);
  const overlays = visibleOverlays(project, timeSec).filter((o) => !hidden.has(o.id));
  const out: Layer[] = [];
  const clips = visibleClips(project, timeSec);
  const matted = (clip: TimelineClip): ActiveTransition | null =>
    clipMattes(clip, project).length ? { owner: clip, from: clip, type: 'trackMatte', params: {}, progress: 0, durationSec: 1 } : null;
  const transitions = new Map(clips.map((c) => [c.id, transitionAt(c, timeSec, clips) ?? matted(c)]));
  const leaving = new Set([...transitions.values()].flatMap((t) => (t?.from && t.from !== t.owner ? [t.from.id] : [])));
  for (const clip of clips) {
    if (leaving.has(clip.id) || hidden.has(clip.id)) continue;
    const order = tracks.get(clip.trackId)?.order ?? 0;
    while (overlays.length && overlayOrder(tracks, overlays[0]) < order) out.push({ overlay: overlays.shift()! });
    const transition = transitions.get(clip.id);
    out.push(transition ? { transition } : { clip });
  }
  return [...out, ...overlays.map((overlay) => ({ overlay }))];
}

/** Clips de las pistas mate que hacen falta para dibujar `clips`: sus capas se cargan ocultas. */
export function matteClips(project: TlalneProject, clips: TimelineClip[], timeSec: number): TimelineClip[] {
  const tracks = new Set(clips.flatMap((c) => clipMattes(c, project).map((m) => m.trackId)));
  return [...tracks].flatMap((id) => visibleClips(matteScene(project, id), timeSec));
}

/** Compone en un lienzo lo mismo que muestran las capas del monitor, o solo las que están bajo un clip. Devuelve cuántas dibujó. */
export function drawProgram(ctx: CanvasRenderingContext2D, project: TlalneProject, timeSec: number, belowClipId?: string, transparent = false): number {
  const { width: pw, height: ph } = project.settings;
  const k = ctx.canvas.width / pw;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (transparent) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  else {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  let drawn = 0;
  for (const { clip, overlay, transition } of visibleLayers(project, timeSec)) {
    if (transition) {
      if (transition.owner.id === belowClipId) break;
      const mixed = drawTransition(transition, project, timeSec, ctx.canvas.width, ctx.canvas.height);
      if (!mixed) continue;
      const { blendMode } = transition.owner.effects;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = COMPOSITE[blendMode] ?? (blendMode as GlobalCompositeOperation);
      ctx.drawImage(mixed, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      drawn += 1;
      continue;
    }
    if (overlay) {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawOverlay(ctx, overlay, pw, ph);
      drawn += 1;
      continue;
    }
    if (clip.id === belowClipId) break;
    if (drawClip(ctx, clip, timeSec, pw, ph)) drawn += 1;
  }
  return drawn;
}

/** Dibuja un clip en su sitio, con su opacidad y su modo de fusión. Devuelve si su imagen ya estaba lista. */
function drawClip(ctx: CanvasRenderingContext2D, clip: TimelineClip, timeSec: number, pw: number, ph: number): boolean {
  const k = ctx.canvas.width / pw;
  const layer = layers.get(clip.id);
  const [w, h] = layer?.size() ?? [0, 0];
  if (!layer || !w || !h) return false;
  const fit = Math.min(pw / w, ph / h);
  const { visual } = computeClipPresentation(growClip(clip), timeSec, pw, { width: (w * fit) / pw, height: (h * fit) / ph });
  ctx.save();
  ctx.setTransform(k, 0, 0, k, k * (pw / 2 + visual.x), k * (ph / 2 + visual.y));
  ctx.rotate((visual.rotation * Math.PI) / 180);
  ctx.scale(visual.scale, visual.scaleY);
  ctx.translate(-visual.anchorX, -visual.anchorY);
  const { top, right, bottom, left } = visual.inset;
  ctx.beginPath();
  ctx.rect(pw * (left / 100 - 0.5), ph * (top / 100 - 0.5), (pw * (100 - left - right)) / 100, (ph * (100 - top - bottom)) / 100);
  if (top || right || bottom || left) ctx.clip();
  ctx.globalAlpha = visual.opacity;
  ctx.globalCompositeOperation = COMPOSITE[visual.blendMode] ?? (visual.blendMode as GlobalCompositeOperation);
  const filters = [];
  // El filtro de un lienzo se mide en píxeles del lienzo, sin contar la transformación.
  if (visual.blur > 0.2) filters.push(`blur(${(visual.blur * k * visual.scale).toFixed(2)}px)`);
  if (visual.light < 1) filters.push(`brightness(${visual.light.toFixed(4)})`);
  if (filters.length) ctx.filter = filters.join(' ');
  ctx.drawImage(layer.element, (-w * fit) / 2, (-h * fit) / 2, w * fit, h * fit);
  ctx.restore();
  return true;
}

const sides: CanvasRenderingContext2D[] = [];
/** Lienzo de trabajo para las mates. El de una mate que a su vez lleva una transición usa los de `sides`, así que se dibuja antes. */
let matteCtx: CanvasRenderingContext2D | null = null;

function resized(ctx: CanvasRenderingContext2D | null, width: number, height: number): CanvasRenderingContext2D {
  ctx ??= document.createElement('canvas').getContext('2d')!;
  if (ctx.canvas.width !== width || ctx.canvas.height !== height) Object.assign(ctx.canvas, { width, height });
  return ctx;
}

/** Encuadre de una transición en curso. Es un lienzo compartido: hay que copiarlo antes de la siguiente llamada. */
export function drawTransition(t: ActiveTransition, project: TlalneProject, timeSec: number, width: number, height: number): HTMLCanvasElement | null {
  const { width: pw, height: ph } = project.settings;
  let ready = false;
  const side = (i: number, clip?: TimelineClip) => {
    if (!clip) return null;
    const ctx = (sides[i] = resized(sides[i], width, height));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ready = drawClip(ctx, { ...clip, effects: { ...clip.effects, blendMode: 'normal' } }, timeSec, pw, ph) || ready;
    return ctx.canvas;
  };
  const mattes = [t.from, t.to].map((clip) => (clip ? clipMattes(clip, project) : []));
  if (mattes.some((m) => m.length)) {
    // Cada mate se compone aparte y se aplica a su clip antes de mezclarlos.
    const cut = [t.from, t.to].map((clip, i) => {
      let image = clip ? copyOf(side(i, clip)!) : null;
      for (const { trackId, params } of mattes[i]) {
        matteCtx = resized(matteCtx, width, height);
        drawProgram(matteCtx, matteScene(project, trackId), timeSec, undefined, true);
        image = copyOf(getClipRenderer().transition('trackMatte', params, 0, image, matteCtx.canvas, [width, height], [pw, ph], 1));
      }
      return image;
    });
    if (!ready) return null;
    if (t.type === 'trackMatte') return cut[0];
    return getClipRenderer().transition(t.type, t.params, t.progress, cut[0], cut[1], [width, height], [pw, ph], t.durationSec);
  }
  const [a, b] = [side(0, t.from), side(1, t.to)];
  return ready ? getClipRenderer().transition(t.type, t.params, t.progress, a, b, [width, height], [pw, ph], t.durationSec) : null;
}

function copyOf(image: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  [copy.width, copy.height] = [image.width, image.height];
  copy.getContext('2d')!.drawImage(image, 0, 0);
  return copy;
}

/** Dibuja un gráfico. Con el lienzo en píxeles del proyecto. */
function drawOverlay(ctx: CanvasRenderingContext2D, ov: GraphicOverlay, pw: number, ph: number): void {
  ctx.fontKerning = 'none';
  if (ov.kind === 'shape') return drawShapeOverlay(ctx, ov, pw, ph);
  if (ov.kind === 'text') return drawTextOverlay(ctx, ov, pw, ph);
  const src = characterUrl(ov);
  const img = src ? loadedImage(src) : null;
  const l = computeOverlayLayout(ov, pw, ph, img ? img.naturalWidth / img.naturalHeight : null);
  const half = Math.floor(l.notchWidth / 2);
  ctx.save();
  ctx.translate(l.x, l.y);
  ctx.clip(new Path2D(`M0 0H${l.width - l.notchWidth}V${l.notchHeight}H${l.width - half}V${l.notchHeight * 2}H${l.width}V${l.height}H0Z`));
  ctx.fillStyle = ov.kind === 'title-card' ? 'rgba(15,9,18,0.94)' : 'rgba(27,18,32,0.925)';
  ctx.fillRect(0, 0, l.width, l.height);
  ctx.fillStyle = ov.accentColor;
  ctx.fillRect(0, 0, l.barWidth, l.height);
  ctx.fillRect(0, l.height - l.barHeight, l.width, l.barHeight);
  if (img && l.character) {
    ctx.imageSmoothingEnabled = false;
    const c = l.character;
    ctx.drawImage(img, c.x, c.y, (c.height * img.naturalWidth) / img.naturalHeight, c.height);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `${l.titleSize}px Determination`;
  ctx.fillText(ov.title.slice(0, 46), l.textX, l.titleY);
  ctx.fillStyle = '#E9D3B0';
  ctx.font = `400 ${l.subtitleSize}px Rubik`;
  if (ov.subtitle) ctx.fillText(ov.subtitle.slice(0, 68), l.textX, l.subtitleY);
  ctx.restore();
}

/** Espera las imágenes de los personajes, para guardar un fotograma completo. */
export async function loadGraphics(project: TlalneProject): Promise<void> {
  await Promise.all((project.overlays ?? []).map((ov) => {
    const src = characterUrl(ov);
    const img = src ? characterImage(src) : null;
    return img?.decode().catch(() => undefined);
  }));
}

export function drawSubtitles(ctx: CanvasRenderingContext2D, project: TlalneProject, timeSec: number): void {
  const { width: pw, height: ph } = project.settings;
  const k = ctx.canvas.width / pw;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fontKerning = 'none';
  const style = project.subtitleStyle;
  const look = SUBTITLE_LOOKS[style.preset];
  for (const cue of activeCues(project.subtitleCues, timeSec)) {
    const box = layoutCue(cueWords(cue, style), style, pw, ph, (t) => measureEm(look.font, t));
    if (!box) continue;
    ctx.fillStyle = look.background;
    ctx.fillRect(box.x + box.bar, box.y, box.width - box.bar, box.height);
    ctx.fillStyle = look.bar;
    ctx.fillRect(box.x, box.y, box.bar, box.height);
    ctx.font = `400 ${box.size}px "${look.font}"`;
    for (const t of subtitleTexts(cue, style, box, timeSec)) {
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.baseline);
    }
  }
}

const CHARACTER_FILES: Record<Exclude<GraphicOverlay['character'], 'none'>, string> = {
  mmerf: 'mmerf.png',
  dialektico: 'dialektico_1.png',
  aelacor: 'aelacor_1.png',
  kagnadi: 'kagnadi_1.png',
};

export function characterUrl(ov: GraphicOverlay): string | null {
  return ov.character === 'none' ? null : `./brand/characters/${CHARACTER_FILES[ov.character]}`;
}

const characterImages = new Map<string, HTMLImageElement>();

function characterImage(src: string): HTMLImageElement {
  let img = characterImages.get(src);
  if (!img) {
    img = new Image();
    img.src = src;
    characterImages.set(src, img);
  }
  return img;
}

function loadedImage(src: string): HTMLImageElement | null {
  const img = characterImage(src);
  return img.complete && img.naturalWidth ? img : null;
}
