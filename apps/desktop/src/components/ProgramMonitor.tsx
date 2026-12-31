import { useEffect, useMemo, useRef } from 'react';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode, type SafeGuideMode, type TimelineClip } from '../types/project';

function VideoLayer({ clip, src, playheadSec, isPlaying, playbackRate }: {
  clip: TimelineClip;
  src: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const localTime = clip.sourceInSec + (playheadSec - clip.startSec) * clip.speed;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (Math.abs(el.currentTime - localTime) > 0.14) {
      try {
        el.currentTime = Math.max(0, localTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
    el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
    if (isPlaying && playbackRate > 0) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, [localTime, isPlaying, playbackRate, clip.speed]);

  const filter = `brightness(${1 + clip.color.exposure}) contrast(${clip.color.contrast}) saturate(${clip.color.saturation})`;
  const transform = `translate(${clip.transform.x}px, ${clip.transform.y}px) scale(${clip.transform.scale}) rotate(${clip.transform.rotation}deg)`;

  return (
    <video
      ref={ref}
      src={src}
      muted
      playsInline
      className="tl-monitor-layer"
      style={{ opacity: clip.transform.opacity, filter, transform }}
    />
  );
}

/**
 * Compositor en tiempo real para clips con eliminación de fondo sin pantalla verde.
 * Sincroniza el video fuente + la máscara alfa en escala de grises en un <canvas> 2D
 * aplicando transparencia real (o desenfoque / color sólido) sobre la pista inferior.
 */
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
  const localTime = clip.sourceInSec + (playheadSec - clip.startSec) * clip.speed;

  useEffect(() => {
    for (const el of [rgbRef.current, alphaRef.current]) {
      if (!el) continue;
      if (Math.abs(el.currentTime - localTime) > 0.14) {
        try {
          el.currentTime = Math.max(0, localTime);
        } catch {
          // Ignore seek before ready
        }
      }
      el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
      if (isPlaying && playbackRate > 0) {
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
    }
  }, [localTime, isPlaying, playbackRate, clip.speed]);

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

    if (!offCanvasRef.current) {
      offCanvasRef.current = document.createElement('canvas');
    }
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
    for (let i = 0; i < fg.length; i += 4) {
      fg[i + 3] = al[i]; // Canal rojo en escala de grises == alfa
    }
    octx.putImageData(fgImg, 0, 0);
    ctx.drawImage(off, 0, 0, vw, vh);
  }, [playheadSec, isPlaying, clip.matting.backgroundMode, clip.matting.blurStrength, clip.matting.backgroundColor]);

  const filter = `brightness(${1 + clip.color.exposure}) contrast(${clip.color.contrast}) saturate(${clip.color.saturation})`;
  const transform = `translate(${clip.transform.x}px, ${clip.transform.y}px) scale(${clip.transform.scale}) rotate(${clip.transform.rotation}deg)`;

  return (
    <>
      <video ref={rgbRef} src={src} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />
      <video ref={alphaRef} src={alphaSrc} crossOrigin="anonymous" muted playsInline style={{ display: 'none' }} />
      <canvas
        ref={canvasRef}
        className="tl-monitor-layer"
        style={{ opacity: clip.transform.opacity, filter, transform }}
      />
    </>
  );
}

function AudioLayer({ clip, src, playheadSec, isPlaying, playbackRate, muted }: {
  clip: TimelineClip;
  src: string;
  playheadSec: number;
  isPlaying: boolean;
  playbackRate: number;
  muted: boolean;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const localTime = clip.sourceInSec + (playheadSec - clip.startSec) * clip.speed;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted || clip.audio.muted;
    el.volume = Math.min(1, Math.max(0, Math.pow(10, clip.audio.volumeDb / 20)));
    if (Math.abs(el.currentTime - localTime) > 0.18) {
      try {
        el.currentTime = Math.max(0, localTime);
      } catch {
        // Ignore seek before metadata ready
      }
    }
    el.playbackRate = Math.min(4, Math.max(0.25, clip.speed * Math.max(0.25, Math.abs(playbackRate))));
    if (isPlaying && playbackRate > 0 && !el.muted) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, [localTime, isPlaying, playbackRate, muted, clip.audio.muted, clip.audio.volumeDb, clip.speed]);

  return <audio ref={ref} src={src} preload="auto" />;
}

export function ProgramMonitor() {
  const project = useEditorStore((s) => s.project);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const safeGuide = useEditorStore((s) => s.safeGuide);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const setIsPlaying = useEditorStore((s) => s.setIsPlaying);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);
  const setSafeGuide = useEditorStore((s) => s.setSafeGuide);

  const duration = useMemo(() => getProjectDuration(project.clips, project.subtitleCues), [project.clips, project.subtitleCues]);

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

  const activeSubtitle = project.subtitleCues.find((s) => playheadSec >= s.startSec && playheadSec <= s.endSec);
  const subStyle = project.subtitleStyle;
  const aspectRatio = `${project.settings.width} / ${project.settings.height}`;

  const frameStyle = {
    aspectRatio,
    height: project.settings.height > project.settings.width ? '100%' : 'auto',
    width: project.settings.height > project.settings.width ? 'auto' : '100%',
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

  return (
    <section className="tl-monitor">
      <div className="tl-panel-header">
        <span className="dk-tab dk-tab--cian">Monitor de Programa</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--gris)' }}>
            {project.settings.width}×{project.settings.height} · {project.settings.fps} fps
          </span>
          <select
            className="tl-select"
            aria-label="Guía de zona segura"
            value={safeGuide}
            onChange={(e) => setSafeGuide(e.target.value as SafeGuideMode)}
          >
            <option value="none">Sin guía</option>
            <option value="title">Title Safe (90%)</option>
            <option value="stories">Stories Dialéktico (y=210..1640)</option>
            <option value="feed">Feed 4:5 margen</option>
          </select>
        </div>
      </div>

      <div className="tl-monitor-stage">
        <div className="tl-monitor-frame" style={frameStyle}>
          {activeVideoClips.map((clip) => {
            const asset = assetMap.get(clip.assetId);
            const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
            if (!src) return null;
            if (clip.kind === 'image') {
              const filter = `brightness(${1 + clip.color.exposure}) contrast(${clip.color.contrast}) saturate(${clip.color.saturation})`;
              const transform = `translate(${clip.transform.x}px, ${clip.transform.y}px) scale(${clip.transform.scale}) rotate(${clip.transform.rotation}deg)`;
              return (
                <img
                  key={clip.id}
                  src={src}
                  alt={clip.name}
                  className="tl-monitor-layer"
                  style={{ opacity: clip.transform.opacity, filter, transform }}
                />
              );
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
              <img src="/brand/isotipo-ia.svg" alt="" width={40} height={40} style={{ opacity: 0.28 }} />
              <span style={{ fontFamily: 'var(--font-pixel)', fontSize: 13 }}>Sin imagen en este fotograma</span>
            </div>
          )}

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
              />
            );
          })}
        </div>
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
        </div>

        <div className="dk-timecode tl-tc-dur">{formatTimecode(duration, project.settings.fps)}</div>
      </div>
    </section>
  );
}
