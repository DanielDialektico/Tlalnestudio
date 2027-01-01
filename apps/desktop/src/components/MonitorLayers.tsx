import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { connectClip, resumeAudio, type ClipChannel } from '../engine/audioEngine';
import { getClipRenderer } from '../engine/clipRenderer';
import { parseCubeLut, type CubeLutData } from '../engine/cubeLut';
import { clipOps, hasAnimatedEffects, heldTimes, type EffectOp } from '../engine/effectOps';
import { evaluateClipStateAtTime } from '../engine/keyframes';
import { mediaSizeInFrame, type Size } from '../engine/monitorTransform';
import { computeClipPresentation, computeFadeMultiplier } from '../engine/presentation';
import { expandCuts } from '../engine/cutTransitions';
import { sequenceView } from '../engine/nestedSequences';
import { usePreparedAudio, useProcessedAudio } from '../engine/processedAudio';
import { drawProgram, drawSubtitles, drawTransition, loadGraphics, matteClips, registerLayer, visibleClips, visibleLayers } from '../engine/programFrame';
import { SHADER_EFFECTS, clipGrow, growClip } from '../engine/shaders';
import { SUBTITLE_LOOKS, cueWords, layoutCue, measureEm, subtitleTexts } from '../engine/subtitleLayout';
import { fetchLutContent, resolveWorkerUrl } from '../services/workerClient';
import { useEditorStore } from '../store/editorStore';
import type { GraphicOverlay, SubtitleCue, SubtitleStyle, TimelineClip, TlalneProject, Track } from '../types/project';

/** El monitor nunca se muestra más grande que esto, así que procesar más píxeles solo costaría fluidez. */
const MAX_PREVIEW_WIDTH = 1280;

/** Ancho máximo de trabajo del monitor. En pausa nunca baja del automático. */
function previewWidth(contentWidth: number): number {
  const { previewScale, isPlaying } = useEditorStore.getState();
  if (previewScale === 1 || (previewScale > 0 && isPlaying)) return contentWidth * previewScale;
  return MAX_PREVIEW_WIDTH;
}

/** Secuencia a la que pertenecen las capas: la abierta, o la anidada que las contiene. */
const SequenceContext = createContext<TlalneProject | null>(null);

function useSequence(): TlalneProject {
  const open = useEditorStore((s) => s.project);
  return useContext(SequenceContext) ?? open;
}

const lutCache = new Map<string, CubeLutData | null>();

