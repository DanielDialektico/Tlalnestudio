import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { setMasterGain } from '../engine/audioEngine';
import { evaluateClipStateAtTime, isUniformScale } from '../engine/keyframes';
import {
  angleBetween,
  mediaSizeInFrame,
  movePose,
  poseContains,
  scaleByHandle,
  type Point,
  type Size, moveAnchor, poseCenter } from '../engine/monitorTransform';
import { sequenceRange } from '../engine/sequence';
import { ShapeOverlay } from './ShapeOverlay';
import { TextOverlay } from './TextOverlay';
import { computeOverlayLayout } from '../engine/overlayLayout';
import { characterUrl, drawProgram, drawSubtitles, loadGraphics, visibleClips, visibleLayers } from '../engine/programFrame';
import { activeCues } from '../engine/subtitleLayout';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { DEFAULT_SHAPE, formatTimecode, type GraphicOverlay, type ShapeStyle, type SafeGuideMode, type TimelineClip } from '../types/project';
import { programLayers, SequenceAudio, SubtitleLayer, computeSourceTime, heldPlayhead } from './MonitorLayers';
import { runCommand, useCommands } from '../services/commandBus';
import { ObjectMaskTool } from './ObjectMaskTool';
import { MaskBox } from './MaskBox';
import { effectValues, removeEffect, removeMask, setEffectParams } from '../engine/effects/stack';
import type { MaskParams } from '../engine/maskShape';
import { MonitorTransformBox, type HandleMode } from './MonitorTransformBox';

function OverlayCard({ overlay, frameW, frameH, selected, onPointerDown }: {
  overlay: GraphicOverlay;
  frameW: number;
  frameH: number;
  selected: boolean;
  onPointerDown: (e: ReactPointerEvent<SVGSVGElement>) => void;
}) {
  const [aspect, setAspect] = useState<number | null>(null);
  const src = characterUrl(overlay);

  useEffect(() => {
    setAspect(null);
    if (!src) return;
    const img = new Image();
    img.onload = () => setAspect(img.naturalWidth / img.naturalHeight);
    img.src = src;
    return () => {
      img.onload = null;
    };
  }, [src]);

  const l = computeOverlayLayout(overlay, frameW, frameH, src ? aspect : null);
  const { width: w, height: h, notchWidth: nw, notchHeight: nh } = l;
  const half = Math.floor(nw / 2);
  const outline = `M0 0H${w - nw}V${nh}H${w - half}V${nh * 2}H${w}V${h}H0Z`;
  return (
    <svg
      className={`tl-overlay-card ${selected ? 'selected' : ''}`}
      style={{ left: l.x, top: l.y }}
      width={w}
      height={h}
      onPointerDown={onPointerDown}
    >
      <title>Arrastra para mover esta plantilla en el encuadre</title>
      <path d={outline} fill={overlay.kind === 'title-card' ? 'rgba(15,9,18,0.94)' : 'rgba(27,18,32,0.925)'} />
      <rect x={0} y={0} width={l.barWidth} height={h} fill={overlay.accentColor} />
      <rect x={0} y={h - l.barHeight} width={w} height={l.barHeight} fill={overlay.accentColor} />
      {src && l.character && (
        <image href={src} x={l.character.x} y={l.character.y} height={l.character.height} style={{ imageRendering: 'pixelated' }} />
      )}
      <text x={l.textX} y={l.titleY} fontSize={l.titleSize} className="tl-overlay-title">
        {overlay.title.slice(0, 46)}
      </text>
      {overlay.subtitle && (
        <text x={l.textX} y={l.subtitleY} fontSize={l.subtitleSize} className="tl-overlay-sub">
          {overlay.subtitle.slice(0, 68)}
        </text>
      )}
    </svg>
  );
}

const STAGE_PADDING = 12;
const SNAP_SCREEN_PX = 8;

