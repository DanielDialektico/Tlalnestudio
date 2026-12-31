import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { getProjectDuration, useEditorStore } from '../store/editorStore';
import { hasActiveEffects, type TimelineClip, type Track } from '../types/project';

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
            opacity={0.75}
          />
        );
      })}
    </svg>
  );
}

export function TimelinePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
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
  const addTrack = useEditorStore((s) => s.addTrack);
  const toggleTrackFlag = useEditorStore((s) => s.toggleTrackFlag);
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClipStart = useEditorStore((s) => s.trimClipStart);
  const trimClipEnd = useEditorStore((s) => s.trimClipEnd);
  const splitClipAtTime = useEditorStore((s) => s.splitClipAtTime);
  const unlinkClip = useEditorStore((s) => s.unlinkClip);
  const rippleDeleteClip = useEditorStore((s) => s.rippleDeleteClip);
  const createFreezeFrameAtPlayhead = useEditorStore((s) => s.createFreezeFrameAtPlayhead);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const rulerRef = useRef<HTMLDivElement | null>(null);
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);

  const totalSec = Math.max(30, getProjectDuration(project.clips, project.subtitleCues) + 12);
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

  const snapTime = (rawSec: number, ignoreClipId: string): number => {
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

  const startClipDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => {
    e.stopPropagation();
    if (tool === 'blade' && mode === 'move') {
      const rect = e.currentTarget.parentElement?.getBoundingClientRect();
      if (rect) {
        const cutSec = (e.clientX - rect.left) / zoomPxPerSec;
        splitClipAtTime(cutSec, clip.id);
      }
      return;
    }

    setSelectedClipId(clip.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = clip.startSec;
    const origEnd = clip.startSec + clip.durationSec;

    const compatibleTracks = project.tracks.filter((t) =>
      clip.kind === 'audio' ? t.kind === 'audio' : t.kind === 'video'
    );

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / zoomPxPerSec;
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

  const renderTrackControls = (track: Track) => (
    <div className="tl-track-controls">
      <button
        type="button"
        className={`tl-mini-btn ${track.locked ? 'active' : ''}`}
        title="Bloquear pista"
        onClick={() => toggleTrackFlag(track.id, 'locked')}
      >
        <img src="/brand/icons/candado.png" alt="Bloquear" className="dk-pixel-icon" width={11} height={11} />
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
      <div className="tl-toolbar" aria-label="Herramientas del timeline">
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'select' ? 'active' : ''}`}
          title="Selección (V)"
          onClick={() => setTool('select')}
        >
          V
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'blade' ? 'active-blade' : ''}`}
          title="Cuchilla / Cortar (C)"
          onClick={() => setTool('blade')}
        >
          C
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${snapEnabled ? 'active' : ''}`}
          title="Imán / Snapping (S)"
          onClick={toggleSnap}
        >
          S
        </button>
        <button
          type="button"
          className="tl-tool-btn"
          title="Desvincular audio/video (Ctrl+L)"
          onClick={() => selectedClipId && unlinkClip(selectedClipId)}
        >
          U
        </button>
        <button
          type="button"
          className="tl-tool-btn"
          title="Borrado Ripple (Shift+Del)"
          onClick={() => selectedClipId && rippleDeleteClip(selectedClipId)}
        >
          R
        </button>
        <button
          type="button"
          className="tl-tool-btn"
          title="Deshacer (Ctrl+Z)"
          disabled={!canUndo}
          onClick={undo}
        >
          ↶
        </button>
        <button
          type="button"
          className="tl-tool-btn"
          title="Rehacer (Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={redo}
        >
          ↷
        </button>
      </div>

      <div className="tl-timeline-main">
        <div className="tl-timeline-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="dk-tab" style={{ fontSize: 12, padding: '2px 10px 2px 8px' }}>
              Timeline
            </span>
            <button type="button" className="dk-btn-ghost" onClick={() => addTrack('video')}>
              + Video
            </button>
            <button type="button" className="dk-btn-ghost" onClick={() => addTrack('audio')}>
              + Audio
            </button>
            <button
              type="button"
              className="dk-btn-ghost"
              title="Cortar en el cabezal (Ctrl+K)"
              onClick={() => splitClipAtTime(playheadSec, selectedClipId ?? undefined)}
            >
              Cortar en cabezal
            </button>
            <button
              type="button"
              className="dk-btn-ghost"
              title="Crear cuadro congelado (2s) del clip seleccionado"
              disabled={!selectedClipId}
              onClick={() => selectedClipId && createFreezeFrameAtPlayhead(selectedClipId)}
            >
              Congelar
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: 'var(--gris)' }}>Zoom</span>
            <input
              type="range"
              min={20}
              max={240}
              value={zoomPxPerSec}
              onChange={(e) => setZoomPxPerSec(Number(e.target.value))}
              aria-label="Zoom del timeline"
              style={{ accentColor: 'var(--cian)', width: 110 }}
            />
          </div>
        </div>

        <div className="tl-timeline-scroll dk-scrollbar">
          <div className="tl-timeline-grid" style={{ width: `${118 + laneWidthPx}px` }}>
            <div className="tl-ruler-corner">PISTAS</div>
            <div ref={rulerRef} className="tl-ruler" style={{ width: laneWidthPx }} onPointerDown={onRulerPointerDown}>
              {ticks.map((t) => (
                <div
                  key={t.sec}
                  className={`tl-tick ${t.major ? 'tl-tick--major' : ''}`}
                  style={{ left: `${t.sec * zoomPxPerSec}px` }}
                >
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
                      width: `${Math.max(24, ov.durationSec * zoomPxPerSec)}px`,
                      borderTopColor: ov.accentColor,
                    }}
                    onClick={() => {
                      setSelectedOverlayId(ov.id);
                      setPlayheadSec(ov.startSec);
                    }}
                  >
                    <span className="tl-clip-label">{ov.title}</span>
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
                        <img src="/brand/icons/musica.png" alt="" className="dk-pixel-icon" width={13} height={13} />
                      )}
                    </div>
                    {renderTrackControls(track)}
                  </div>

                  <div
                    className={`tl-track-lane ${tool === 'blade' ? 'tl-track-lane--blade' : ''}`}
                    style={{ width: laneWidthPx }}
                    onPointerDown={(e) => {
                      if (e.target === e.currentTarget) {
                        setSelectedClipId(null);
                        const rect = e.currentTarget.getBoundingClientRect();
                        setPlayheadSec(Math.max(0, (e.clientX - rect.left) / zoomPxPerSec));
                      }
                    }}
                  >
                    {clips.map((clip) => {
                      const asset = assetMap.get(clip.assetId);
                      const left = clip.startSec * zoomPxPerSec;
                      const width = Math.max(12, clip.durationSec * zoomPxPerSec);
                      const isSel = clip.id === selectedClipId;
                      return (
                        <div
                          key={clip.id}
                          className={`tl-clip tl-clip--${clip.kind} ${isSel ? 'selected' : ''}`}
                          style={{ left: `${left}px`, width: `${width}px` }}
                          onPointerDown={(e) => startClipDrag(e, clip, 'move')}
                        >
                          <div
                            className="tl-trim-handle tl-trim-handle--left"
                            onPointerDown={(e) => startClipDrag(e, clip, 'trim-left')}
                          />
                          <span className="tl-clip-label">{clip.name}</span>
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
                          <div
                            className="tl-trim-handle tl-trim-handle--right"
                            onPointerDown={(e) => startClipDrag(e, clip, 'trim-right')}
                          />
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

            <div className="tl-playhead" style={{ left: `${118 + playheadSec * zoomPxPerSec}px` }} />
          </div>
        </div>
      </div>
    </section>
  );
}