/** Carga las LUT que usan las operaciones. El número devuelto cambia cuando llega una nueva. */
function useLuts(ops: EffectOp[]): number {
  const [version, setVersion] = useState(0);
  const ids = ops.flatMap((op) => (op.type === 'lut' ? [op.lutId] : [])).join('|');
  useEffect(() => {
    let cancelled = false;
    for (const id of ids.split('|').filter((x) => x && !lutCache.has(x))) {
      void fetchLutContent(id).then((text) => {
        if (text) lutCache.set(id, parseCubeLut(text));
        if (!cancelled) setVersion((v) => v + 1);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [ids]);
  return version;
}

interface SurfaceMedia {
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
  size: [number, number];
  mask?: HTMLVideoElement | HTMLImageElement | null;
}

/** Dibuja en `canvas` el clip con sus efectos, a la escala del proyecto. */
function drawSurface(
  canvas: HTMLCanvasElement,
  media: SurfaceMedia,
  clip: TimelineClip,
  ops: EffectOp[],
  frame: [number, number]
): void {
  if (media.mask && ops.some((op) => op.type === 'shader')) {
    // Con efectos de la tarjeta gráfica, el recorte IA va primero y los efectos actúan sobre el resultado.
    const cut = document.createElement('canvas');
    drawSurface(cut, media, { ...clip, effectStack: [] }, [], frame);
    return drawSurface(canvas, { element: cut, size: [cut.width, cut.height] }, clip, ops, frame);
  }
  const [mw, mh] = media.size;
  const fit = Math.min(frame[0] / mw, frame[1] / mh);
  const content: [number, number] = [mw * fit, mh * fit];
  const k = Math.min(1, previewWidth(content[0]) / content[0]);
  const grow = clipGrow(clip);
  const w = Math.max(2, Math.round(content[0] * k * grow));
  const h = Math.max(2, Math.round(content[1] * k * grow));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const renderer = getClipRenderer();
  const request = { source: media.element as TexImageSource, sourceSize: media.size, size: [w, h] as [number, number], projectSize: content, ops, luts: lutCache, grow };
  // El margen para sombras y giros se agrega justo antes del primer efecto que lo usa: los anteriores no deben verlo.
  const first = ops.findIndex((op) => op.type === 'shader' && SHADER_EFFECTS.get(op.shader)?.flags.has('pad'));
  if (first > 0) {
    const size: [number, number] = [Math.max(2, Math.round(content[0] * k)), Math.max(2, Math.round(content[1] * k))];
    const before = document.createElement('canvas');
    [before.width, before.height] = size;
    before.getContext('2d')!.drawImage(renderer.render({ ...request, size, grow: 1, ops: ops.slice(0, first) }), 0, 0);
    Object.assign(request, { source: before, sourceSize: size, ops: ops.slice(first) });
  }

  ctx.clearRect(0, 0, w, h);
  if (media.mask) {
    if (clip.matting.backgroundMode === 'blur') {
      ctx.filter = `blur(${Math.max(2, clip.matting.blurStrength) * k}px)`;
      ctx.drawImage(renderer.render(request), 0, 0);
      ctx.filter = 'none';
    } else if (clip.matting.backgroundMode === 'color') {
      ctx.fillStyle = clip.matting.backgroundColor || '#0F0912';
      ctx.fillRect(0, 0, w, h);
    }
  }
  ctx.drawImage(renderer.render({ ...request, mask: media.mask }), 0, 0);
}

function useOps(clip: TimelineClip, playheadSec: number): EffectOp[] {
  const local = hasAnimatedEffects(clip) ? Math.max(0, playheadSec - clip.startSec) : 0;
  return useMemo(() => clipOps(clip, local), [clip.effects, clip.color, clip.effectStack, local]);
}

/** Instante de la línea de tiempo cuya imagen se muestra: con posterización temporal, se queda en el último paso. */
export function heldPlayhead(clip: TimelineClip, playheadSec: number): { at: number; stepped: boolean } {
  const stepped = clip.effectStack?.some((e) => e.enabled && e.type === 'posterizeTime') ?? false;
  return { stepped, at: stepped ? clip.startSec + heldTimes(clip, Math.max(0, playheadSec - clip.startSec)).source : playheadSec };
}

function useFrameSize(): [number, number] {
  const width = useEditorStore((s) => s.project.settings.width);
  const height = useEditorStore((s) => s.project.settings.height);
  return useMemo(() => [width, height], [width, height]);
}

/** Fracción del encuadre que ocupa la imagen ya cargada: vale más que los datos guardados del medio. */
function measured(natural: Size | null, frame: [number, number]): Size | null {
  if (!natural?.width || !natural.height) return null;
  const size = mediaSizeInFrame(natural, { width: frame[0], height: frame[1] });
  return { width: size.width / frame[0], height: size.height / frame[1] };
}

function layerClass(ops: EffectOp[]): string {
  return `tl-monitor-layer ${ops.some((op) => op.type === 'pixelArt') ? 'dk-pixel-icon' : ''}`;
}

export function computeSourceTime(clip: TimelineClip, playheadSec: number): number {
  if (clip.freezeFrameSec !== null && clip.freezeFrameSec !== undefined) return clip.freezeFrameSec;
  const { holdStartSec = 0, holdEndSec = 0 } = clip;
  const shown = clip.durationSec - holdStartSec - holdEndSec;
  const local = Math.max(0, playheadSec - clip.startSec - holdStartSec);
  // Con el final congelado se queda en el último fotograma, no en el que seguiría.
  const localElapsed = (holdEndSec ? Math.min(local, Math.max(0, shown - 0.02)) : local) * clip.speed;
  if (clip.reversed) return Math.max(clip.sourceInSec, clip.sourceOutSec - localElapsed);
  return clip.sourceInSec + localElapsed;
}

function ImageLayer({ clip, src, content, alphaSrc, playheadSec }: {
  clip: TimelineClip;
  src: string;
  content: Size;
  alphaSrc?: string | null;
  playheadSec: number;
}) {
  const frame = useFrameSize();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState('');
  const [natural, setNatural] = useState<Size | null>(null);
  const ops = useOps(clip, playheadSec);
  const lutVersion = useLuts(ops);
  const alphaRef = useRef<HTMLImageElement | null>(null);
  const [alphaLoaded, setAlphaLoaded] = useState('');
  const processed = ops.length > 0 || Boolean(alphaSrc);
  const { style } = computeClipPresentation(growClip(clip), playheadSec, frame[0], measured(natural, frame) ?? content);

  useEffect(() => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !img.naturalWidth) return;
    const size: [number, number] = [img.naturalWidth, img.naturalHeight];
    const alpha = alphaSrc ? alphaRef.current : null;
    if (processed && canvas && (!alpha || alpha.naturalWidth)) drawSurface(canvas, { element: img, size, mask: alpha }, clip, ops, frame);
    return registerLayer(clip.id, { element: processed && canvas ? canvas : img, size: () => size });
  }, [processed, ops, lutVersion, loaded, frame, clip.id, clip.matting, alphaSrc, alphaLoaded]);

  return (
    <>
      <img
        ref={imgRef}
        src={src}
        crossOrigin="anonymous"
        alt={clip.name}
        className="tl-monitor-layer"
        style={processed ? { display: 'none' } : style}
        onLoad={(e) => {
          setLoaded(src);
          setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
        }}
      />
      {alphaSrc && <img ref={alphaRef} src={alphaSrc} crossOrigin="anonymous" alt="" style={{ display: 'none' }} onLoad={() => setAlphaLoaded(alphaSrc)} />}
      {processed && <canvas ref={canvasRef} className={layerClass(ops)} style={style} />}
    </>
  );
}

/** Capa de ajuste: toma lo que ya se ve debajo, le aplica sus efectos y lo pone encima. */
function AdjustmentLayer({ clip, playheadSec, isPlaying }: { clip: TimelineClip; playheadSec: number; isPlaying: boolean }) {
  const frame = useFrameSize();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ops = useOps(clip, playheadSec);
  const lutVersion = useLuts(ops);
  const { style } = computeClipPresentation(growClip(clip), playheadSec, frame[0], { width: 1, height: 1 });
  const time = useRef({ now: playheadSec, held: heldPlayhead(clip, playheadSec) });
  time.current = { now: playheadSec, held: heldPlayhead(clip, playheadSec) };
  /** Lo que se ve debajo, y el paso de la posterización temporal en que se tomó. */
  const belowRef = useRef<{ ctx: CanvasRenderingContext2D; at: number } | null>(null);
  const project = useRef<TlalneProject>(null!);
  project.current = useSequence();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const k = Math.min(1, previewWidth(frame[0]) / frame[0]);
    const size: [number, number] = [Math.round(frame[0] * k), Math.round(frame[1] * k)];
    belowRef.current ??= { ctx: document.createElement('canvas').getContext('2d')!, at: NaN };
    const kept = belowRef.current;
    const below = kept.ctx.canvas;
    if (below.width !== size[0] || below.height !== size[1]) {
      [below.width, below.height] = size;
      kept.at = NaN;
    }
    let id = 0;
    let last = -Infinity;
    // Las capas de abajo se dibujan por su cuenta: en pausa basta con mirar unas veces por segundo.
    const tick = (now: number) => {
      id = requestAnimationFrame(tick);
      if (!isPlaying && now - last < 100) return;
      last = now;
      const { now: at, held } = time.current;
      if (!held.stepped || !isPlaying || kept.at !== held.at) drawProgram(kept.ctx, project.current, at, clip.id);
      kept.at = held.at;
      drawSurface(canvas, { element: below, size }, clip, ops, frame);
    };
    id = requestAnimationFrame(tick);
    const unregister = registerLayer(clip.id, { element: canvas, size: () => frame });
    return () => {
      cancelAnimationFrame(id);
      unregister();
    };
  }, [clip.id, ops, lutVersion, frame, isPlaying]);

  return <canvas ref={canvasRef} className={layerClass(ops)} style={style} data-adjustment />;
}

