import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '../store/editorStore';
import { resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode } from '../types/project';

export function SourceMonitor() {
  const assets = useEditorStore((s) => s.project.assets);
  const sourceAssetId = useEditorStore((s) => s.sourceAssetId);
  const sourceInSec = useEditorStore((s) => s.sourceInSec);
  const sourceOutSec = useEditorStore((s) => s.sourceOutSec);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const openInSourceMonitor = useEditorStore((s) => s.openInSourceMonitor);
  const setSourceRange = useEditorStore((s) => s.setSourceRange);
  const insertClipRange = useEditorStore((s) => s.insertClipRange);

  const [curTime, setCurTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const asset = assets.find((a) => a.id === sourceAssetId) ?? null;
  const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
  const maxDur = Math.max(asset?.durationSec || 5, 0.2);

  useEffect(() => {
    setCurTime(0);
    setPlaying(false);
  }, [sourceAssetId]);

  if (!asset) return null;

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => undefined);
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const seekTo = (t: number) => {
    const clamped = Math.max(0, Math.min(maxDur, t));
    setCurTime(clamped);
    if (videoRef.current) videoRef.current.currentTime = clamped;
  };

  const handleDragStart = (e: React.DragEvent, mode: 'both' | 'video' | 'audio') => {
    e.dataTransfer.setData(
      'application/x-tlalne-asset',
      JSON.stringify({
        assetId: asset.id,
        sourceInSec,
        sourceOutSec,
        mode,
      })
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <section className="tl-source-monitor">
      <div className="tl-panel-header">
        <span className="dk-tab dk-tab--oro" style={{ fontSize: 12 }}>
          Origen · {asset.name}
        </span>
        <button type="button" className="tl-mini-btn" onClick={() => openInSourceMonitor(null)}>
          Cerrar ×
        </button>
      </div>

      <div
        className="tl-source-stage"
        draggable
        onDragStart={(e) => handleDragStart(e, 'both')}
        title="Arrastra al timeline para insertar el rango In/Out"
      >
        {asset.kind === 'image' && src ? (
          <img src={src} alt={asset.name} className="tl-source-media" />
        ) : asset.kind === 'video' && src ? (
          <video
            ref={videoRef}
            src={src}
            className="tl-source-media"
            onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
            onEnded={() => setPlaying(false)}
          />
        ) : (
          <div style={{ color: 'var(--verde)', fontFamily: 'var(--font-pixel)' }}>
            Audio · {asset.name}
            {src && (
              <audio
                ref={videoRef as React.RefObject<HTMLAudioElement>}
                src={src}
                onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
              />
            )}
          </div>
        )}
      </div>

      <div className="tl-source-controls">
        <div className="tl-source-scrubber">
          <div
            className="tl-source-range-fill"
            style={{
              left: `${(sourceInSec / maxDur) * 100}%`,
              width: `${Math.max(1, ((sourceOutSec - sourceInSec) / maxDur) * 100)}%`,
            }}
          />
          <input
            type="range"
            min={0}
            max={maxDur}
            step={0.03}
            value={curTime}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Scrub de monitor de origen"
          />
        </div>

        <div className="tl-source-actions">
          <span className="dk-timecode" style={{ fontSize: 12, color: 'var(--oro)' }}>
            {formatTimecode(curTime, asset.fps ?? 30)}
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="tl-mini-btn" title="Marcar Entrada (In)" onClick={() => setSourceRange(curTime, sourceOutSec)}>
              [ In {sourceInSec.toFixed(1)}s
            </button>
            <button type="button" className="tl-mini-btn" onClick={togglePlay}>
              {playing ? 'Pausa' : 'Play'}
            </button>
            <button type="button" className="tl-mini-btn" title="Marcar Salida (Out)" onClick={() => setSourceRange(sourceInSec, curTime)}>
              Out {sourceOutSec.toFixed(1)}s ]
            </button>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="dk-btn-ghost"
              style={{ padding: '2px 7px', fontSize: 11 }}
              draggable
              onDragStart={(e) => handleDragStart(e, 'both')}
              onClick={() => insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'both' })}
              title="Insertar Video + Audio en el cabezal (o arrastrar)"
            >
              + V+A
            </button>
            {asset.hasVideo && (
              <button
                type="button"
                className="dk-btn-ghost"
                style={{ padding: '2px 7px', fontSize: 11 }}
                draggable
                onDragStart={(e) => handleDragStart(e, 'video')}
                onClick={() => insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'video' })}
                title="Insertar solo video (o arrastrar)"
              >
                Solo V
              </button>
            )}
            {asset.hasAudio && (
              <button
                type="button"
                className="dk-btn-ghost"
                style={{ padding: '2px 7px', fontSize: 11 }}
                draggable
                onDragStart={(e) => handleDragStart(e, 'audio')}
                onClick={() => insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'audio' })}
                title="Insertar solo audio (o arrastrar)"
              >
                Solo A
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
