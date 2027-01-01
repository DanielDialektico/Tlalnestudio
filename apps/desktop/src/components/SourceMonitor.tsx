import { useEffect, useRef, useState } from 'react';
import { useCommands } from '../services/commandBus';
import { useEditorStore } from '../store/editorStore';
import { resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode } from '../types/project';

/** Oculto sigue montado, para conservar el fotograma y responder a sus atajos. */
export function SourceMonitor({ hidden = false }: { hidden?: boolean }) {
  const assets = useEditorStore((s) => s.project.assets);
  const sourceAssetId = useEditorStore((s) => s.sourceAssetId);
  const sourceInSec = useEditorStore((s) => s.sourceInSec);
  const sourceOutSec = useEditorStore((s) => s.sourceOutSec);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const openInSourceMonitor = useEditorStore((s) => s.openInSourceMonitor);
  const setSourceRange = useEditorStore((s) => s.setSourceRange);
  const insertClipRange = useEditorStore((s) => s.insertClipRange);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);

  const [curTime, setCurTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [previewQuality, setPreviewQuality] = useState<'full' | 'half' | 'quarter'>('half');
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const asset = assets.find((a) => a.id === sourceAssetId) ?? null;
  const src = resolveWorkerUrl(asset?.streamUrl ?? asset?.localObjectUrl);
  const maxDur = Math.max(asset?.durationSec || 5, 0.2);
  const fps = asset?.fps ?? 30;

  // Fotograma que se pidió al abrir el medio con «Hacer coincidir fotograma».
  const pendingSeek = useRef(0);
  useEffect(() => {
    const at = pendingSeek.current;
    pendingSeek.current = 0;
    setCurTime(at);
    if (videoRef.current) videoRef.current.currentTime = at;
    setPlaying(false);
  }, [sourceAssetId]);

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

  const stepFrame = (dir: number) => seekTo(curTime + dir * (1 / fps));

  const markIn = () => setSourceRange(curTime, sourceOutSec);
  // Una salida anterior a la entrada mueve la entrada al principio, como en Premiere.
  const markOut = () => setSourceRange(curTime > sourceInSec ? sourceInSec : 0, curTime);

  useCommands({
    'source.togglePlay': togglePlay,
    'source.step': (frames) => seekTo(curTime + (frames as number) / fps),
    'source.goTo': (sec) => seekTo(sec as number),
    'source.markIn': markIn,
    'source.markOut': markOut,
    'source.goIn': () => seekTo(sourceInSec),
    'source.goOut': () => seekTo(sourceOutSec),
    'source.clearMarks': () => setSourceRange(0, maxDur),
    'source.match': (arg) => {
      const { assetId, atSec } = arg as { assetId: string; atSec: number };
      if (assetId === sourceAssetId) {
        seekTo(atSec);
        return;
      }
      pendingSeek.current = atSec;
      openInSourceMonitor(assetId);
    },
  });

  const exportSnapshot = () => {
    const el = videoRef.current;
    if (!el || !(el instanceof HTMLVideoElement) || el.videoWidth === 0) {
      setStatusMessage('Abre un video en Origen para exportar un fotograma PNG.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(el, 0, 0);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${asset?.name ?? 'origen'}_frame.png`;
    a.click();
    setStatusMessage('Fotograma PNG exportado desde Monitor de Origen.');
  };

  const handleDragStart = (e: React.DragEvent, mode: 'both' | 'video' | 'audio') => {
    if (!asset) return;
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
    <section className="tl-source-monitor" style={hidden ? { display: 'none' } : undefined}>
      <div className="tl-panel-header">
        <span className="dk-tab dk-tab--oro" style={{ fontSize: 12 }}>
          Origen: {asset ? asset.name : '(sin clips)'}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select
            className="tl-select"
            aria-label="Calidad de vista previa en origen"
            value={previewQuality}
            onChange={(e) => setPreviewQuality(e.target.value as typeof previewQuality)}
          >
            <option value="full">Completa</option>
            <option value="half">1/2</option>
            <option value="quarter">1/4</option>
          </select>
          {asset && (
            <button type="button" className="tl-mini-btn" title="Limpiar monitor de origen" onClick={() => openInSourceMonitor(null)}>
              ×
            </button>
          )}
        </div>
      </div>

      <div
        className="tl-source-stage"
        draggable={Boolean(asset)}
        onDragStart={(e) => handleDragStart(e, 'both')}
        title={asset ? 'Arrastra al timeline para insertar el rango In/Out' : 'Haz doble clic en un clip del panel Proyecto para previsualizarlo aquí'}
      >
        {!asset ? (
          <div className="tl-monitor-empty">
            <img src="./brand/isotipo-ia.svg" alt="" width={34} height={34} style={{ opacity: 0.22 }} />
            <span style={{ fontFamily: 'var(--font-pixel)', fontSize: 13 }}>Origen: (sin clips)</span>
            <span style={{ fontSize: 11, color: 'var(--gris)' }}>
              Doble clic en un medio de Proyecto para marcar Entrada / Salida
            </span>
          </div>
        ) : asset.kind === 'image' && src ? (
          <img src={src} alt={asset.name} className="tl-source-media" />
        ) : asset.kind === 'video' && src ? (
          <video
            ref={videoRef}
            src={src}
            crossOrigin="anonymous"
            className="tl-source-media"
            style={{ imageRendering: previewQuality === 'quarter' ? 'pixelated' : undefined }}
            onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
            onEnded={() => setPlaying(false)}
          />
        ) : (
          <div style={{ color: 'var(--verde)', fontFamily: 'var(--font-pixel)', textAlign: 'center' }}>
            <div>Audio · {asset.name}</div>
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
          <span className="dk-timecode" style={{ fontSize: 13, color: 'var(--oro)' }}>
            {formatTimecode(asset ? curTime : 0, fps)}
          </span>
          {asset && (
            <span style={{ fontSize: 10, color: 'var(--gris)' }}>
              In {sourceInSec.toFixed(1)}s — Out {sourceOutSec.toFixed(1)}s ({Math.max(0.1, sourceOutSec - sourceInSec).toFixed(1)}s)
            </span>
          )}
          <span className="dk-timecode" style={{ fontSize: 12, color: 'var(--gris)' }}>
            {formatTimecode(asset ? maxDur : 0, fps)}
          </span>
        </div>

        <div className="tl-source-scrubber">
          {asset && (
            <div
              className="tl-source-range-fill"
              style={{
                left: `${(sourceInSec / maxDur) * 100}%`,
                width: `${Math.max(1, ((sourceOutSec - sourceInSec) / maxDur) * 100)}%`,
              }}
            />
          )}
          <input
            type="range"
            min={0}
            max={maxDur}
            step={0.03}
            disabled={!asset}
            value={asset ? curTime : 0}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Scrub de monitor de origen"
          />
        </div>

        <div className="tl-source-actions">
          <div style={{ display: 'flex', gap: 3 }}>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Marcar entrada (I)" onClick={markIn}>
              &#123;
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Marcar salida (O)" onClick={markOut}>
              &#125;
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Ir a la entrada (Mayús+I)" onClick={() => seekTo(sourceInSec)}>
              |&lt;
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Cuadro atrás" onClick={() => stepFrame(-1)}>
              &lt;
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Reproducir / Pausar Origen" onClick={togglePlay}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Cuadro adelante" onClick={() => stepFrame(1)}>
              &gt;
            </button>
            <button type="button" className="tl-mini-btn" disabled={!asset} title="Ir a la salida (Mayús+O)" onClick={() => seekTo(sourceOutSec)}>
              &gt;|
            </button>
          </div>

          <div style={{ display: 'flex', gap: 3 }}>
            <button
              type="button"
              className="dk-btn-ghost"
              style={{ padding: '2px 6px', fontSize: 11 }}
              disabled={!asset}
              draggable={Boolean(asset)}
              onDragStart={(e) => handleDragStart(e, 'both')}
              onClick={() => asset && insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'both' })}
              title="Insertar Video + Audio en el cabezal (o arrastrar)"
            >
              +V+A
            </button>
            <button
              type="button"
              className="dk-btn-ghost"
              style={{ padding: '2px 6px', fontSize: 11 }}
              disabled={!asset?.hasVideo}
              draggable={Boolean(asset?.hasVideo)}
              onDragStart={(e) => handleDragStart(e, 'video')}
              onClick={() => asset && insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'video' })}
              title="Solo Video (o arrastrar)"
            >
              Solo V
            </button>
            <button
              type="button"
              className="dk-btn-ghost"
              style={{ padding: '2px 6px', fontSize: 11 }}
              disabled={!asset?.hasAudio}
              draggable={Boolean(asset?.hasAudio)}
              onDragStart={(e) => handleDragStart(e, 'audio')}
              onClick={() => asset && insertClipRange(asset.id, { startSec: playheadSec, sourceInSec, sourceOutSec, mode: 'audio' })}
              title="Solo Audio (o arrastrar)"
            >
              Solo A
            </button>
            <button
              type="button"
              className="tl-mini-btn"
              disabled={!asset || asset.kind !== 'video'}
              title="Exportar fotograma PNG"
              onClick={exportSnapshot}
            >
              📷
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