/** Secuencia anidada: sus capas se cargan ocultas, se componen en un lienzo y ese lienzo se trata como un video. */
function NestedLayer({ clip, sequenceId, playheadSec, isPlaying, playbackRate }: { clip: TimelineClip; sequenceId: string; playheadSec: number; isPlaying: boolean; playbackRate: number }) {
  const frame = useFrameSize();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const outer = useSequence();
  const inner = sequenceView(outer, sequenceId, clip.id);
  const ops = useOps(clip, playheadSec);
  const lutVersion = useLuts(ops);
  const { style } = computeClipPresentation(growClip(clip), playheadSec, frame[0], { width: 1, height: 1 });
  const { at: shownAt, stepped } = heldPlayhead(clip, playheadSec);
  const time = computeSourceTime(clip, shownAt);
  const latest = useRef({ inner, time });
  latest.current = { inner, time };
  const local = playheadSec - clip.startSec;
  const held = local < (clip.holdStartSec ?? 0) || (Boolean(clip.holdEndSec) && local > clip.durationSec - clip.holdEndSec! - 0.02);
  const running = isPlaying && !held && !stepped && !clip.reversed && clip.freezeFrameSec == null;

  useEffect(() => {
    if (inner) void loadGraphics(inner);
  }, [inner?.overlays]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const composed = document.createElement('canvas');
    const k = Math.min(1, previewWidth(frame[0]) / frame[0]);
    composed.width = Math.round(frame[0] * k);
    composed.height = Math.round(frame[1] * k);
    const ctx = composed.getContext('2d')!;
    let id = 0;
    let last = -Infinity;
    const tick = (now: number) => {
      id = requestAnimationFrame(tick);
      if (!isPlaying && now - last < 100) return;
      last = now;
      const { inner: project, time: at } = latest.current;
      if (!project) return;
      drawProgram(ctx, project, at, undefined, true);
      drawSubtitles(ctx, project, at);
      drawSurface(canvas, { element: composed, size: [composed.width, composed.height] }, clip, ops, frame);
    };
    id = requestAnimationFrame(tick);
    const unregister = registerLayer(clip.id, { element: canvas, size: () => frame });
    return () => {
      cancelAnimationFrame(id);
      unregister();
    };
  }, [clip.id, clip.matting, ops, lutVersion, frame, isPlaying]);

  return (
    <>
      {inner && (
        <SequenceContext.Provider value={inner}>
          <div style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', visibility: 'hidden' }}>
            {uniqueClips([...visibleClips(inner, time), ...matteClips(inner, visibleClips(inner, time), time)]).map((c) => (
              <ClipLayer key={c.id} clip={c} playheadSec={time} isPlaying={running} playbackRate={playbackRate * clip.speed} />
            ))}
          </div>
        </SequenceContext.Provider>
      )}
      <canvas ref={canvasRef} className={layerClass(ops)} style={style} data-nested={sequenceId} />
    </>
  );
}