export function ProgramMonitor() {
  const project = useEditorStore((s) => s.project);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const safeGuide = useEditorStore((s) => s.safeGuide);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const setSafeGuide = useEditorStore((s) => s.setSafeGuide);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);

  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClipId = useEditorStore((s) => s.setSelectedClipId);
  const setTransformAtPlayhead = useEditorStore((s) => s.setTransformAtPlayhead);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const loopPlayback = useEditorStore((s) => s.loopPlayback);
  const toggleLoop = useEditorStore((s) => s.toggleLoop);
  const addMarker = useEditorStore((s) => s.addMarker);
  const setSequenceRange = useEditorStore((s) => s.setSequenceRange);
  const tool = useEditorStore((s) => s.tool);
  const setTool = useEditorStore((s) => s.setTool);
  const addOverlayFromTemplate = useEditorStore((s) => s.addOverlayFromTemplate);

  // Clip con tiradores a la vista: se activa al hacer clic o doble clic en el monitor.
  const [directClipId, setDirectClipId] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [monitorZoom, setMonitorZoom] = useState('fit');
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const previewScale = useEditorStore((s) => s.previewScale);
  const setPreviewScale = useEditorStore((s) => s.setPreviewScale);
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);

  const exportProgramSnapshot = async () => {
    const out = document.createElement('canvas');
    out.width = project.settings.width;
    out.height = project.settings.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    await loadGraphics(project);
    drawProgram(ctx, project, playheadSec);
    drawSubtitles(ctx, project, playheadSec);
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `${project.name.replace(/[^a-z0-9-_]+/gi, '_')}_${Math.round(playheadSec * 10)}.png`;
    a.click();
    setStatusMessage('Fotograma PNG exportado desde Monitor de Programa.');
  };

  const duration = useMemo(
    () => getProjectDuration(project.clips, project.subtitleCues, project.overlays),
    [project.clips, project.subtitleCues, project.overlays]
  );

  // El lienzo mide lo mismo que el proyecto y se reduce al tamaño del monitor.
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const frame: Size = { width: project.settings.width, height: project.settings.height };
  const canvasScale =
    Math.max(1, Math.min((stage.width - STAGE_PADDING * 2) / frame.width, (stage.height - STAGE_PADDING * 2) / frame.height) * 1e4) / 1e4;

  useEffect(() => {
    if (!isPlaying) return;
    let last = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const st = useEditorStore.getState();
      const maxDur = Math.max(getProjectDuration(st.project.clips, st.project.subtitleCues, st.project.overlays), 1);
      let next = st.playheadSec + dt * st.playbackRate;
      if (st.loopPlayback) {
        // En bucle se repite el rango marcado, o toda la secuencia si no hay rango.
        const { inSec, outSec } = sequenceRange(st.project, maxDur) ?? { inSec: 0, outSec: maxDur };
        if (st.playbackRate > 0 && next >= outSec) next = inSec;
        else if (st.playbackRate < 0 && next <= inSec) next = outSec - 0.001;
      }
      if (next >= maxDur && st.playbackRate > 0) {
        st.setPlayheadSec(maxDur);
        st.setIsPlaying(false);
        return;
      }
      if (next <= 0 && st.playbackRate < 0) {
        st.setPlayheadSec(0);
        st.setIsPlaying(false);
        return;
      }
      st.setPlayheadSec(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const trackMap = useMemo(() => new Map(project.tracks.map((t) => [t.id, t])), [project.tracks]);
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);

  const activeVideoClips = visibleClips(project, playheadSec);

  const layers = visibleLayers(project, playheadSec);
  const activeSubtitles = activeCues(project.subtitleCues, playheadSec);
  const masterDb = project.audioMaster?.volumeDb ?? 0;
  useEffect(() => setMasterGain(masterDb), [masterDb, isPlaying]);

  const zoomScale = monitorZoom === 'fit' ? 1 : Number(monitorZoom) / 100 / canvasScale;
  const frameStyle: CSSProperties = {
    width: frame.width * canvasScale,
    height: frame.height * canvasScale,
    flex: 'none',
    transform: zoomScale !== 1 || pan.x || pan.y ? `translate(${pan.x}px, ${pan.y}px) scale(${zoomScale})` : undefined,
    transformOrigin: 'center center',
  };

  const stepFrame = (dir: number) => {
    const step = 1 / (project.settings.fps || 30);
    setPlayheadSec(Math.max(0, playheadSec + dir * step));
  };

  const startOverlayDrag = (e: ReactPointerEvent<SVGElement>, ov: GraphicOverlay) => {
    // Con una herramienta de dibujo o texto, el clic crea algo nuevo encima.
    if (tool !== 'select') return;
    e.stopPropagation();
    if (trackMap.get(ov.trackId ?? '')?.locked) {
      setSelectedOverlayId(ov.id);
      return;
    }
    setSelectedOverlayId(ov.id);
    const sx = e.clientX;
    const sy = e.clientY;
    const origX = ov.x;
    const origY = ov.y;

    const pxPerScreenPx = 1 / (canvasScale * zoomScale);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) * pxPerScreenPx;
      const dy = (ev.clientY - sy) * pxPerScreenPx;
      updateOverlay(ov.id, { x: Math.round(origX + dx), y: Math.round(origY + dy) });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const monitorRef = useRef<HTMLElement | null>(null);
  useCommands({
    'program.fullscreen': () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void monitorRef.current?.requestFullscreen().catch(() => undefined);
    },
  });

  // --- Manipulación directa: mover, escalar y girar el clip sobre la imagen
  const pxScale = canvasScale * zoomScale;
  const toStage = (p: Point): Point => ({
    x: stage.width / 2 + pan.x + (p.x - frame.width / 2) * pxScale,
    y: stage.height / 2 + pan.y + (p.y - frame.height / 2) * pxScale,
  });
  const fromClient = (e: { clientX: number; clientY: number }): Point => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - stage.width / 2 - pan.x) / pxScale + frame.width / 2,
      y: (e.clientY - rect.top - stage.height / 2 - pan.y) / pxScale + frame.height / 2,
    };
  };
  const poseOf = (clip: TimelineClip) => evaluateClipStateAtTime(clip, Math.max(0, playheadSec - clip.startSec));
  const mediaOf = (clip: TimelineClip) => mediaSizeInFrame(assetMap.get(clip.assetId), frame);
  const directClip =
    !isPlaying && tool !== 'hand' && tool !== 'object-mask' && directClipId === selectedClipId
      ? activeVideoClips.find((c) => c.id === directClipId) ?? null
      : null;

  // No aplicar el recorte por accidente a otra pista si el clip elegido está fuera del cabezal.
  const targetId = project.clips.find((c) => c.id === selectedClipId && c.kind === 'audio')?.linkedClipId ?? selectedClipId;
  const candidates = activeVideoClips.filter((c) => !c.adjustment && !assetMap.get(c.assetId)?.sequenceId);
  const objectClip = tool === 'object-mask' && !isPlaying
    ? (targetId ? candidates.find((c) => c.id === targetId) : candidates.at(-1)) : null;

  const activeMask = useEditorStore((s) => s.activeMask);
  const setActiveMask = useEditorStore((s) => s.setActiveMask);
  const editEffects = useEditorStore((s) => s.editEffects);
  const maskClip = !isPlaying && activeMask?.clipId === selectedClipId ? activeVideoClips.find((c) => c.id === activeMask?.clipId) ?? null : null;
  const maskEntry = maskClip?.effectStack?.find((e) => e.id === activeMask?.effectId && e.params.maskShape) ?? null;

  const dragClip = (
    e: { clientX: number; clientY: number },
    clip: TimelineClip,
    change: (from: Point, to: Point, ev: PointerEvent) => Parameters<typeof setTransformAtPlayhead>[1],
    onClick?: () => void
  ) => {
    const before = useEditorStore.getState();
    const from = fromClient(e);
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      setTransformAtPlayhead(clip.id, change(from, fromClient(ev), ev));
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', onKey, true);
      setGuides({ x: null, y: null });
    };
    const onUp = () => {
      stop();
      if (!moved) onClick?.();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
      if (moved) useEditorStore.setState({ project: before.project, past: before.past, future: before.future, gesture: 'idle' });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', onKey, true);
  };

  const onHandleDown = (e: ReactPointerEvent<SVGElement>, mode: HandleMode) => {
    if (e.button !== 0 || !directClip) return;
    e.stopPropagation();
    const pose = poseOf(directClip);
    if (mode === 'anchor') {
      dragClip(e, directClip, (from, to) => {
        const c = poseCenter(pose, frame);
        return moveAnchor(pose, frame, { x: c.x + to.x - from.x, y: c.y + to.y - from.y });
      });
      return;
    }
    if (mode !== 'rotate') {
      // `poseOf` siempre trae alto propio: la escala es uniforme si el clip no lo tiene.
      const uniform = isUniformScale(directClip);
      const axis = mode === 'scale-x' ? 'x' : mode === 'scale-y' ? 'y' : null;
      dragClip(e, directClip, (from, to) => scaleByHandle(uniform ? { ...pose, scaleY: null } : pose, frame, from, to, axis));
      return;
    }
    // Se suma el giro de cada movimiento para poder dar más de media vuelta.
    let last: Point | null = null;
    let turned = 0;
    dragClip(e, directClip, (from, to, ev) => {
      turned += angleBetween(pose, frame, last ?? from, to);
      last = to;
      const angle = pose.rotation + turned;
      return { rotation: ev.shiftKey ? Math.round(angle / 45) * 45 : Math.round(angle * 10) / 10 };
    });
  };

  /** Se dibuja arrastrando de esquina a esquina; con Mayús queda pareja. */
  const drawShape = (e: ReactPointerEvent<HTMLDivElement>, type: ShapeStyle['type']) => {
    const from = fromClient(e);
    let id: string | null = null;
    const onMove = (ev: PointerEvent) => {
      if (!id && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      if (!id) {
        addOverlayFromTemplate('shape');
        id = useEditorStore.getState().selectedOverlayId;
      }
      const to = fromClient(ev);
      const size = { w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
      if (ev.shiftKey) size.w = size.h = Math.max(size.w, size.h);
      const end = { x: from.x + Math.sign(to.x - from.x || 1) * size.w, y: from.y + Math.sign(to.y - from.y || 1) * size.h };
      updateOverlay(id!, {
        x: Math.round((from.x + end.x) / 2 - frame.width / 2),
        y: Math.round((from.y + end.y) / 2 - frame.height / 2),
        shape: { ...DEFAULT_SHAPE, type, width: Math.max(4, Math.round(size.w)), height: Math.max(4, Math.round(size.h)) },
      });
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (id) setTool('select');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const onStagePanStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Mano o botón central: mueve la vista, no el clip.
    if (e.button !== 1 && !(e.button === 0 && tool === 'hand')) return;
    e.preventDefault();
    e.stopPropagation();
    const onMove = (ev: PointerEvent) => setPan({ x: pan.x + ev.clientX - e.clientX, y: pan.y + ev.clientY - e.clientY });
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (tool === 'object-mask' && !objectClip) {
      if (isPlaying) setIsPlaying(false);
      if (candidates.length) setSelectedClipId(candidates.at(-1)!.id);
      return;
    }
    if (tool === 'text') {
      const at = fromClient(e);
      addOverlayFromTemplate('text');
      const id = useEditorStore.getState().selectedOverlayId;
      if (id) updateOverlay(id, { x: Math.round(at.x - frame.width / 2), y: Math.round(at.y - frame.height / 2) });
      setTool('select');
      return;
    }
    if (isPlaying) setIsPlaying(false);
    if (tool === 'rect' || tool === 'ellipse' || tool === 'polygon') {
      drawShape(e, tool);
      return;
    }
    // Un clic fuera de la máscara termina de editarla, como en Premiere.
    if (activeMask) {
      setActiveMask(null);
      return;
    }
    const point = fromClient(e);
    const under = activeVideoClips.filter((c) => poseContains(poseOf(c), mediaOf(c), frame, point)).reverse();
    // Un clip ya elegido se puede arrastrar aunque otro lo tape; un clic sin arrastrar toma el de encima.
    const grabbed = under.find((c) => c.id === selectedClipId) ?? under[0];
    if (!grabbed) {
      setDirectClipId(null);
      setSelectedClipId(null);
      setSelectedOverlayId(null);
      return;
    }
    const wasShown = directClip?.id === grabbed.id;
    if (grabbed.id !== selectedClipId) setSelectedClipId(grabbed.id);
    setDirectClipId(grabbed.id);
    const pickTop = () => {
      if (!wasShown || e.detail > 1 || under[0].id === grabbed.id) return;
      setSelectedClipId(under[0].id);
      setDirectClipId(under[0].id);
    };
    const pose = poseOf(grabbed);
    const media = mediaOf(grabbed);
    dragClip(
      e,
      grabbed,
      (from, to, ev) => {
        const snapPx = snapEnabled !== ev.ctrlKey ? SNAP_SCREEN_PX / pxScale : 0;
        const next = movePose(pose, media, frame, { x: to.x - from.x, y: to.y - from.y }, { axisLock: ev.shiftKey, snapPx });
        setGuides({ x: next.guideX, y: next.guideY });
        return { x: next.x, y: next.y };
      },
      pickTop
    );
  };

  return (
    <section ref={monitorRef} className="tl-monitor">
      <div className="tl-panel-header">
        <span className="dk-tab dk-tab--cian tl-monitor-name" title={project.name}>
          Programa: {project.name}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--gris)', whiteSpace: 'nowrap' }}>
            {project.settings.width}×{project.settings.height} · {project.settings.fps} fps
          </span>
          <select
            className="tl-select"
            aria-label="Zoom del monitor"
            value={monitorZoom}
            onChange={(e) => {
              setMonitorZoom(e.target.value);
              if (e.target.value === 'fit') setPan({ x: 0, y: 0 });
            }}
          >
            <option value="fit">Ajustar</option>
            {[10, 25, 50, 75, 100, 150, 200, 400].map((z) => (
              <option key={z} value={z}>{z}%</option>
            ))}
          </select>
          <select
            className="tl-select"
            aria-label="Resolución de reproducción"
            title="Resolución de reproducción"
            value={previewScale}
            onChange={(e) => setPreviewScale(Number(e.target.value))}
          >
            <option value={0}>Auto</option>
            <option value={1}>Completa</option>
            <option value={0.5}>1/2</option>
            <option value={0.25}>1/4</option>
          </select>
          <select
            className="tl-select"
            aria-label="Guía de zona segura"
            value={safeGuide}
            onChange={(e) => setSafeGuide(e.target.value as SafeGuideMode)}
          >
            <option value="none">Sin guía</option>
            <option value="title">Title Safe (90%)</option>
            <option value="stories">Stories Dialéktico</option>
            <option value="feed">Feed 4:5 margen</option>
          </select>
        </div>
      </div>

      <div ref={stageRef} className={`tl-monitor-stage ${tool === 'hand' ? 'tl-cursor-hand' : ''}`} onPointerDownCapture={onStagePanStart} onPointerDown={onStagePointerDown}>
        <div ref={stageFrameRef} className="tl-monitor-frame" style={frameStyle}>
          <div
            className="tl-monitor-canvas"
            style={{
              width: project.settings.width,
              height: project.settings.height,
              transform: `scale(${canvasScale})`,
            }}
          >
          {programLayers(project, playheadSec, isPlaying, playbackRate, (ov) => {
            return ov.kind === 'shape' ? (
            <ShapeOverlay
              key={ov.id}
              overlay={ov}
              frameW={project.settings.width}
              frameH={project.settings.height}
              screenScale={canvasScale * zoomScale}
              selected={selectedOverlayId === ov.id}
              onPointerDown={(e) => startOverlayDrag(e, ov)}
              onChange={(patch) => updateOverlay(ov.id, patch)}
            />
          ) : ov.kind === 'text' ? (
            <TextOverlay
              key={ov.id}
              overlay={ov}
              frameW={project.settings.width}
              frameH={project.settings.height}
              screenScale={canvasScale * zoomScale}
              selected={selectedOverlayId === ov.id}
              onPointerDown={(e) => startOverlayDrag(e, ov)}
              onScale={(scale) => updateOverlay(ov.id, { scale: Math.min(3, Math.max(0.15, Math.round(scale * 1000) / 1000)) })}
            />
          ) : (
            <OverlayCard
              key={ov.id}
              overlay={ov}
              frameW={project.settings.width}
              frameH={project.settings.height}
              selected={selectedOverlayId === ov.id}
              onPointerDown={(e) => startOverlayDrag(e, ov)}
            />);
          })}

          </div>

          {layers.length === 0 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'column',
                gap: 6,
                color: 'var(--gris)',
              }}
            >
              <img src="./brand/isotipo-ia.svg" alt="" width={40} height={40} style={{ opacity: 0.28 }} />
              <span style={{ fontFamily: 'var(--font-pixel)', fontSize: 13 }}>Sin imagen en este fotograma</span>
            </div>
          )}

          <div
            className="tl-monitor-canvas tl-monitor-canvas--overlays"
            style={{
              width: project.settings.width,
              height: project.settings.height,
              transform: `scale(${canvasScale})`,
            }}
          >
            {activeSubtitles.length > 0 && (
              <SubtitleLayer cues={activeSubtitles} style={project.subtitleStyle} playheadSec={playheadSec} />
            )}
          </div>

          {safeGuide === 'title' && (
            <div className="tl-guide-box" style={{ inset: '5%' }}>
              <span className="tl-guide-label">TITLE SAFE 90%</span>
            </div>
          )}
          {safeGuide === 'stories' && (
            <div className="tl-guide-box" style={{ left: '5%', right: '5%', top: '10.9%', bottom: '14.5%' }}>
              <span className="tl-guide-label">ZONA SEGURA STORIES · y=210..1640</span>
            </div>
          )}
          {safeGuide === 'feed' && (
            <div className="tl-guide-box" style={{ left: '5.5%', right: '5.5%', top: '4.4%', bottom: '4.4%' }}>
              <span className="tl-guide-label">MARGEN FEED 56–64 px</span>
            </div>
          )}

          <SequenceAudio project={project} playheadSec={playheadSec} isPlaying={isPlaying} playbackRate={playbackRate} />
        </div>
        {tool === 'object-mask' && !objectClip && (
          <div className="tl-object-bar" role="status">
            {isPlaying ? 'Pausa para seleccionar un objeto' : candidates.length ? 'Selecciona un clip visible o haz clic para usar el superior' : 'Sitúa el cabezal sobre una imagen o un vídeo visible'}
            <button type="button" className="tl-mini-btn" onPointerDown={(e) => e.stopPropagation()} onClick={() => setTool('select')}>Cancelar</button>
          </div>
        )}
        {objectClip && (
          <ObjectMaskTool
            key={objectClip.id}
            clip={objectClip}
            sourceSec={computeSourceTime(objectClip, heldPlayhead(objectClip, playheadSec).at)}
            pose={poseOf(objectClip)}
            media={mediaOf(objectClip)}
            frame={frame}
            toStage={toStage}
            fromClient={fromClient}
          />
        )}
        {maskClip && maskEntry && !objectClip && (
          <MaskBox
            key={maskEntry.id}
            onCancel={() => editEffects(maskClip.id, (c) => maskEntry.type === 'mask' ? removeEffect(c, maskEntry.id) : removeMask(c, maskEntry.id), 'Trazado cancelado')}
            mask={effectValues(maskEntry, Math.max(0, playheadSec - maskClip.startSec)) as unknown as MaskParams}
            pose={poseOf(maskClip)}
            media={mediaOf(maskClip)}
            frame={frame}
            toStage={toStage}
            fromClient={fromClient}
            onChange={(patch) => editEffects(maskClip.id, (c, at, makeId) => setEffectParams(c, maskEntry.id, { ...patch }, at, makeId))}
          />
        )}
        {directClip && !maskEntry && (
          <MonitorTransformBox
            pose={poseOf(directClip)}
            media={mediaOf(directClip)}
            frame={frame}
            toStage={toStage}
            guides={guides}
            onHandleDown={onHandleDown}
          />
        )}
      </div>

      {/* Barra de scrub directa del Monitor de Programa */}
      <div className="tl-monitor-scrub-row">
        <input
          type="range"
          min={0}
          max={Math.max(1, duration)}
          step={0.03}
          value={Math.min(Math.max(1, duration), playheadSec)}
          onChange={(e) => setPlayheadSec(Number(e.target.value))}
          aria-label="Scrub de programa"
          className="tl-monitor-scrubber"
        />
      </div>

      <div className="tl-transport">
        <div className="dk-timecode tl-tc-display">{formatTimecode(playheadSec, project.settings.fps)}</div>

        <div className="tl-transport-btns">
          <button className="dk-btn-ghost" type="button" title="Agregar marcador (M)" onClick={addMarker}>
            ▾
          </button>
          <button className="dk-btn-ghost" type="button" title="Marcar entrada (I)" onClick={() => setSequenceRange({ inSec: playheadSec })}>
            &#123;
          </button>
          <button className="dk-btn-ghost" type="button" title="Marcar salida (O)" onClick={() => setSequenceRange({ outSec: playheadSec })}>
            &#125;
          </button>
          <button className="dk-btn-ghost" type="button" title="Ir al inicio" onClick={() => setPlayheadSec(0)}>
            |&lt;
          </button>
          <button className="dk-btn-ghost" type="button" title="Cuadro atrás (←)" onClick={() => stepFrame(-1)}>
            &lt;
          </button>
          <button
            className="dk-btn-ghost"
            type="button"
            title="Reversa (J)"
            onClick={() => {
              setPlaybackRate(-1);
              setIsPlaying(true);
            }}
          >
            J
          </button>
          <button
            className="dk-btn-primary"
            type="button"
            style={{ padding: '4px 14px', fontSize: 13 }}
            title="Reproducir / Pausar (Espacio)"
            onClick={() => {
              if (!isPlaying && playbackRate < 0) setPlaybackRate(1);
              setIsPlaying(!isPlaying);
            }}
          >
            {isPlaying ? 'Pausa' : 'Play'}
          </button>
          <button
            className="dk-btn-ghost"
            type="button"
            title="Adelante rápido (L)"
            onClick={() => {
              setPlaybackRate(isPlaying && playbackRate >= 1 ? Math.min(4, playbackRate * 2) : 1);
              setIsPlaying(true);
            }}
          >
            L
          </button>
          <button className="dk-btn-ghost" type="button" title="Cuadro adelante (→)" onClick={() => stepFrame(1)}>
            &gt;
          </button>
          <button
            className={`dk-btn-ghost ${loopPlayback ? 'active' : ''}`}
            type="button"
            aria-pressed={loopPlayback}
            title="Reproducir en bucle: el rango marcado o toda la secuencia"
            onClick={toggleLoop}
          >
            ⟳
          </button>
          <button className="dk-btn-ghost" type="button" title="Pantalla completa (Ctrl+P)" onClick={() => runCommand('program.fullscreen')}>
            ⛶
          </button>
          <button className="dk-btn-ghost" type="button" title="Exportar fotograma PNG" onClick={() => void exportProgramSnapshot()}>
            📷
          </button>
        </div>

        <div className="dk-timecode tl-tc-dur">{formatTimecode(duration, project.settings.fps)}</div>
      </div>
    </section>
  );
}
