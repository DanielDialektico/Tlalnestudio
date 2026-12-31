import { useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode, hasActiveEffects, type GraphicOverlay, type TimelineClip, type Track } from '../types/project';

function WaveformSvg({ peaks }: { peaks?: number[] }) {
  if (!peaks || peaks.length === 0) return null;
  const barW = 100 / peaks.length;
  return (
    <svg className="tl-clip-waveform" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">
      {peaks.map((p, i) => {
        const h = Math.max(1, p * 18);
        return (
          <rect
            key={i}
            x={i * barW}
            y={10 - h / 2}
            width={Math.max(0.25, barW * 0.7)}
            height={h}
            fill="#5CCB5F"
            opacity={0.78}
          />
        );
      })}
    </svg>
  );
}

const DB_MARKS = [0, -6, -12, -18, -24, -30, -36, -42, -48, -54];

function AudioMasterMeter() {
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const clips = useEditorStore((s) => s.project.clips);
  const tracks = useEditorStore((s) => s.project.tracks);
  const assets = useEditorStore((s) => s.project.assets);
  const masterDb = useEditorStore((s) => s.project.audioMaster?.volumeDb ?? 0);

  const trackMap = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  // Calcula nivel instantáneo L/R a partir de los waveforms activos en el cabezal
  let levelL = 0;
  let levelR = 0;
  if (isPlaying) {
    for (const c of clips) {
      if (c.kind !== 'audio' || c.audio.muted) continue;
      const tr = trackMap.get(c.trackId);
      if (!tr || tr.muted) continue;
      if (playheadSec < c.startSec || playheadSec > c.startSec + c.durationSec) continue;
      const asset = assetMap.get(c.assetId);
      const frac = Math.min(0.99, Math.max(0, (playheadSec - c.startSec) / Math.max(0.1, c.durationSec)));
      const peaks = asset?.waveformPeaks;
      const rawPeak =
        peaks && peaks.length > 0
          ? peaks[Math.min(peaks.length - 1, Math.floor(frac * peaks.length))]
          : 0.45 + 0.25 * Math.abs(Math.sin(playheadSec * 14));
      const gain = Math.pow(10, (c.audio.volumeDb + masterDb) / 20);
      const panL = c.audio.pan > 0 ? 1 - c.audio.pan * 0.6 : 1;
      const panR = c.audio.pan < 0 ? 1 + c.audio.pan * 0.6 : 1;
      levelL = Math.min(1, levelL + rawPeak * gain * panL);
      levelR = Math.min(1, levelR + rawPeak * gain * panR * (0.94 + 0.08 * Math.cos(playheadSec * 19)));
    }
  }

  const segCount = 24;
  const activeL = Math.round(levelL * segCount);
  const activeR = Math.round(levelR * segCount);

  return (
    <aside className="tl-db-meter" aria-label="Medidor de audio Master en dB" title={`Master Audio (${masterDb.toFixed(1)} dB)`}>
      <div className="tl-db-bars">
        {[activeL, activeR].map((active, chIdx) => (
          <div key={chIdx} className="tl-db-col">
            {Array.from({ length: segCount }, (_, idx) => {
              const fromBottom = segCount - 1 - idx;
              const lit = fromBottom < active;
              const color =
                fromBottom >= segCount - 3
                  ? '#B90101'
                  : fromBottom >= segCount - 7
                  ? '#E8B04B'
                  : '#5CCB5F';
              return (
                <span
                  key={idx}
                  className="tl-db-seg"
                  style={{ background: lit ? color : '#1d1522', opacity: lit ? 1 : 0.7 }}
                />
              );
            })}
          </div>
        ))}
        <div className="tl-db-scale">
          {DB_MARKS.map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
        </div>
      </div>
      <div className="tl-db-footer">dB</div>
    </aside>
  );
}

interface ContextMenuState {
  x: number;
  y: number;
  clip: TimelineClip;
}

interface DropIndicator {
  trackId: string;
  timeSec: number;
}

export function TimelinePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const tool = useEditorStore((s) => s.tool);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const zoomPxPerSec = useEditorStore((s) => s.zoomPxPerSec);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);

  const setTool = useEditorStore((s) => s.setTool);
  const toggleSnap = useEditorStore((s) => s.toggleSnap);
  const setZoomPxPerSec = useEditorStore((s) => s.setZoomPxPerSec);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const setSelectedClipId = useEditorStore((s) => s.setSelectedClipId);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const addTrack = useEditorStore((s) => s.addTrack);
  const toggleTrackFlag = useEditorStore((s) => s.toggleTrackFlag);
  const insertClipRange = useEditorStore((s) => s.insertClipRange);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const shiftClipsFromTime = useEditorStore((s) => s.shiftClipsFromTime);
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClipStart = useEditorStore((s) => s.trimClipStart);
  const trimClipEnd = useEditorStore((s) => s.trimClipEnd);
  const updateClipSpeed = useEditorStore((s) => s.updateClipSpeed);
  const splitClipAtTime = useEditorStore((s) => s.splitClipAtTime);
  const unlinkClip = useEditorStore((s) => s.unlinkClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const rippleDeleteClip = useEditorStore((s) => s.rippleDeleteClip);
  const toggleClipReverse = useEditorStore((s) => s.toggleClipReverse);
  const createFreezeFrameAtPlayhead = useEditorStore((s) => s.createFreezeFrameAtPlayhead);
  const addOverlayFromTemplate = useEditorStore((s) => s.addOverlayFromTemplate);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [ctxMenu]);

  const maxOverlayEnd = (project.overlays ?? []).reduce((m, o) => Math.max(m, o.startSec + o.durationSec), 0);
  const totalSec = Math.max(30, Math.max(getProjectDuration(project.clips, project.subtitleCues), maxOverlayEnd) + 12);
  const laneWidthPx = Math.max(900, Math.round(totalSec * zoomPxPerSec));

  const ticks = useMemo(() => {
    const out: { sec: number; major: boolean }[] = [];
    const step = zoomPxPerSec >= 100 ? 0.5 : zoomPxPerSec >= 50 ? 1 : 2;
    const majorEvery = step === 0.5 ? 2 : step === 1 ? 5 : 10;
    for (let s = 0; s <= totalSec; s += step) {
      const sec = Math.round(s * 100) / 100;
      out.push({ sec, major: Math.abs(sec % majorEvery) < 0.001 });
    }
    return out;
  }, [totalSec, zoomPxPerSec]);

  const snapTime = (rawSec: number, ignoreClipId = ''): number => {
    if (!snapEnabled) return Math.max(0, rawSec);
    const thresholdSec = 10 / zoomPxPerSec;
    const targets = [0, playheadSec];
    for (const c of project.clips) {
      if (c.id === ignoreClipId) continue;
      targets.push(c.startSec, c.startSec + c.durationSec);
    }
    let best = rawSec;
    let bestDist = thresholdSec;
    for (const t of targets) {
      const d = Math.abs(rawSec - t);
      if (d < bestDist) {
        best = t;
        bestDist = d;
      }
    }
    return Math.max(0, best);
  };

  const scrubFromClientX = (clientX: number) => {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sec = (clientX - rect.left) / zoomPxPerSec;
    setPlayheadSec(Math.max(0, sec));
  };

  const onRulerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => scrubFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onTimelineWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 14 : -14;
      setZoomPxPerSec(zoomPxPerSec + delta);
    }
  };

  const startHandPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool !== 'hand' || !scrollRef.current) return;
    e.preventDefault();
    const startX = e.clientX;
    const startScroll = scrollRef.current.scrollLeft;
    const onMove = (ev: PointerEvent) => {
      if (scrollRef.current) scrollRef.current.scrollLeft = startScroll - (ev.clientX - startX);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onLaneDragOver = (e: DragEvent<HTMLDivElement>, track: Track) => {
    if (track.kind === 'subtitle' || track.locked) return;
    if (!e.dataTransfer.types.includes('application/x-tlalne-asset')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const rect = e.currentTarget.getBoundingClientRect();
    const rawSec = Math.max(0, (e.clientX - rect.left) / zoomPxPerSec);
    setDropIndicator({ trackId: track.id, timeSec: snapTime(rawSec) });
  };

  const onLaneDrop = (e: DragEvent<HTMLDivElement>, track: Track) => {
    setDropIndicator(null);
    if (track.kind === 'subtitle' || track.locked) return;
    const raw = e.dataTransfer.getData('application/x-tlalne-asset');
    if (!raw) return;
    e.preventDefault();
    try {
      const payload = JSON.parse(raw) as {
        assetId: string;
        sourceInSec?: number;
        sourceOutSec?: number;
        mode?: 'both' | 'video' | 'audio';
      };
      const rect = e.currentTarget.getBoundingClientRect();
      const dropSec = snapTime(Math.max(0, (e.clientX - rect.left) / zoomPxPerSec));
      const mode = track.kind === 'audio' && payload.mode === 'both' ? 'audio' : payload.mode ?? 'both';
      insertClipRange(payload.assetId, {
        trackId: track.id,
        startSec: dropSec,
        sourceInSec: payload.sourceInSec,
        sourceOutSec: payload.sourceOutSec,
        mode,
      });
    } catch {
      // Ignore malformed payload
    }
  };

  const startClipDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => {
    if (e.button === 2) return;
    if (tool === 'hand') {
      startHandPan(e);
      return;
    }
    e.stopPropagation();

    if (tool === 'blade' && mode === 'move') {
      const rect = e.currentTarget.parentElement?.getBoundingClientRect();
      if (rect) {
        const cutSec = (e.clientX - rect.left) / zoomPxPerSec;
        splitClipAtTime(cutSec, clip.id);
      }
      return;
    }

    if (tool === 'text') {
      addOverlayFromTemplate('title-card');
      setTool('select');
      return;
    }

    setSelectedClipId(clip.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = clip.startSec;
    const origEnd = clip.startSec + clip.durationSec;
    const origSourceSpan = Math.max(0.1, clip.sourceOutSec - clip.sourceInSec);

    // Herramienta Seleccionar Pista Hacia Adelante (A): arrastra todos los clips desde este punto
    if (tool === 'track-select' && mode === 'move') {
      let appliedDelta = 0;
      const onUp = (ev: PointerEvent) => {
        const dxSec = (ev.clientX - startX) / zoomPxPerSec;
        if (Math.abs(dxSec) >= 0.05) {
          appliedDelta = Math.round(dxSec * 100) / 100;
          shiftClipsFromTime(origStart, appliedDelta);
        }
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointerup', onUp);
      return;
    }

    const compatibleTracks = project.tracks.filter((t) =>
      clip.kind === 'audio' ? t.kind === 'audio' : t.kind === 'video'
    );

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / zoomPxPerSec;
      if (tool === 'rate-stretch' && mode === 'trim-right') {
        const targetDur = Math.max(0.2, origEnd - origStart + dxSec);
        const nextSpeed = Math.min(4, Math.max(0.25, Math.round((origSourceSpan / targetDur) * 100) / 100));
        updateClipSpeed(clip.id, nextSpeed);
        return;
      }
      if (mode === 'move') {
        const candidate = snapTime(origStart + dxSec, clip.id);
        let nextTrackId = clip.trackId;
        const dyRows = Math.round((ev.clientY - startY) / 52);
        if (dyRows !== 0 && compatibleTracks.length > 1) {
          const currIdx = compatibleTracks.findIndex((t) => t.id === clip.trackId);
          const nextIdx = Math.min(compatibleTracks.length - 1, Math.max(0, currIdx + dyRows));
          nextTrackId = compatibleTracks[nextIdx].id;
        }
        moveClip(clip.id, candidate, nextTrackId);
      } else if (mode === 'trim-left') {
        trimClipStart(clip.id, snapTime(origStart + dxSec, clip.id));
      } else {
        trimClipEnd(clip.id, snapTime(origEnd + dxSec, clip.id));
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startOverlayTimelineDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    ov: GraphicOverlay,
    mode: 'move' | 'trim-right'
  ) => {
    e.stopPropagation();
    setSelectedOverlayId(ov.id);
    const startX = e.clientX;
    const origStart = ov.startSec;
    const origDur = ov.durationSec;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / zoomPxPerSec;
      if (mode === 'move') {
        updateOverlay(ov.id, { startSec: Math.round(snapTime(origStart + dxSec) * 1000) / 1000 });
      } else {
        updateOverlay(ov.id, { durationSec: Math.max(0.4, Math.round((origDur + dxSec) * 1000) / 1000) });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const renderTrackControls = (track: Track) => (
    <div className="tl-track-controls">
      <button
        type="button"
        className={`tl-mini-btn ${track.locked ? 'active' : ''}`}
        title="Bloquear pista"
        onClick={() => toggleTrackFlag(track.id, 'locked')}
      >
        <img src="./brand/icons/candado.png" alt="Bloquear" className="dk-pixel-icon" width={11} height={11} />
      </button>
      {track.kind === 'video' && (
        <button
          type="button"
          className={`tl-mini-btn ${!track.visible ? 'active-mute' : ''}`}
          title="Mostrar / ocultar"
          onClick={() => toggleTrackFlag(track.id, 'visible')}
        >
          Ojo
        </button>
      )}
      {track.kind === 'audio' && (
        <>
          <button
            type="button"
            className={`tl-mini-btn ${track.muted ? 'active-mute' : ''}`}
            title="Silenciar pista (Mute)"
            onClick={() => toggleTrackFlag(track.id, 'muted')}
          >
            M
          </button>
          <button
            type="button"
            className={`tl-mini-btn ${track.solo ? 'active' : ''}`}
            title="Solo"
            onClick={() => toggleTrackFlag(track.id, 'solo')}
          >
            S
          </button>
        </>
      )}
    </div>
  );

  return (
    <section className="tl-timeline-shell">
      {/* Barra vertical de herramientas exacta a Adobe Premiere Pro 2027 */}
      <div className="tl-toolbar" aria-label="Barra de herramientas Premiere">
        <button type="button" className={`tl-tool-btn ${tool === 'select' ? 'active' : ''}`} title="Selección (V)" onClick={() => setTool('select')}>
          ↖
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'track-select' ? 'active' : ''}`}
          title="Seleccionar pista hacia adelante (A): arrastra un clip para mover todo lo posterior"
          onClick={() => setTool('track-select')}
        >
          ⇥
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'rate-stretch' ? 'active' : ''}`}
          title="Ampliar velocidad / Rate Stretch (R): estira el borde derecho del clip para ajustar su velocidad"
          onClick={() => setTool('rate-stretch')}
        >
          ↔
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'blade' ? 'active-blade' : ''}`}
          title="Cuchilla / Razor (C)"
          onClick={() => setTool('blade')}
        >
          ✂
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'hand' ? 'active' : ''}`}
          title="Mano (H): arrastra para desplazar el timeline"
          onClick={() => setTool('hand')}
        >
          ✋
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'text' ? 'active' : ''}`}
          title="Texto / Título Códice Pixel (T)"
          onClick={() => {
            addOverlayFromTemplate('title-card');
            setTool('select');
          }}
        >
          T
        </button>

        <div className="tl-tool-sep" />

        <button type="button" className="tl-tool-btn" title="Deshacer (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
          ↶
        </button>
        <button type="button" className="tl-tool-btn" title="Rehacer (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}>
          ↷
        </button>
      </div>

      {/* Cronología principal */}
      <div className="tl-timeline-main">
        <div className="tl-timeline-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="dk-tab" style={{ fontSize: 12, padding: '2px 10px 2px 8px' }}>
              Cronología
            </span>
            <span className="dk-timecode" style={{ fontSize: 13, color: 'var(--cian)', marginRight: 4 }}>
              {formatTimecode(playheadSec, project.settings.fps)}
            </span>
            <button
              type="button"
              className={`tl-mini-btn ${snapEnabled ? 'active' : ''}`}
              title="Ajuste magnético / Snapping (S)"
              onClick={toggleSnap}
            >
              🧲 Imán
            </button>
            <button
              type="button"
              className="tl-mini-btn"
              title="Desvincular audio/video (Ctrl+L)"
              disabled={!selectedClipId}
              onClick={() => selectedClipId && unlinkClip(selectedClipId)}
            >
              ⛓ Desvincular
            </button>
            <button type="button" className="tl-mini-btn" title="Cortar en el cabezal (Ctrl+K)" onClick={() => splitClipAtTime(playheadSec, selectedClipId ?? undefined)}>
              ✂ Cortar
            </button>
            <button
              type="button"
              className="tl-mini-btn"
              title="Crear cuadro congelado (F)"
              disabled={!selectedClipId}
              onClick={() => selectedClipId && createFreezeFrameAtPlayhead(selectedClipId)}
            >
              ❄ Congelar
            </button>
            <button type="button" className="tl-mini-btn" onClick={() => addTrack('video')}>+V</button>
            <button type="button" className="tl-mini-btn" onClick={() => addTrack('audio')}>+A</button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--gris)', fontSize: 10 }}>Zoom</span>
            <input
              type="range"
              min={20}
              max={240}
              value={zoomPxPerSec}
              onChange={(e) => setZoomPxPerSec(Number(e.target.value))}
              aria-label="Zoom del timeline"
              style={{ accentColor: 'var(--cian)', width: 96 }}
            />
          </div>
        </div>

        <div
          ref={scrollRef}
          className={`tl-timeline-scroll dk-scrollbar ${tool === 'hand' ? 'tl-cursor-hand' : ''}`}
          onWheel={onTimelineWheel}
          onPointerDown={tool === 'hand' ? startHandPan : undefined}
        >
          <div className="tl-timeline-grid" style={{ width: `${112 + laneWidthPx}px` }}>
            <div className="tl-ruler-corner">PISTAS</div>
            <div ref={rulerRef} className="tl-ruler" style={{ width: laneWidthPx }} onPointerDown={onRulerPointerDown}>
              {ticks.map((t) => (
                <div key={t.sec} className={`tl-tick ${t.major ? 'tl-tick--major' : ''}`} style={{ left: `${t.sec * zoomPxPerSec}px` }}>
                  {t.major && <span className="tl-tick-label">{t.sec}s</span>}
                </div>
              ))}
            </div>

            <div style={{ display: 'contents' }}>
              <div className="tl-track-header">
                <div className="tl-track-header-top">
                  <span className="tl-track-name" style={{ color: 'var(--rosa)' }}>G1</span>
                  <span style={{ fontSize: 10, color: 'var(--gris)' }}>Gráficos</span>
                </div>
              </div>
              <div className="tl-track-lane" style={{ width: laneWidthPx }}>
                {(project.overlays ?? []).map((ov) => (
                  <div
                    key={ov.id}
                    className={`tl-clip tl-clip--image ${selectedOverlayId === ov.id ? 'selected' : ''}`}
                    style={{
                      left: `${ov.startSec * zoomPxPerSec}px`,
                      width: `${Math.max(28, ov.durationSec * zoomPxPerSec)}px`,
                      borderTopColor: ov.accentColor,
                    }}
                    onPointerDown={(e) => startOverlayTimelineDrag(e, ov, 'move')}
                  >
                    <span className="tl-clip-label">{ov.title}</span>
                    <div
                      className="tl-trim-handle tl-trim-handle--right"
                      onPointerDown={(e) => startOverlayTimelineDrag(e, ov, 'trim-right')}
                    />
                  </div>
                ))}
              </div>
            </div>

            {project.tracks.map((track) => {
              const clips = project.clips.filter((c) => c.trackId === track.id);
              const cues = track.kind === 'subtitle' ? project.subtitleCues.filter((s) => s.trackId === track.id) : [];

              return (
                <div key={track.id} style={{ display: 'contents' }}>
                  <div className="tl-track-header">
                    <div className="tl-track-header-top">
                      <span className={`tl-track-name tl-track-name--${track.kind}`}>{track.name}</span>
                      {track.kind === 'audio' && (
                        <img src="./brand/icons/musica.png" alt="" className="dk-pixel-icon" width={13} height={13} />
                      )}
                    </div>
                    {renderTrackControls(track)}
                  </div>

                  <div
                    className={`tl-track-lane ${tool === 'blade' ? 'tl-track-lane--blade' : ''} ${dropIndicator?.trackId === track.id ? 'tl-track-lane--drop' : ''}`}
                    style={{ width: laneWidthPx }}
                    onDragOver={(e) => onLaneDragOver(e, track)}
                    onDragLeave={() => setDropIndicator((cur) => (cur?.trackId === track.id ? null : cur))}
                    onDrop={(e) => onLaneDrop(e, track)}
                    onPointerDown={(e) => {
                      if (tool === 'hand') return;
                      if (e.target === e.currentTarget) {
                        setSelectedClipId(null);
                        setSelectedOverlayId(null);
                        const rect = e.currentTarget.getBoundingClientRect();
                        setPlayheadSec(Math.max(0, (e.clientX - rect.left) / zoomPxPerSec));
                      }
                    }}
                  >
                    {dropIndicator?.trackId === track.id && (
                      <div className="tl-drop-guide" style={{ left: `${dropIndicator.timeSec * zoomPxPerSec}px` }} />
                    )}

                    {clips.map((clip) => {
                      const asset = assetMap.get(clip.assetId);
                      const thumbUrl = clip.kind !== 'audio' ? resolveWorkerUrl(asset?.thumbnailUrl) : null;
                      const left = clip.startSec * zoomPxPerSec;
                      const width = Math.max(12, clip.durationSec * zoomPxPerSec);
                      const isSel = clip.id === selectedClipId;
                      return (
                        <div
                          key={clip.id}
                          className={`tl-clip tl-clip--${clip.kind} ${isSel ? 'selected' : ''}`}
                          style={{ left: `${left}px`, width: `${width}px` }}
                          onPointerDown={(e) => startClipDrag(e, clip, 'move')}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedClipId(clip.id);
                            setCtxMenu({ x: e.clientX, y: e.clientY, clip });
                          }}
                        >
                          {thumbUrl && (
                            <div
                              className="tl-clip-filmstrip"
                              style={{ backgroundImage: `url("${thumbUrl}")` }}
                              aria-hidden="true"
                            />
                          )}
                          <div className="tl-trim-handle tl-trim-handle--left" onPointerDown={(e) => startClipDrag(e, clip, 'trim-left')} />
                          <span className="tl-clip-label">{clip.name}</span>
                          {clip.speed !== 1 && <span className="tl-clip-time-badge">{clip.speed.toFixed(1)}x</span>}
                          {clip.reversed && <span className="tl-clip-time-badge" title="Reversa">REV</span>}
                          {clip.freezeFrameSec !== null && <span className="tl-clip-time-badge" title="Freeze Frame">FRZ</span>}
                          {hasActiveEffects(clip) && <span className="tl-clip-fx-badge" title="Efectos / Color / LUT">FX</span>}
                          {clip.matting?.enabled && <span className="tl-clip-ai-badge" title="Recorte IA sin pantalla verde">IA</span>}
                          {clip.linkedClipId && <span className="tl-clip-link-badge" title="Vinculado">⛓</span>}
                          {clip.transitionIn?.type !== 'none' && (
                            <div
                              className="tl-trans-wedge tl-trans-wedge--in"
                              style={{ width: `${Math.min(width * 0.45, clip.transitionIn.durationSec * zoomPxPerSec)}px` }}
                              title={`Transición entrada: ${clip.transitionIn.type}`}
                            />
                          )}
                          {clip.transitionOut?.type !== 'none' && (
                            <div
                              className="tl-trans-wedge tl-trans-wedge--out"
                              style={{ width: `${Math.min(width * 0.45, clip.transitionOut.durationSec * zoomPxPerSec)}px` }}
                              title={`Transición salida: ${clip.transitionOut.type}`}
                            />
                          )}
                          {Object.values(clip.keyframes ?? {})
                            .flat()
                            .filter(Boolean)
                            .map((kf) => (
                              <span
                                key={kf!.id}
                                className="tl-clip-kf-diamond"
                                style={{ left: `${Math.min(100, Math.max(0, (kf!.timeSec / clip.durationSec) * 100))}%` }}
                                title={`Keyframe @ ${kf!.timeSec.toFixed(2)}s`}
                              />
                            ))}
                          {clip.kind === 'audio' && <WaveformSvg peaks={asset?.waveformPeaks} />}
                          <div className="tl-trim-handle tl-trim-handle--right" onPointerDown={(e) => startClipDrag(e, clip, 'trim-right')} />
                        </div>
                      );
                    })}

                    {cues.map((cue) => (
                      <div
                        key={cue.id}
                        className="tl-clip tl-clip--subtitle"
                        style={{
                          left: `${cue.startSec * zoomPxPerSec}px`,
                          width: `${Math.max(18, (cue.endSec - cue.startSec) * zoomPxPerSec)}px`,
                        }}
                        onClick={() => setPlayheadSec(cue.startSec)}
                      >
                        <span className="tl-clip-label">{cue.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            <div className="tl-playhead" style={{ left: `${112 + playheadSec * zoomPxPerSec}px` }} />
          </div>
        </div>
      </div>

      {/* Medidor Stereo Master dB vertical (exacto a la derecha de la cronología en Premiere Pro 2027) */}
      <AudioMasterMeter />

      {ctxMenu && (
        <div
          className="tl-ctx-menu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 210), top: Math.min(ctxMenu.y, window.innerHeight - 240) }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={() => { splitClipAtTime(playheadSec, ctxMenu.clip.id); setCtxMenu(null); }}>
            Cortar en cabezal (Ctrl+K)
          </button>
          {ctxMenu.clip.linkedClipId && (
            <button type="button" onClick={() => { unlinkClip(ctxMenu.clip.id); setCtxMenu(null); }}>
              Desvincular audio/video (Ctrl+L)
            </button>
          )}
          <button type="button" onClick={() => { duplicateClip(ctxMenu.clip.id); setCtxMenu(null); }}>
            Duplicar clip
          </button>
          {ctxMenu.clip.kind !== 'image' && (
            <button type="button" onClick={() => { toggleClipReverse(ctxMenu.clip.id); setCtxMenu(null); }}>
              {ctxMenu.clip.reversed ? 'Quitar reversa' : 'Activar reversa'}
            </button>
          )}
          {ctxMenu.clip.kind === 'video' && (
            <button type="button" onClick={() => { createFreezeFrameAtPlayhead(ctxMenu.clip.id); setCtxMenu(null); }}>
              Congelar cuadro (F)
            </button>
          )}
          <hr />
          <button type="button" onClick={() => { deleteClip(ctxMenu.clip.id); setCtxMenu(null); }}>
            Eliminar (Del)
          </button>
          <button type="button" className="danger" onClick={() => { rippleDeleteClip(ctxMenu.clip.id); setCtxMenu(null); }}>
            Borrado Ripple (Shift+Del)
          </button>
        </div>
      )}
    </section>
  );
}