const uniqueClips = (clips: TimelineClip[]): TimelineClip[] => [...new Map(clips.map((c) => [c.id, c])).values()];

/** Transición en curso: compone aparte el clip que sale y el que entra, cuyas capas están ocultas, y los mezcla. */
function TransitionLayer({ project, playheadSec, ownerId, blendMode }: { project: TlalneProject; playheadSec: number; ownerId: string; blendMode: string }) {
  const frame = useFrameSize();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latest = useRef({ project, playheadSec });
  latest.current = { project, playheadSec };
  const isPlaying = useEditorStore((s) => s.isPlaying);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const k = Math.min(1, previewWidth(frame[0]) / frame[0]);
    ctx.canvas.width = Math.round(frame[0] * k);
    ctx.canvas.height = Math.round(frame[1] * k);
    let id = 0;
    let cost = 0;
    let last = -Infinity;
    const tick = (now: number) => {
      id = requestAnimationFrame(tick);
      if (!isPlaying && now - last < 60 + cost * 4) return;
      last = now;
      const began = performance.now();
      const { project: open, playheadSec: at } = latest.current;
      const transition = visibleLayers(open, at).find((l) => l.transition?.owner.id === ownerId)?.transition;
      const mixed = transition && drawTransition(transition, open, at, ctx.canvas.width, ctx.canvas.height);
      if (!mixed) return;
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.drawImage(mixed, 0, 0);
      // En pausa, un equipo lento no debe quedarse sin aire para atender los controles.
      cost = Math.min(500, performance.now() - began);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [frame, isPlaying, ownerId]);

  return <canvas ref={canvasRef} className="tl-monitor-layer" style={{ mixBlendMode: blendMode as 'normal' }} data-transition={ownerId} />;
}

