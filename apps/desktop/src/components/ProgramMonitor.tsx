import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { applyLutToImageData, parseCubeLut, type CubeLutData } from '../engine/cubeLut';
import { evaluateClipStateAtTime } from '../engine/keyframes';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { fetchLutContent, resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode, type GraphicOverlay, type SafeGuideMode, type TimelineClip } from '../types/project';

const lutCache = new Map<string, CubeLutData | null>();

function useLoadedLut(lutId: string | null | undefined): CubeLutData | null {
  const [lut, setLut] = useState<CubeLutData | null>(() => (lutId ? lutCache.get(lutId) ?? null : null));

  useEffect(() => {
    if (!lutId) {
      setLut(null);
      return;
    }
    if (lutCache.has(lutId)) {
      setLut(lutCache.get(lutId) ?? null);
      return;
    }
    let cancelled = false;
    void fetchLutContent(lutId).then((txt) => {
      const parsed = txt ? parseCubeLut(txt) : null;
      lutCache.set(lutId, parsed);
      if (!cancelled) setLut(parsed);
    });
    return () => {
      cancelled = true;
    };
  }, [lutId]);

  return lut;
}

function applyCanvasPixelArtAndLut(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pixelArtEnabled: boolean,
  colorLevels: number,
  lut: CubeLutData | null,
  lutIntensity: number
) {
  if (!pixelArtEnabled && !lut) return;
  const img = ctx.getImageData(0, 0, w, h);
  if (lut) {
    applyLutToImageData(img, lut, lutIntensity);
  }
  if (pixelArtEnabled) {
    const levels = Math.max(4, Math.min(32, colorLevels));
    const step = 255 / (levels - 1);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.round(d[i] / step) * step;
      d[i + 1] = Math.round(d[i + 1] / step) * step;
      d[i + 2] = Math.round(d[i + 2] / step) * step;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function computeClipPresentation(clip: TimelineClip, playheadSec: number) {
  const localTime = Math.max(0, playheadSec - clip.startSec);
  const state = evaluateClipStateAtTime(clip, localTime);
  const fx = clip.effects;
  const col = clip.color;

  let tx = state.x;
  let ty = state.y;
  let scale = state.scale;
  let opacity = state.opacity;
  let clipPath: string | undefined;
  let extraBlur = 0;

  const tin = clip.transitionIn;
  if (tin && tin.type !== 'none' && state.inProgress < 1) {
    const p = state.inProgress;
    if (tin.type === 'cross-dissolve' || tin.type === 'dip-to-black') opacity *= p;
    else if (tin.type === 'slide-left') tx += (1 - p) * 640;
    else if (tin.type === 'wipe-left') clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
    else if (tin.type === 'wipe-right') clipPath = `inset(0 0 0 ${(1 - p) * 100}%)`;
    else if (tin.type === 'zoom-in') {
      scale *= 0.65 + 0.35 * p;
      opacity *= p;
    } else if (tin.type === 'pixelize') {
      extraBlur += (1 - p) * 8;
      opacity *= Math.min(1, p * 1.4);
    } else if (tin.type === 'glitch') {
      tx += Math.sin(p * 40) * (1 - p) * 28;
      opacity *= Math.min(1, p * 1.6);
    }
  }

  const tout = clip.transitionOut;
  if (tout && tout.type !== 'none' && state.outProgress < 1) {
    const p = state.outProgress;
    if (tout.type === 'cross-dissolve' || tout.type === 'dip-to-black') opacity *= p;
    else if (tout.type === 'slide-left') tx -= (1 - p) * 640;
    else if (tout.type === 'wipe-left') clipPath = `inset(0 0 0 ${(1 - p) * 100}%)`;
    else if (tout.type === 'wipe-right') clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
    else if (tout.type === 'zoom-in') {
      scale *= 1 + (1 - p) * 0.25;
      opacity *= p;
    } else if (tout.type === 'pixelize') {
      extraBlur += (1 - p) * 8;
      opacity *= Math.min(1, p * 1.4);
    } else if (tout.type === 'glitch') {
      tx -= Math.sin(p * 40) * (1 - p) * 28;
      opacity *= Math.min(1, p * 1.6);
    }
  }

  const crop = fx?.crop;
  if (!clipPath && crop && (crop.top > 0 || crop.right > 0 || crop.bottom > 0 || crop.left > 0)) {
    clipPath = `inset(${crop.top}% ${crop.right}% ${crop.bottom}% ${crop.left}%)`;
  }

  const hueShift = (col?.temperature ?? 0) * 18 + (col?.tint ?? 0) * 16;
  const totalBlur = (fx?.blurPx ?? 0) + extraBlur;
  const contrastAdj = (col?.contrast ?? 1) + (fx?.sharpen ?? 0) * 0.14;
  const brightnessAdj = 1 + (col?.exposure ?? 0) + ((col?.highlights ?? 0) + (col?.shadows ?? 0)) * 0.12;
  const filterParts = [
    `brightness(${brightnessAdj.toFixed(3)})`,
    `contrast(${contrastAdj.toFixed(3)})`,
    `saturate(${(col?.saturation ?? 1).toFixed(3)})`,
  ];
  if (Math.abs(hueShift) > 0.5) filterParts.push(`hue-rotate(${hueShift.toFixed(1)}deg)`);
  if (totalBlur > 0.2) filterParts.push(`blur(${totalBlur.toFixed(1)}px)`);
  if ((fx?.chromaticAberration ?? 0) > 0.5) {
    filterParts.push(`drop-shadow(${fx.chromaticAberration * 0.5}px 0 0 rgba(255,0,60,0.45))`);
  }

  const style: CSSProperties = {
    opacity,
    filter: filterParts.join(' '),
    transform: `translate(${tx}px, ${ty}px) scale(${scale}) rotate(${state.rotation}deg)`,
    mixBlendMode: (fx?.blendMode ?? 'normal') as CSSProperties['mixBlendMode'],
    clipPath,
  };

  return { style, state };
}

function computeSourceTime(clip: TimelineClip, playheadSec: number): number {
  if (clip.freezeFrameSec !== null && clip.freezeFrameSec !== undefined) return clip.freezeFrameSec;
  const localElapsed = Math.max(0, playheadSec - clip.startSec) * clip.speed;
  if (clip.reversed) return Math.max(clip.sourceInSec, clip.sourceOutSec - localElapsed);
  return clip.sourceInSec + localElapsed;
}

function ImageLayer({ clip, src, playheadSec }: { clip: TimelineClip; src: string; playheadSec: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lut = useLoadedLut(clip.color?.lutId);
  const isPixelArt = Boolean(clip.effects?.pixelArt?.enabled);
  const needsCanvas = isPixelArt || lut !== null;
  const { style } = computeClipPresentation(clip, playheadSec);

  useEffect(() => {
    if (!needsCanvas) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const targetW = isPixelArt ? Math.max(120, Math.min(480, clip.effects.pixelArt.targetWidth)) : Math.min(720, img.naturalWidth || 640);
      const aspect = (img.naturalHeight || 360) / (img.naturalWidth || 640);
      const targetH = Math.max(68, Math.round(targetW * aspect));
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.imageSmoothingEnabled = !isPixelArt;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      applyCanvasPixelArtAndLut(ctx, targetW, targetH, isPixelArt, clip.effects.pixelArt.colorLevels, lut, clip.color?.lutIntensity ?? 1);
    };
    img.src = src;
  }, [needsCanvas, src, isPixelArt, clip.effects?.pixelArt?.targetWidth, clip.effects?.pixelArt?.colorLevels, lut, clip.color?.lutIntensity]);

  if (needsCanvas) {
    return <canvas ref={canvasRef} className={`tl-monitor-layer ${isPixelArt ? 'dk-pixel-icon' : ''}`} style={style} />;
  }
  return <img src={src} alt={clip.name} className="tl-monitor-layer" style={style} />;
}

function VideoLayer({ clip, src, playheadSec, isPlaying, playbackRate }: {
  clip: TimelineClip;
  src: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lut = useLoadedLut(clip.color?.lutId);
  const sourceTime = computeSourceTime(clip, playheadSec);
  const isPixelArt = Boolean(clip.effects?.pixelArt?.enabled);
  const needsCanvas = isPixelArt || lut !== null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (clip.freezeFrameSec !== null || clip.reversed || Math.abs(el.currentTime - sourceTime) > 0.14) {
      try {
        el.currentTime = Math.max(0, sourceTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
    el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
    if (isPlaying && playbackRate > 0 && !clip.reversed && clip.freezeFrameSec === null) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, [sourceTime, isPlaying, playbackRate, clip.speed, clip.reversed, clip.freezeFrameSec]);

  useEffect(() => {
    if (!needsCanvas) return;
    const el = ref.current;
    const canvas = fxCanvasRef.current;
    if (!el || !canvas || el.readyState < 2) return;

    const targetW = isPixelArt ? Math.max(120, Math.min(480, clip.effects.pixelArt.targetWidth)) : Math.min(640, el.videoWidth || 640);
    const aspect = (el.videoHeight || 360) / (el.videoWidth || 640);
    const targetH = Math.max(68, Math.round(targetW * aspect));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = !isPixelArt;
    ctx.drawImage(el, 0, 0, targetW, targetH);
    applyCanvasPixelArtAndLut(ctx, targetW, targetH, isPixelArt, clip.effects.pixelArt.colorLevels, lut, clip.color?.lutIntensity ?? 1);
  }, [needsCanvas, isPixelArt, lut, playheadSec, clip.effects?.pixelArt?.targetWidth, clip.effects?.pixelArt?.colorLevels, clip.color?.lutIntensity]);

  const { style } = computeClipPresentation(clip, playheadSec);

  if (needsCanvas) {
    return (
      <>
        <video ref={ref} src={src} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />
        <canvas ref={fxCanvasRef} className={`tl-monitor-layer ${isPixelArt ? 'dk-pixel-icon' : ''}`} style={style} />
      </>
    );
  }

  return <video ref={ref} src={src} muted playsInline className="tl-monitor-layer" style={style} />;
}

function MattedVideoLayer({ clip, src, alphaSrc, playheadSec, isPlaying, playbackRate }: {
  clip: TimelineClip;
  src: string;
  alphaSrc: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
}) {
  const rgbRef = useRef<HTMLVideoElement | null>(null);
  const alphaRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceTime = computeSourceTime(clip, playheadSec);

  useEffect(() => {
    for (const el of [rgbRef.current, alphaRef.current]) {
      if (!el) continue;
      if (clip.freezeFrameSec !== null || clip.reversed || Math.abs(el.currentTime - sourceTime) > 0.14) {
        try {
          el.currentTime = Math.max(0, sourceTime);
        } catch {
          // Ignore seek before ready
        }
      }
      el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
      if (isPlaying && playbackRate > 0 && !clip.reversed && clip.freezeFrameSec === null) {
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
    }
  }, [sourceTime, isPlaying, playbackRate, clip.speed, clip.reversed, clip.freezeFrameSec]);

  useEffect(() => {
    const rgb = rgbRef.current;
    const alpha = alphaRef.current;
    const canvas = canvasRef.current;
    if (!rgb || !alpha || !canvas) return;
    if (rgb.readyState < 2 || alpha.readyState < 2) return;

    const vw = rgb.videoWidth || 640;
    const vh = rgb.videoHeight || 360;
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }

    if (!offCanvasRef.current) offCanvasRef.current = document.createElement('canvas');
    const off = offCanvasRef.current;
    if (off.width !== vw || off.height !== vh) {
      off.width = vw;
      off.height = vh;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx || !octx) return;

    ctx.clearRect(0, 0, vw, vh);
    if (clip.matting.backgroundMode === 'blur') {
      ctx.save();
      ctx.filter = `blur(${Math.max(2, clip.matting.blurStrength)}px)`;
      ctx.drawImage(rgb, 0, 0, vw, vh);
      ctx.restore();
    } else if (clip.matting.backgroundMode === 'color') {
      ctx.fillStyle = clip.matting.backgroundColor || '#0F0912';
      ctx.fillRect(0, 0, vw, vh);
    }

    octx.clearRect(0, 0, vw, vh);
    octx.drawImage(rgb, 0, 0, vw, vh);
    const fgImg = octx.getImageData(0, 0, vw, vh);

    octx.clearRect(0, 0, vw, vh);
    octx.drawImage(alpha, 0, 0, vw, vh);
    const alImg = octx.getImageData(0, 0, vw, vh);

    const fg = fgImg.data;
    const al = alImg.data;
    for (let i = 0; i < fg.length; i += 4) fg[i + 3] = al[i];
    octx.putImageData(fgImg, 0, 0);
    ctx.drawImage(off, 0, 0, vw, vh);
  }, [playheadSec, isPlaying, clip.matting.backgroundMode, clip.matting.blurStrength, clip.matting.backgroundColor]);

  const { style } = computeClipPresentation(clip, playheadSec);

  return (
    <>
      <video ref={rgbRef} src={src} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />
      <video ref={alphaRef} src={alphaSrc} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />
      <canvas ref={canvasRef} className="tl-monitor-layer" style={style} />
    </>
  );
}

function AudioLayer({ clip, src, playheadSec, isPlaying, playbackRate, muted, masterVolDb }: {
  clip: TimelineClip;
  src: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  muted: boolean;
  masterVolDb: number;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const localElapsed = Math.max(0, playheadSec - clip.startSec);
  const evalState = evaluateClipStateAtTime(clip, localElapsed);
  const sourceTime = clip.reversed
    ? Math.max(clip.sourceInSec, clip.sourceOutSec - localElapsed * clip.speed)
    : clip.sourceInSec + localElapsed * clip.speed;

  let fadeMult = 1;
  if (clip.audio.fadeInSec > 0.02 && localElapsed < clip.audio.fadeInSec) {
    fadeMult *= Math.min(1, localElapsed / clip.audio.fadeInSec);
  }
  const rem = clip.durationSec - localElapsed;
  if (clip.audio.fadeOutSec > 0.02 && rem < clip.audio.fadeOutSec) {
    fadeMult *= Math.max(0, rem / clip.audio.fadeOutSec);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted || clip.audio.muted;
    const totalDb = evalState.volumeDb + masterVolDb;
    el.volume = Math.min(1, Math.max(0, Math.pow(10, totalDb / 20) * fadeMult));
    if (clip.reversed || Math.abs(el.currentTime - sourceTime) > 0.18) {
      try {
        el.currentTime = Math.max(0, sourceTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
    el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
    if (isPlaying && playbackRate > 0 && !el.muted && !clip.reversed) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, [sourceTime, isPlaying, playbackRate, muted, clip.audio.muted, evalState.volumeDb, masterVolDb, fadeMult, clip.speed, clip.reversed]);

  return <audio ref={ref} src={src} preload="auto" />;
}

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

  const [monitorZoom, setMonitorZoom] = useState<'fit' | '50' | '100' | '150'>('fit');
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);

  const exportProgramSnapshot = () => {
    const frame = stageFrameRef.current;
    if (!frame) return;
    const vid = frame.querySelector('video') as HTMLVideoElement | null;
    const cvs = frame.querySelector('canvas') as HTMLCanvasElement | null;
    const img = frame.querySelector('img.tl-monitor-layer') as HTMLImageElement | null;
    const out = document.createElement('canvas');
    out.width = project.settings.width;
    out.height = project.settings.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, out.width, out.height);
    if (cvs && cvs.width > 0) ctx.drawImage(cvs, 0, 0, out.width, out.height);
    else if (vid && vid.videoWidth > 0) ctx.drawImage(vid, 0, 0, out.width, out.height);
    else if (img && img.naturalWidth > 0) ctx.drawImage(img, 0, 0, out.width, out.height);
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `${project.name.replace(/[^a-z0-9-_]+/gi, '_')}_${Math.round(playheadSec * 10)}.png`;
    a.click();
    setStatusMessage('Fotograma PNG exportado desde Monitor de Programa.');
  };

  const duration = useMemo(() => {
    const base = getProjectDuration(project.clips, project.subtitleCues);
    const maxOv = (project.overlays ?? []).reduce((m, o) => Math.max(m, o.startSec + o.durationSec), 0);
    return Math.max(base, maxOv);
  }, [project.clips, project.subtitleCues, project.overlays]);

  useEffect(() => {
    if (!isPlaying) return;
    let last = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const st = useEditorStore.getState();
      const maxDur = Math.max(getProjectDuration(st.project.clips, st.project.subtitleCues), 1);
      const next = st.playheadSec + dt * st.playbackRate;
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
  const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);

  const activeVideoClips = project.clips
    .filter((c) => {
      const t = trackMap.get(c.trackId);
      return t && t.kind === 'video' && t.visible && playheadSec >= c.startSec && playheadSec < c.startSec + c.durationSec;
    })
    .sort((a, b) => (trackMap.get(a.trackId)?.order ?? 0) - (trackMap.get(b.trackId)?.order ?? 0));

  const activeAudioClips = project.clips.filter((c) => {
    const t = trackMap.get(c.trackId);
    if (!t || t.kind !== 'audio') return false;
    return playheadSec >= c.startSec && playheadSec < c.startSec + c.durationSec;
  });

  const maxVignette = activeVideoClips.reduce((m, c) => Math.max(m, c.effects?.vignette ?? 0), 0);
  const activeOverlays = (project.overlays ?? []).filter(
    (o) => playheadSec >= o.startSec && playheadSec <= o.startSec + o.durationSec
  );
  const activeSubtitle = project.subtitleCues.find((s) => playheadSec >= s.startSec && playheadSec <= s.endSec);
  const subStyle = project.subtitleStyle;
  const aspectRatio = `${project.settings.width} / ${project.settings.height}`;

  const zoomScale = monitorZoom === 'fit' ? 1 : Number(monitorZoom) / 100;
  const frameStyle: CSSProperties = {
    aspectRatio,
    height: project.settings.height > project.settings.width ? '100%' : 'auto',
    width: project.settings.height > project.settings.width ? 'auto' : '100%',
    transform: zoomScale !== 1 ? `scale(${zoomScale})` : undefined,
    transformOrigin: 'center center',
  };

  const subtitlePosStyle =
    subStyle.position === 'top'
      ? { top: '8%', bottom: 'auto' }
      : subStyle.position === 'center'
      ? { top: '44%', bottom: 'auto' }
      : { bottom: '9%', top: 'auto' };

  const stepFrame = (dir: number) => {
    const step = 1 / (project.settings.fps || 30);
    setPlayheadSec(Math.max(0, playheadSec + dir * step));
  };

  const startOverlayDrag = (e: ReactPointerEvent<HTMLDivElement>, ov: GraphicOverlay) => {
    e.stopPropagation();
    setSelectedOverlayId(ov.id);
    const sx = e.clientX;
    const sy = e.clientY;
    const origX = ov.x;
    const origY = ov.y;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) * 2.2;
      const dy = (ev.clientY - sy) * 2.2;
      updateOverlay(ov.id, { x: Math.round(origX + dx), y: Math.round(origY + dy) });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <section className="tl-monitor">
      <div className="tl-panel-header">
        <span className="dk-tab dk-tab--cian">Programa: {project.name}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--gris)' }}>
            {project.settings.width}×{project.settings.height} · {project.settings.fps} fps
          </span>
          <select
            className="tl-select"
            aria-label="Zoom del monitor"
            value={monitorZoom}
            onChange={(e) => setMonitorZoom(e.target.value as typeof monitorZoom)}
          >
            <option value="fit">Ajustar</option>
            <option value="50">50%</option>
            <option value="100">100%</option>
            <option value="150">150%</option>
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

      <div className="tl-monitor-stage">
        <div ref={stageFrameRef} className="tl-monitor-frame" style={frameStyle}>
          {activeVideoClips.map((clip) => {
            const asset = assetMap.get(clip.assetId);
            const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
            if (!src) return null;
            if (clip.kind === 'image') {
              return <ImageLayer key={clip.id} clip={clip} src={src} playheadSec={playheadSec} />;
            }
            const alphaSrc = clip.matting?.enabled ? resolveWorkerUrl(clip.matting.alphaUrl) : null;
            if (alphaSrc) {
              return (
                <MattedVideoLayer
                  key={clip.id}
                  clip={clip}
                  src={src}
                  alphaSrc={alphaSrc}
                  playheadSec={playheadSec}
                  isPlaying={isPlaying}
                  playbackRate={playbackRate}
                />
              );
            }
            return (
              <VideoLayer
                key={clip.id}
                clip={clip}
                src={src}
                playheadSec={playheadSec}
                isPlaying={isPlaying}
                playbackRate={playbackRate}
              />
            );
          })}

          {maxVignette > 0.05 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                background: `radial-gradient(ellipse at center, transparent ${Math.max(25, 72 - maxVignette * 35)}%, rgba(0,0,0,${Math.min(0.88, maxVignette * 0.9)}) 100%)`,
              }}
            />
          )}

          {activeVideoClips.length === 0 && (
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

          {activeOverlays.map((ov) => {
            const charFile =
              ov.character === 'mmerf'
                ? 'mmerf.png'
                : ov.character === 'dialektico'
                ? 'dialektico_1.png'
                : ov.character === 'aelacor'
                ? 'aelacor_1.png'
                : ov.character === 'kagnadi'
                ? 'kagnadi_1.png'
                : null;
            return (
              <div
                key={ov.id}
                className={`tl-overlay-preview tl-overlay-preview--${ov.kind} ${selectedOverlayId === ov.id ? 'selected' : ''}`}
                style={{
                  borderLeftColor: ov.accentColor,
                  borderBottomColor: ov.accentColor,
                  transform: `translate(${ov.x * 0.4}px, ${ov.y * 0.4}px) scale(${ov.scale})`,
                }}
                title="Arrastra para mover esta plantilla en el encuadre"
                onPointerDown={(e) => startOverlayDrag(e, ov)}
              >
                {charFile && (
                  <img
                    src={`./brand/characters/${charFile}`}
                    alt={ov.character}
                    className="dk-pixel-icon tl-overlay-char"
                    draggable={false}
                  />
                )}
                <div>
                  <div className="tl-overlay-title">{ov.title}</div>
                  {ov.subtitle && <div className="tl-overlay-sub">{ov.subtitle}</div>}
                </div>
              </div>
            );
          })}

          {activeSubtitle && (
            <div
              className={`tl-subtitle-overlay tl-subtitle-overlay--${subStyle.preset}`}
              style={{
                ...subtitlePosStyle,
                fontSize: `${Math.max(12, Math.round(subStyle.fontSize * 0.48))}px`,
              }}
            >
              <span>
                {subStyle.preset === 'dialektico-karaoke' && activeSubtitle.words && activeSubtitle.words.length > 0
                  ? activeSubtitle.words.map((w, idx) => {
                      const active = playheadSec >= w.startSec && playheadSec <= w.endSec + 0.05;
                      const spoken = playheadSec > w.endSec + 0.05;
                      return (
                        <strong
                          key={`${activeSubtitle.id}_w_${idx}`}
                          style={{
                            color: active || spoken ? subStyle.highlightColor : '#FFFFFF',
                            marginRight: '0.28em',
                            transition: 'color 80ms linear',
                          }}
                        >
                          {w.word}
                        </strong>
                      );
                    })
                  : activeSubtitle.text}
              </span>
            </div>
          )}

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

          {activeAudioClips.map((clip) => {
            const asset = assetMap.get(clip.assetId);
            const track = trackMap.get(clip.trackId);
            const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
            if (!src || !track) return null;
            const muted = track.muted || (anySolo && !track.solo);
            return (
              <AudioLayer
                key={clip.id}
                clip={clip}
                src={src}
                playheadSec={playheadSec}
                isPlaying={isPlaying}
                playbackRate={playbackRate}
                muted={muted}
                masterVolDb={project.audioMaster?.volumeDb ?? 0}
              />
            );
          })}
        </div>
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
          <button className="dk-btn-ghost" type="button" title="Exportar fotograma PNG" onClick={exportProgramSnapshot}>
            📷
          </button>
        </div>

        <div className="dk-timecode tl-tc-dur">{formatTimecode(duration, project.settings.fps)}</div>
      </div>
    </section>
  );
}