/**
 * Capas de los clips de un instante, en orden. Las de una transición se ocultan en vez de quitarse: así el video
 * no vuelve a cargarse al empezar ni al terminar.
 */
export function programLayers(project: TlalneProject, playheadSec: number, isPlaying: boolean, playbackRate: number, renderOverlay: (overlay: GraphicOverlay) => ReactNode): ReactNode[] {
  const clipLayer = (clip: TimelineClip, hidden = false) => (
    <div key={clip.id} style={{ display: 'contents', visibility: hidden ? 'hidden' : undefined }}>
      <ClipLayer clip={clip} playheadSec={playheadSec} isPlaying={isPlaying} playbackRate={playbackRate} />
    </div>
  );
  const layers = visibleLayers(project, playheadSec);
  const sides = layers.flatMap(({ transition: t }) => (t ? uniqueClips([t.from, t.to].filter((c): c is TimelineClip => Boolean(c))) : []));
  const shown = new Set([...sides, ...layers.flatMap((l) => l.clip ?? [])].map((c) => c.id));
  const mattes = uniqueClips(matteClips(project, sides, playheadSec)).filter((c) => !shown.has(c.id));
  return [...mattes.map((c) => clipLayer(c, true)), ...layers.flatMap<ReactNode>(({ clip, overlay, transition }) => {
    if (overlay) return [renderOverlay(overlay)];
    if (clip) return [clipLayer(clip)];
    return [
      ...uniqueClips([transition.from, transition.to].filter((c): c is TimelineClip => Boolean(c))).map((c) => clipLayer(c, true)),
      <TransitionLayer key={`transition-${transition.owner.id}`} project={project} playheadSec={playheadSec} ownerId={transition.owner.id} blendMode={transition.owner.effects.blendMode} />,
    ];
  })];
}

/** La capa que le toca a cada clip de imagen. */
export function ClipLayer({ clip, playheadSec, isPlaying, playbackRate }: { clip: TimelineClip; playheadSec: number; isPlaying: boolean; playbackRate: number }) {
  const project = useSequence();
  const [width, height] = useFrameSize();
  if (clip.adjustment) return <AdjustmentLayer clip={clip} playheadSec={playheadSec} isPlaying={isPlaying} />;
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (asset?.sequenceId) return <NestedLayer clip={clip} sequenceId={asset.sequenceId} playheadSec={playheadSec} isPlaying={isPlaying} playbackRate={playbackRate} />;
  const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
  if (!src) return null;
  const media = mediaSizeInFrame(asset, { width, height });
  const content = { width: media.width / width, height: media.height / height };
  const alphaSrc = clip.matting?.enabled ? resolveWorkerUrl(clip.matting.alphaUrl) : null;
  if (clip.kind === 'image') return <ImageLayer clip={clip} src={src} content={content} alphaSrc={alphaSrc} playheadSec={playheadSec} />;
  return <VideoLayer clip={clip} src={src} content={content} alphaSrc={alphaSrc} playheadSec={playheadSec} isPlaying={isPlaying} playbackRate={playbackRate} />;
}

/** Ganancia y pista de salida que una secuencia anidada impone a su audio. */
interface AudioBus {
  gain: number;
  pans: number[];
  trackId: string;
}

/** Todo el audio que suena en un instante, también el de las secuencias anidadas. */
export function SequenceAudio({ project, playheadSec, isPlaying, playbackRate, bus, silent = false }: {
  project: TlalneProject;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  bus?: AudioBus;
  silent?: boolean;
}) {
  const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);
  const clips = expandCuts(project);
  usePreparedAudio(clips, project.assets);
  return (
    <>
      {clips.map((clip) => {
        const track = project.tracks.find((t) => t.id === clip.trackId);
        if (clip.disabled || track?.kind !== 'audio' || playheadSec < clip.startSec || playheadSec >= clip.startSec + clip.durationSec) return null;
        const asset = project.assets.find((a) => a.id === clip.assetId);
        const muted = silent || track.muted || (anySolo && !track.solo);
        if (asset?.sequenceId) {
          const inner = sequenceView(project, asset.sequenceId, clip.id);
          if (!inner) return null;
          const local = playheadSec - clip.startSec;
          const { volumeDb } = evaluateClipStateAtTime(clip, local);
          const gain = Math.pow(10, (volumeDb + (track.volumeDb ?? 0)) / 20) * computeFadeMultiplier(clip.audio, local, clip.durationSec);
          return (
            <SequenceAudio
              key={clip.id}
              project={inner}
              playheadSec={computeSourceTime(clip, playheadSec)}
              isPlaying={isPlaying && !clip.reversed}
              playbackRate={playbackRate * clip.speed}
              silent={muted || clip.audio.muted}
              bus={{ gain: gain * (bus?.gain ?? 1), pans: [...(bus?.pans ?? []), clip.audio.pan ?? 0, track.pan ?? 0], trackId: bus?.trackId ?? track.id }}
            />
          );
        }
        const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
        if (!src) return null;
        return <AudioLayer key={clip.id} clip={clip} track={track} src={src} playheadSec={playheadSec} isPlaying={isPlaying} playbackRate={playbackRate} muted={muted} bus={bus} />;
      })}
    </>
  );
}

function VideoLayer({ clip, src, content, alphaSrc, playheadSec, isPlaying, playbackRate }: {
  clip: TimelineClip;
  src: string;
  /** Fracción del encuadre que ocupa la imagen. */
  content: Size;
  /** Máscara de recorte IA, si el clip la usa. */
  alphaSrc?: string | null;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
}) {
  const frame = useFrameSize();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const alphaRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const ops = useOps(clip, playheadSec);
  const lutVersion = useLuts(ops);
  const processed = ops.length > 0 || Boolean(alphaSrc);
  const { at: shownAt, stepped } = heldPlayhead(clip, playheadSec);
  const sourceTime = computeSourceTime(clip, shownAt);
  const local = playheadSec - clip.startSec;
  const held = stepped || local < (clip.holdStartSec ?? 0) || (Boolean(clip.holdEndSec) && local > clip.durationSec - clip.holdEndSec! - 0.02);

  useEffect(() => {
    for (const el of [videoRef.current, alphaRef.current]) {
      if (!el) continue;
      if (clip.freezeFrameSec !== null || clip.reversed || Math.abs(el.currentTime - sourceTime) > (isPlaying && !stepped ? 0.14 : 0.001)) {
        try {
          el.currentTime = Math.max(0, sourceTime);
        } catch {
          // Ignore seek before metadata ready
        }
      }
      el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
      if (isPlaying && !held && playbackRate > 0 && !clip.reversed && clip.freezeFrameSec === null) {
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
    }
  }, [sourceTime, isPlaying, held, playbackRate, clip.speed, clip.reversed, clip.freezeFrameSec, alphaSrc]);

  // Se redibuja con cada cuadro que el navegador presenta, también al terminar una búsqueda en pausa.
  useEffect(() => {
    const video = videoRef.current;
    const alpha = alphaRef.current;
    const canvas = canvasRef.current;
    if (!video) return;
    const draw = () => {
      if (!canvas || video.readyState < 2 || !video.videoWidth) return;
      if (alphaSrc && (!alpha || alpha.readyState < 2)) return;
      drawSurface(canvas, { element: video, size: [video.videoWidth, video.videoHeight], mask: alphaSrc ? alpha : null }, clip, ops, frame);
    };
    const watched = [video, alpha].filter((v): v is HTMLVideoElement => v !== null);
    const requests = new Map<HTMLVideoElement, number>();
    const follow = (el: HTMLVideoElement) => {
      requests.set(
        el,
        el.requestVideoFrameCallback(() => {
          draw();
          follow(el);
        })
      );
    };
    if (processed) {
      draw();
      watched.forEach((el) => {
        el.addEventListener('loadeddata', draw);
        el.addEventListener('seeked', draw);
        follow(el);
      });
    }
    const unregister = registerLayer(clip.id, {
      element: processed && canvas ? canvas : video,
      size: () => [video.videoWidth, video.videoHeight],
    });
    return () => {
      unregister();
      watched.forEach((el) => {
        el.removeEventListener('loadeddata', draw);
        el.removeEventListener('seeked', draw);
        const id = requests.get(el);
        if (id !== undefined) el.cancelVideoFrameCallback(id);
      });
    };
  }, [processed, ops, lutVersion, clip.id, clip.matting, frame, src, alphaSrc]);

  const { style } = computeClipPresentation(growClip(clip), playheadSec, frame[0], measured(natural, frame) ?? content);

  return (
    <>
      <video
        ref={videoRef}
        src={src}
        crossOrigin="anonymous"
        onLoadedMetadata={(e) => setNatural({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
        muted
        playsInline
        className="tl-monitor-layer"
        style={processed ? { display: 'none' } : style}
      />
      {alphaSrc && <video ref={alphaRef} src={alphaSrc} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />}
      {processed && <canvas ref={canvasRef} className={layerClass(ops)} style={style} />}
    </>
  );
}

function AudioLayer({ clip, track, src: original, playheadSec, isPlaying, playbackRate, muted, bus }: {
  clip: TimelineClip;
  track: Track;
  src: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  muted: boolean;
  bus?: AudioBus;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const channel = useRef<ClipChannel | null>(null);
  const outputTrack = bus?.trackId ?? clip.trackId;
  const localElapsed = Math.max(0, playheadSec - clip.startSec);
  const { volumeDb } = evaluateClipStateAtTime(clip, localElapsed);
  const { src, offset } = useProcessedAudio(clip, original);
  const sourceTime = (clip.reversed
    ? Math.max(clip.sourceInSec, clip.sourceOutSec - localElapsed * clip.speed)
    : clip.sourceInSec + localElapsed * clip.speed) - offset;
  const silent = muted || clip.audio.muted;
  const gain = silent ? 0 : Math.pow(10, volumeDb / 20) * computeFadeMultiplier(clip.audio, localElapsed, clip.durationSec);

  useEffect(() => {
    if (!ref.current) return;
    channel.current = connectClip(ref.current, outputTrack);
    return () => {
      channel.current?.disconnect();
      channel.current = null;
    };
  }, [outputTrack]);

  useEffect(() => {
    channel.current?.update(clip.audio, gain * (bus?.gain ?? 1) * Math.pow(10, (track.volumeDb ?? 0) / 20), [clip.audio.pan ?? 0, track.pan ?? 0, ...(bus?.pans ?? [])]);
  }, [clip.audio, gain, outputTrack, track.volumeDb, track.pan, bus?.gain, bus?.pans.join()]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (clip.reversed || Math.abs(el.currentTime - sourceTime) > 0.18) {
      try {
        el.currentTime = Math.max(0, sourceTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
    el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
    if (isPlaying && playbackRate > 0 && !silent && !clip.reversed) {
      resumeAudio();
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, [src, sourceTime, isPlaying, playbackRate, silent, clip.speed, clip.reversed]);

  return <audio ref={ref} src={src} crossOrigin="anonymous" preload="auto" />;
}

export function SubtitleLayer({ cues, style, playheadSec }: { cues: SubtitleCue[]; style: SubtitleStyle; playheadSec: number }) {
  const [frameW, frameH] = useFrameSize();
  const look = SUBTITLE_LOOKS[style.preset];
  const [fontReady, setFontReady] = useState('');

  useEffect(() => {
    let cancelled = false;
    void document.fonts.load(`400 40px "${look.font}"`).then(() => {
      if (!cancelled) setFontReady(look.font);
    });
    return () => {
      cancelled = true;
    };
  }, [look.font]);

  if (fontReady !== look.font) return null;
  return (
    <svg className="tl-subtitle-canvas" width={frameW} height={frameH} viewBox={`0 0 ${frameW} ${frameH}`}>
      {cues.map((cue) => {
        const box = layoutCue(cueWords(cue, style), style, frameW, frameH, (t) => measureEm(look.font, t));
        if (!box) return null;
        return (
          <g key={cue.id} fontFamily={`"${look.font}"`} fontSize={box.size}>
            <rect x={box.x + box.bar} y={box.y} width={box.width - box.bar} height={box.height} fill={look.background} />
            <rect x={box.x} y={box.y} width={box.bar} height={box.height} fill={look.bar} />
            {subtitleTexts(cue, style, box, playheadSec).map((t, i) => (
              <text key={i} x={t.x} y={t.baseline} fill={t.color}>
                {t.text}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
