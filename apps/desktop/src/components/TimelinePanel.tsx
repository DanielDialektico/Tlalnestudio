import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { activeCut, cutSpan } from '../engine/cutTransitions';
import { clipWaveform } from '../engine/audioGain';
import { activeSequenceId, listSequences } from '../engine/nestedSequences';
import { graphicTracks } from '../engine/graphicTracks';
import { ClipLine } from './ClipLine';
import { RulerMarks } from './RulerMarks';
import { EFFECT_MIME } from './EffectsPanel';
import { runCommand, useCommands } from '../services/commandBus';
import { getSelectedIds, getProjectDuration, useEditorStore } from '../store/editorStore';
import { clipEnd, editableIds, isClipLocked, rollingNeighbor } from '../engine/timelineOps';
import { resolveWorkerUrl } from '../services/workerClient';
import { formatTimecode, hasActiveEffects, type EditorTool, type GraphicOverlay, type TimelineClip, type Track } from '../types/project';
import { AudioMasterMeter } from './Scopes';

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

interface ContextMenuState {
  x: number;
  y: number;
  clip: TimelineClip;
}

interface Marquee {
  left: number;
  top: number;
  width: number;
  height: number;
}

const DRAG_THRESHOLD_PX = 3;

/** Alto normal de una pista; coincide con editor.css. */
const TRACK_HEIGHT = 52;

const TOOL_CURSORS: Partial<Record<EditorTool, string>> = {
  blade: 'crosshair',
  ripple: 'e-resize',
  rolling: 'col-resize',
  slip: 'ew-resize',
  slide: 'ew-resize',
  zoom: 'zoom-in',
};

/** Sigue el puntero hasta soltarlo; `onEnd` avisa si hubo arrastre o solo un clic. */
function trackDrag(e: ReactPointerEvent, onMove: (ev: PointerEvent) => void, onEnd: (moved: boolean) => void) {
  const { clientX, clientY } = e;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < DRAG_THRESHOLD_PX) return;
    moved = true;
    onMove(ev);
  };
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd(moved);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

interface DropIndicator {
  trackId: string;
  timeSec: number;
}

export function TimelinePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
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
  const setSelection = useEditorStore((s) => s.setSelection);
  const toggleClipSelection = useEditorStore((s) => s.toggleClipSelection);
  const selectClipsFrom = useEditorStore((s) => s.selectClipsFrom);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const addTrack = useEditorStore((s) => s.addTrack);
  const selectedCutId = useEditorStore((s) => s.selectedCutId);
  const setSelectedCutId = useEditorStore((s) => s.setSelectedCutId);
  const setCut = useEditorStore((s) => s.setCut);
  const moveTrack = useEditorStore((s) => s.moveTrack);
  const openSequence = useEditorStore((s) => s.openSequence);
  const nestSelection = useEditorStore((s) => s.nestSelection);
  const sequences = listSequences(project);
  const activeSequence = activeSequenceId(project);
  const setTargetTrack = useEditorStore((s) => s.setTargetTrack);
  const toggleTrackFlag = useEditorStore((s) => s.toggleTrackFlag);
  const insertClipRange = useEditorStore((s) => s.insertClipRange);
  const duplicateClips = useEditorStore((s) => s.duplicateClips);
  const copySelection = useEditorStore((s) => s.copySelection);
  const cutSelection = useEditorStore((s) => s.cutSelection);
  const setTrackHeight = useEditorStore((s) => s.setTrackHeight);
  const pasteAtPlayhead = useEditorStore((s) => s.pasteAtPlayhead);
  const hasClipboard = useEditorStore((s) => s.clipboard.length > 0);
  const shiftClipsFromTime = useEditorStore((s) => s.shiftClipsFromTime);
  const moveSelection = useEditorStore((s) => s.moveSelection);
  const trimClipStart = useEditorStore((s) => s.trimClipStart);
  const trimClipEnd = useEditorStore((s) => s.trimClipEnd);
  const rippleTrimClip = useEditorStore((s) => s.rippleTrimClip);
  const rollingTrimClip = useEditorStore((s) => s.rollingTrimClip);
  const slipClipBy = useEditorStore((s) => s.slipClipBy);
  const slideClipBy = useEditorStore((s) => s.slideClipBy);
  const toggleClipsEnabled = useEditorStore((s) => s.toggleClipsEnabled);
  const toggleLink = useEditorStore((s) => s.toggleLink);
  const pasteAttributes = useEditorStore((s) => s.pasteAttributes);
  const removeAttributes = useEditorStore((s) => s.removeAttributes);
  const renameTrack = useEditorStore((s) => s.renameTrack);
  const deleteTrack = useEditorStore((s) => s.deleteTrack);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [trackMenu, setTrackMenu] = useState<{ x: number; y: number; track: Track } | null>(null);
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
  const [effectTarget, setEffectTarget] = useState<string | null>(null);
  const applyCatalogEffect = useEditorStore((s) => s.applyCatalogEffect);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);
  const selectedIds = useMemo(
    () => getSelectedIds({ project, selectedClipId, selectedClipIds }),
    [project, selectedClipId, selectedClipIds]
  );

  useEffect(() => {
    if (!ctxMenu && !trackMenu) return;
    const close = () => {
      setCtxMenu(null);
      setTrackMenu(null);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [ctxMenu, trackMenu]);

  // Los gráficos que coinciden en el tiempo se reparten la altura de su pista para poder tomarlos todos.
  const overlayRows = useMemo(() => {
    const out = new Map<string, { top: string; bottom: string; height: string }>();
    for (const track of graphicTracks(project.tracks)) {
      const ends: number[] = [];
      const rows = new Map<string, number>();
      for (const ov of (project.overlays ?? []).filter((o) => o.trackId === track.id).sort((a, b) => a.startSec - b.startSec)) {
        const free = ends.findIndex((end) => end <= ov.startSec + 0.001);
        const row = free < 0 ? ends.length : free;
        ends[row] = ov.startSec + ov.durationSec;
        rows.set(ov.id, row);
      }
      if (ends.length < 2) continue;
      const share = 100 / ends.length;
      for (const [id, row] of rows) out.set(id, { top: `${row * share}%`, bottom: 'auto', height: `${share}%` });
    }
    return out;
  }, [project.overlays, project.tracks]);
  const maxOverlayEnd = (project.overlays ?? []).reduce((m, o) => Math.max(m, o.startSec + o.durationSec), 0);
  const totalSec = Math.max(30, Math.max(getProjectDuration(project.clips, project.subtitleCues), maxOverlayEnd) + 12);
  const laneWidthPx = Math.max(900, Math.round(totalSec * zoomPxPerSec));

  const ticks = useMemo(() => {
    const out: { sec: number; major: boolean }[] = [];
    const step =
      zoomPxPerSec >= 100 ? 0.5 : zoomPxPerSec >= 50 ? 1 : [2, 5, 10, 30, 60, 120, 300].find((s) => s * zoomPxPerSec >= 30) ?? 600;
    const majorEvery = step === 0.5 ? 2 : step * 5;
    for (let s = 0; s <= totalSec; s += step) {
      const sec = Math.round(s * 100) / 100;
      out.push({ sec, major: Math.abs(sec % majorEvery) < 0.001 });
    }
    return out;
  }, [totalSec, zoomPxPerSec]);

  // `clips` permite ajustar contra las posiciones originales durante un arrastre.
  const snapTime = (rawSec: number, ignoreIds: string[] = [], clips = project.clips): number => {
    if (!snapEnabled) return Math.max(0, rawSec);
    const thresholdSec = 10 / zoomPxPerSec;
    const targets = [0, playheadSec, ...(project.markers ?? []).map((m) => m.timeSec)];
    if (project.inSec != null) targets.push(project.inSec);
    if (project.outSec != null) targets.push(project.outSec);
    for (const c of clips) {
      if (ignoreIds.includes(c.id)) continue;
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
      setZoomPxPerSec(zoomPxPerSec * (e.deltaY < 0 ? 1.2 : 1 / 1.2));
    }
  };

  useCommands({
    'timeline.fit': () => {
      const scroll = scrollRef.current;
      if (!scroll) return;
      const end = Math.max(1, getProjectDuration(project.clips, project.subtitleCues), maxOverlayEnd);
      setZoomPxPerSec(((scroll.clientWidth - 112) * 0.96) / end);
      scroll.scrollLeft = 0;
    },
  });

  // Al acercar o alejar, el cabezal conserva su lugar en pantalla si estaba a la vista.
  const lastZoom = useRef(zoomPxPerSec);
  const pendingScroll = useRef<{ sec: number; screenX: number } | null>(null);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const before = lastZoom.current;
    lastZoom.current = zoomPxPerSec;
    if (!scroll || before === zoomPxPerSec) return;
    const anchor = pendingScroll.current;
    pendingScroll.current = null;
    if (anchor) {
      scroll.scrollLeft = anchor.sec * zoomPxPerSec - anchor.screenX;
      return;
    }
    const screenX = playheadSec * before - scroll.scrollLeft;
    if (screenX >= 0 && screenX <= scroll.clientWidth - 112) scroll.scrollLeft = playheadSec * zoomPxPerSec - screenX;
  }, [zoomPxPerSec]);

  /** Lupa (Z): acerca donde se hace clic; con Alt aleja. El punto queda bajo el puntero. */
  const zoomAt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const scroll = scrollRef.current;
    const ruler = rulerRef.current?.getBoundingClientRect();
    if (!scroll || !ruler) return;
    const sec = Math.max(0, (e.clientX - ruler.left) / zoomPxPerSec);
    const screenX = e.clientX - ruler.left - scroll.scrollLeft;
    pendingScroll.current = { sec, screenX };
    setZoomPxPerSec(zoomPxPerSec * (e.altKey ? 1 / 1.6 : 1.6));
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
    if ((track.kind !== 'video' && track.kind !== 'audio') || track.locked) return;
    if (!e.dataTransfer.types.includes('application/x-tlalne-asset')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const rect = e.currentTarget.getBoundingClientRect();
    const rawSec = Math.max(0, (e.clientX - rect.left) / zoomPxPerSec);
    setDropIndicator({ trackId: track.id, timeSec: snapTime(rawSec) });
  };

  const onLaneDrop = (e: DragEvent<HTMLDivElement>, track: Track) => {
    setDropIndicator(null);
    if ((track.kind !== 'video' && track.kind !== 'audio') || track.locked) return;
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
      addOverlayFromTemplate('text');
      setTool('select');
      return;
    }

    if (e.shiftKey && tool === 'select') {
      toggleClipSelection(clip.id);
      return;
    }

    const wasInGroup = selectedIds.length > 1 && selectedIds.includes(clip.id);
    if (tool === 'track-select' || tool === 'track-select-back') selectClipsFrom(clip.startSec, tool === 'track-select-back');
    else if (tool === 'select' && wasInGroup) setSelection(selectedIds, clip.id);
    else setSelectedClipId(clip.id);

    if (isClipLocked(project, clip)) {
      setStatusMessage('La pista está bloqueada: desbloquéala para editar sus clips');
      return;
    }

    const base = project;
    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = clip.startSec;
    const origEnd = clipEnd(clip);
    const secFrom = (ev: PointerEvent) => (ev.clientX - startX) / zoomPxPerSec;

    // Herramienta Seleccionar Pista Hacia Adelante (A): arrastra todos los clips desde este punto
    if (tool === 'track-select' && mode === 'move') {
      let delta = 0;
      trackDrag(e, (ev) => { delta = Math.round(secFrom(ev) * 100) / 100; }, () => {
        if (Math.abs(delta) >= 0.05) shiftClipsFromTime(origStart, delta);
      });
      return;
    }

    if (tool === 'slide') {
      trackDrag(e, (ev) => slideClipBy(clip.id, secFrom(ev), base), () => {});
      return;
    }

    if (tool === 'slip') {
      if (clip.kind === 'image' || clip.freezeFrameSec !== null) {
        setStatusMessage('Slip no aplica a imágenes ni cuadros congelados');
        return;
      }
      trackDrag(e, (ev) => slipClipBy(clip.id, secFrom(ev), base), () => {});
      return;
    }

    if (tool === 'ripple' || tool === 'rolling') {
      const rect = e.currentTarget.closest('.tl-clip')!.getBoundingClientRect();
      const edge = startX < rect.left + rect.width / 2 ? 'start' : 'end';
      const origEdge = edge === 'start' ? origStart : origEnd;
      const ignore = editableIds(base, [clip.id]);
      if (tool === 'rolling') {
        const neighbor = rollingNeighbor(base, clip.id, edge);
        if (!neighbor) {
          setStatusMessage('Rolling necesita dos clips pegados: arrastra el corte entre ambos');
          return;
        }
        ignore.push(...editableIds(base, [neighbor.id]));
      }
      const apply = tool === 'ripple' ? rippleTrimClip : rollingTrimClip;
      trackDrag(
        e,
        (ev) => apply(clip.id, edge, snapTime(origEdge + secFrom(ev), ignore, base.clips) - origEdge, base),
        () => {}
      );
      return;
    }

    if (tool === 'rate-stretch' && mode === 'trim-right') {
      const origSourceSpan = Math.max(0.1, clip.sourceOutSec - clip.sourceInSec);
      trackDrag(e, (ev) => {
        const targetDur = Math.max(0.2, origEnd - origStart + secFrom(ev));
        const speed = Math.min(4, Math.max(0.25, Math.round((origSourceSpan / targetDur) * 100) / 100));
        updateClipSpeed(clip.id, speed, { stopAtNeighbor: true, base });
      }, () => {});
      return;
    }

    if (mode !== 'move') {
      const ignore = editableIds(base, [clip.id]);
      trackDrag(e, (ev) => {
        if (mode === 'trim-left') trimClipStart(clip.id, snapTime(origStart + secFrom(ev), ignore, base.clips), base);
        else trimClipEnd(clip.id, snapTime(origEnd + secFrom(ev), ignore, base.clips), base);
      }, () => {});
      return;
    }

    const movingIds =
      tool === 'track-select-back'
        ? base.clips.filter((c) => c.startSec <= clip.startSec + 0.01 && !isClipLocked(base, c)).map((c) => c.id)
        : wasInGroup
          ? selectedIds
          : editableIds(base, [clip.id]);
    trackDrag(
      e,
      (ev) => {
        // Se ajusta al imán el borde del clip (inicio o final) que quede más cerca.
        const rawStart = origStart + secFrom(ev);
        const rawEnd = origEnd + secFrom(ev);
        const byStart = snapTime(rawStart, movingIds, base.clips) - rawStart;
        const byEnd = snapTime(rawEnd, movingIds, base.clips) - rawEnd;
        const snap = byStart === 0 || (byEnd !== 0 && Math.abs(byEnd) < Math.abs(byStart)) ? byEnd : byStart;
        const rows = Math.round((ev.clientY - startY) / 52);
        moveSelection(movingIds, secFrom(ev) + snap, rows, clip.kind, base);
      },
      (moved) => {
        // Un clic sin arrastre dentro del grupo deja seleccionado solo ese clip.
        if (!moved && wasInGroup) setSelectedClipId(clip.id);
      }
    );
  };

  const startMarquee = (e: ReactPointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current;
    if (tool !== 'select' || e.button !== 0 || !grid) return;
    const startX = e.clientX - grid.getBoundingClientRect().left;
    const startY = e.clientY - grid.getBoundingClientRect().top;
    const initial = e.shiftKey ? selectedIds : [];
    trackDrag(
      e,
      (ev) => {
        const origin = grid.getBoundingClientRect();
        const x = ev.clientX - origin.left;
        const y = ev.clientY - origin.top;
        const box = {
          left: Math.min(startX, x),
          top: Math.min(startY, y),
          width: Math.abs(x - startX),
          height: Math.abs(y - startY),
        };
        setMarquee(box);
        const hits = [...grid.querySelectorAll<HTMLElement>('[data-clip-id]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left - origin.left < box.left + box.width &&
            r.right - origin.left > box.left &&
            r.top - origin.top < box.top + box.height &&
            r.bottom - origin.top > box.top
          );
        });
        setSelection([...initial, ...hits.map((el) => el.dataset.clipId!)]);
      },
      () => setMarquee(null)
    );
  };

  const startOverlayTimelineDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    ov: GraphicOverlay,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => {
    if (tool === 'hand' || e.button !== 0) return;
    e.stopPropagation();
    setSelectedOverlayId(ov.id);
    const track = project.tracks.find((t) => t.id === ov.trackId);
    if (track?.locked) {
      setStatusMessage('La pista está bloqueada: desbloquéala para editar sus gráficos');
      return;
    }
    const end = ov.startSec + ov.durationSec;
    const ms = (v: number) => Math.round(v * 1000) / 1000;
    trackDrag(e, (ev) => {
      const dx = (ev.clientX - e.clientX) / zoomPxPerSec;
      if (mode === 'trim-left') {
        const startSec = ms(Math.min(end - 0.1, snapTime(ov.startSec + dx)));
        updateOverlay(ov.id, { startSec, durationSec: ms(end - startSec) });
      } else if (mode === 'trim-right') {
        updateOverlay(ov.id, { durationSec: ms(Math.max(0.1, snapTime(end + dx) - ov.startSec)) });
      } else {
        // Al pasar por otra pista de gráficos, cambia a ella.
        const lane = document.elementsFromPoint(ev.clientX, ev.clientY).map((el) => (el as HTMLElement).dataset?.lane).find(Boolean);
        const over = project.tracks.find((t) => t.id === lane && t.kind === 'graphic' && !t.locked);
        updateOverlay(ov.id, { startSec: ms(snapTime(ov.startSec + dx)), ...(over ? { trackId: over.id } : {}) });
      }
    }, () => undefined);
  };

  const renderTrackControls = (track: Track) => (
    <div className="tl-track-controls">
      {track.kind !== 'subtitle' && (
        <button
          type="button"
          className={`tl-mini-btn ${track.target ? 'active' : ''}`}
          title="Pista de destino: aquí caen Insertar, Sobrescribir y Pegar"
          aria-pressed={!!track.target}
          onClick={() => setTargetTrack(track.id)}
        >
          ▸
        </button>
      )}
      <button
        type="button"
        className={`tl-mini-btn ${track.locked ? 'active' : ''}`}
        title="Bloquear pista"
        onClick={() => toggleTrackFlag(track.id, 'locked')}
      >
        <img src="./brand/icons/candado.png" alt="Bloquear" className="dk-pixel-icon" width={11} height={11} />
      </button>
      {(track.kind === 'video' || track.kind === 'graphic') && (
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
          className={`tl-tool-btn ${tool === 'track-select-back' ? 'active' : ''}`}
          title="Seleccionar pista hacia atrás (Mayús+A): elige ese clip y todos los anteriores"
          onClick={() => setTool('track-select-back')}
        >
          ⇤|
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'ripple' ? 'active' : ''}`}
          title="Ripple (B): recorta un borde y desplaza lo que sigue, sin dejar hueco"
          onClick={() => setTool('ripple')}
        >
          ⇤
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'rolling' ? 'active' : ''}`}
          title="Rolling (N): mueve el corte entre dos clips pegados"
          onClick={() => setTool('rolling')}
        >
          ⇹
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
          className={`tl-tool-btn ${tool === 'slip' ? 'active' : ''}`}
          title="Slip (Y): cambia qué parte del material se ve, sin mover el clip"
          onClick={() => setTool('slip')}
        >
          ⇆
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'slide' ? 'active' : ''}`}
          title="Slide (U): mueve el clip entre sus vecinos, que se ajustan solos"
          onClick={() => setTool('slide')}
        >
          ⇋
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
          className={`tl-tool-btn ${tool === 'pen' ? 'active' : ''}`}
          title="Pluma (P): agrega keyframes en la línea de volumen u opacidad del clip"
          onClick={() => setTool('pen')}
        >
          ✒
        </button>
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'object-mask' ? 'active' : ''}`}
          title="Máscara de objeto: encierra algo en el monitor y la máscara lo sigue"
          onClick={() => setTool('object-mask')}
        >
          ◍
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
          className={`tl-tool-btn ${tool === 'zoom' ? 'active' : ''}`}
          title="Zoom (Z): clic para acercar la cronología, Alt+clic para alejar"
          onClick={() => setTool('zoom')}
        >
          ⌕
        </button>
        {([['rect', '▭', 'Rectángulo'], ['ellipse', '◯', 'Elipse'], ['polygon', '⬡', 'Polígono']] as const).map(([id, icon, label]) => (
          <button key={id} type="button" className={`tl-tool-btn ${tool === id ? 'active' : ''}`} title={`${label}: arrastra en el monitor para dibujarlo; con Mayús queda parejo`} onClick={() => setTool(id)}>
            {icon}
          </button>
        ))}
        <button
          type="button"
          className={`tl-tool-btn ${tool === 'text' ? 'active' : ''}`}
          title="Texto / Título Códice Pixel (T)"
          onClick={() => {
            addOverlayFromTemplate('text');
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
        {sequences.length > 1 && (
          <div className="tl-sequence-tabs" role="tablist" aria-label="Secuencias">
            {sequences.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={s.id === activeSequence} onClick={() => openSequence(s.id)}>
                {s.name}
              </button>
            ))}
          </div>
        )}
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
              onClick={() => unlinkClip(selectedIds)}
            >
              ⛓ Desvincular
            </button>
            <button type="button" className="tl-mini-btn" title="Cortar en el cabezal (Ctrl+K)" onClick={() => splitClipAtTime(playheadSec, selectedIds.length > 0 ? selectedIds : undefined)}>
              ✂ Cortar
            </button>
            <button
              type="button"
              className="tl-mini-btn"
              title="Crear cuadro congelado"
              disabled={!selectedClipId}
              onClick={() => selectedClipId && createFreezeFrameAtPlayhead(selectedClipId)}
            >
              ❄ Congelar
            </button>
            <button type="button" className="tl-mini-btn" onClick={() => addTrack('video')}>+V</button>
            <button type="button" className="tl-mini-btn" onClick={() => addTrack('audio')}>+A</button>
            <button type="button" className="tl-mini-btn" title="Agregar pista de gráficos" onClick={() => addTrack('graphic')}>+G</button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--gris)', fontSize: 10 }}>Zoom</span>
            <input
              type="range"
              title="Acercar (+), alejar (-) o ver todo (¡)"
              min={0}
              max={8.4}
              step={0.05}
              value={Math.log2(zoomPxPerSec)}
              onChange={(e) => setZoomPxPerSec(2 ** Number(e.target.value))}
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
          onPointerDownCapture={(e) => {
            if (tool !== 'zoom' || e.button !== 0) return;
            e.stopPropagation();
            zoomAt(e);
          }}
        >
          <div ref={gridRef} className="tl-timeline-grid" style={{ width: `${112 + laneWidthPx}px` }}>
            <div className="tl-ruler-corner">PISTAS</div>
            <div ref={rulerRef} className="tl-ruler" style={{ width: laneWidthPx }} onPointerDown={onRulerPointerDown}>
              {ticks.map((t) => (
                <div key={t.sec} className={`tl-tick ${t.major ? 'tl-tick--major' : ''}`} style={{ left: `${t.sec * zoomPxPerSec}px` }}>
                  {t.major && <span className="tl-tick-label">{t.sec}s</span>}
                </div>
              ))}
              <RulerMarks
                durationSec={getProjectDuration(project.clips, project.subtitleCues, project.overlays)}
                snap={(sec) => snapTime(sec)}
              />
            </div>

            {project.tracks.map((track) => {
              const clips = project.clips.filter((c) => c.trackId === track.id);
              const graphics = track.kind === 'graphic' ? (project.overlays ?? []).filter((o) => o.trackId === track.id) : [];
              const cues = track.kind === 'subtitle' ? project.subtitleCues.filter((s) => s.trackId === track.id) : [];

              return (
                <div key={track.id} style={{ display: 'contents' }}>
                  <div
                    className="tl-track-header"
                    style={{ height: track.height, overflow: 'hidden' }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setCtxMenu(null);
                      setTrackMenu({ x: e.clientX, y: e.clientY, track });
                    }}
                  >
                    <div className="tl-track-header-top">
                      {renaming === track.id ? (
                        <input
                          className="tl-select tl-track-rename"
                          autoFocus
                          aria-label="Nombre de la pista"
                          defaultValue={track.name}
                          onFocus={(e) => e.currentTarget.select()}
                          onBlur={(e) => {
                            renameTrack(track.id, e.target.value);
                            setRenaming(null);
                          }}
                          onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
                        />
                      ) : (
                        <span
                          className={`tl-track-name tl-track-name--${track.kind}`}
                          title="Doble clic para renombrar; clic derecho para más opciones"
                          onDoubleClick={() => setRenaming(track.id)}
                        >
                          {track.name}
                        </span>
                      )}
                      {track.kind === 'audio' && (
                        <img src="./brand/icons/musica.png" alt="" className="dk-pixel-icon" width={13} height={13} />
                      )}
                    </div>
                    {renderTrackControls(track)}
                    <div
                      className="tl-track-resize"
                      data-track-resize={track.id}
                      title="Arrastra para cambiar la altura; doble clic la restablece; con Mayús, todas las pistas"
                      onMouseDown={(e) => e.preventDefault()}
                      onDoubleClick={(e) => setTrackHeight(e.shiftKey ? null : track.id)}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const from = track.height ?? TRACK_HEIGHT;
                        const target = e.shiftKey ? null : track.id;
                        trackDrag(e, (ev) => setTrackHeight(target, from + ev.clientY - e.clientY), () => undefined);
                      }}
                    />
                  </div>

                  <div
                    className={`tl-track-lane ${tool === 'blade' ? 'tl-track-lane--blade' : ''} ${dropIndicator?.trackId === track.id ? 'tl-track-lane--drop' : ''}`}
                    data-lane={track.id}
                    style={{ width: laneWidthPx, height: track.height }}
                    onDragOver={(e) => onLaneDragOver(e, track)}
                    onDragLeave={() => setDropIndicator((cur) => (cur?.trackId === track.id ? null : cur))}
                    onDrop={(e) => onLaneDrop(e, track)}
                    onPointerDown={(e) => {
                      if (tool === 'hand') return;
                      if (e.target === e.currentTarget) {
                        if (!e.shiftKey) {
                          setSelectedClipId(null);
                          setSelectedOverlayId(null);
                        }
                        startMarquee(e);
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
                      const isSel = selectedIds.includes(clip.id);
                      return (
                        <div
                          key={clip.id}
                          data-clip-id={clip.id}
                          className={`tl-clip tl-clip--${clip.kind} ${isSel ? 'selected' : ''} ${effectTarget === clip.id ? 'tl-clip--drop' : ''} ${clip.disabled ? 'tl-clip--disabled' : ''}`}
                          onDragOver={(e) => {
                            if (!e.dataTransfer.types.includes(EFFECT_MIME)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setEffectTarget(clip.id);
                          }}
                          onDragLeave={() => setEffectTarget(null)}
                          onDrop={(e) => {
                            const effectId = e.dataTransfer.getData(EFFECT_MIME);
                            if (!effectId) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setEffectTarget(null);
                            const rect = e.currentTarget.getBoundingClientRect();
                            const ids = selectedIds.includes(clip.id) ? selectedIds : [clip.id];
                            if (!selectedIds.includes(clip.id)) setSelectedClipId(clip.id);
                            applyCatalogEffect(effectId, ids, e.clientX < rect.left + rect.width / 2 ? 'in' : 'out');
                          }}
                          style={{
                            ...(clip.labelColor ? { borderTopColor: clip.labelColor, backgroundColor: `color-mix(in srgb, ${clip.labelColor} 30%, var(--noche))` } : {}), left: `${left}px`, width: `${width}px`, cursor: TOOL_CURSORS[tool] }}
                          onPointerDown={(e) => startClipDrag(e, clip, 'move')}
                          onDoubleClick={() => asset?.sequenceId && openSequence(asset.sequenceId)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelection(selectedIds.includes(clip.id) ? selectedIds : [clip.id], clip.id);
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
                          {Object.entries(clip.keyframes ?? {})
                            .filter(([prop]) => prop !== (clip.kind === 'audio' ? 'volumeDb' : 'opacity'))
                            .flatMap(([, list]) => list)
                            .filter((kf) => kf && kf.timeSec >= 0 && kf.timeSec <= clip.durationSec)
                            .map((kf) => (
                              <span
                                key={kf!.id}
                                className="tl-clip-kf-diamond"
                                style={{ left: `${Math.min(100, Math.max(0, (kf!.timeSec / clip.durationSec) * 100))}%` }}
                                title={`Keyframe @ ${kf!.timeSec.toFixed(2)}s`}
                              />
                            ))}
                          {clip.kind === 'audio' && <WaveformSvg peaks={clipWaveform(clip, asset)} />}
                          {(tool === 'select' || tool === 'pen') && width > 30 && (
                            <ClipLine
                              clip={clip}
                              width={width}
                              height={(track.height ?? TRACK_HEIGHT) - 11}
                              pxPerSec={zoomPxPerSec}
                              pen={tool === 'pen'}
                              locked={track.locked}
                            />
                          )}
                          <div className="tl-trim-handle tl-trim-handle--right" onPointerDown={(e) => startClipDrag(e, clip, 'trim-right')} />
                        </div>
                      );
                    })}

                    {clips.map((clip) => {
                      const found = activeCut(clips, clip);
                      if (!found) return null;
                      const { before, after } = cutSpan(clip, found.right, found.cut);
                      const at = clipEnd(clip);
                      const resize = (e: ReactPointerEvent, side: -1 | 1) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        setSelectedCutId(clip.id);
                        const from = before + after;
                        // Centrada crece por los dos lados: el borde sigue al puntero.
                        const factor = found.cut.align === 'center' ? 2 : 1;
                        trackDrag(e, (ev) => setCut(clip.id, { durationSec: Math.max(0.1, Math.round((from + (side * factor * (ev.clientX - e.clientX)) / zoomPxPerSec) * 100) / 100) }), () => undefined);
                      };
                      return (
                        <div
                          key={`cut_${clip.id}`}
                          data-cut={clip.id}
                          className={`tl-cut ${selectedCutId === clip.id ? 'selected' : ''}`}
                          title="Transición: clic para editarla, arrastra sus bordes para cambiar la duración, Supr la quita"
                          style={{ left: (at - before) * zoomPxPerSec, width: Math.max(10, (before + after) * zoomPxPerSec) }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedCutId(clip.id);
                          }}
                        >
                          <div className="tl-cut-edge" style={{ left: 0 }} onPointerDown={(e) => resize(e, -1)} />
                          <div className="tl-cut-edge" style={{ right: 0 }} onPointerDown={(e) => resize(e, 1)} />
                        </div>
                      );
                    })}

                    {graphics.map((ov) => (
                      <div
                        key={ov.id}
                        title={ov.title}
                        className={`tl-clip tl-clip--image ${selectedOverlayId === ov.id ? 'selected' : ''}`}
                        style={{
                          left: `${ov.startSec * zoomPxPerSec}px`,
                          width: `${Math.max(28, ov.durationSec * zoomPxPerSec)}px`,
                          borderTopColor: ov.accentColor,
                          ...overlayRows.get(ov.id),
                        }}
                        data-overlay-id={ov.id}
                        onPointerDown={(e) => startOverlayTimelineDrag(e, ov, 'move')}
                      >
                        <div className="tl-trim-handle tl-trim-handle--left" onPointerDown={(e) => startOverlayTimelineDrag(e, ov, 'trim-left')} />
                        <span className="tl-clip-label">{ov.title}</span>
                        <div
                          className="tl-trim-handle tl-trim-handle--right"
                          onPointerDown={(e) => startOverlayTimelineDrag(e, ov, 'trim-right')}
                        />
                      </div>
                    ))}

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

            {marquee && <div className="tl-marquee" style={marquee} />}
            <div className="tl-playhead" style={{ left: `${112 + playheadSec * zoomPxPerSec}px` }} />
          </div>
        </div>
      </div>

      {/* Medidor Stereo Master dB vertical (exacto a la derecha de la cronología en Premiere Pro 2027) */}
      <AudioMasterMeter />

      {trackMenu && (
        <div className="tl-ctx-menu" style={{ left: trackMenu.x, top: Math.min(trackMenu.y, window.innerHeight - 150) }}>
          <button type="button" onClick={() => setRenaming(trackMenu.track.id)}>Cambiar nombre</button>
          <button type="button" onClick={() => addTrack(trackMenu.track.kind)}>Agregar pista</button>
          {(trackMenu.track.kind === 'video' || trackMenu.track.kind === 'graphic') && (
            <>
              <button type="button" onClick={() => moveTrack(trackMenu.track.id, 1)}>Subir pista</button>
              <button type="button" onClick={() => moveTrack(trackMenu.track.id, -1)}>Bajar pista</button>
            </>
          )}
          <button type="button" className="danger" onClick={() => deleteTrack(trackMenu.track.id)}>Eliminar pista</button>
        </div>
      )}

      {ctxMenu && (
        <div
          className="tl-ctx-menu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 210), top: Math.min(ctxMenu.y, window.innerHeight - 500) }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={() => { splitClipAtTime(playheadSec, selectedIds); setCtxMenu(null); }}>
            Dividir en el cabezal (Ctrl+K)
          </button>
          <button type="button" disabled={!ctxMenu.clip.linkedClipId && selectedIds.length !== 2} onClick={() => { toggleLink(selectedIds); setCtxMenu(null); }}>
            {ctxMenu.clip.linkedClipId ? 'Desvincular (Ctrl+L)' : 'Vincular (Ctrl+L)'}
          </button>
          <button type="button" onClick={() => { toggleClipsEnabled(selectedIds); setCtxMenu(null); }}>
            {ctxMenu.clip.disabled ? 'Habilitar (Mayús+E)' : 'Deshabilitar (Mayús+E)'}
          </button>
          {ctxMenu.clip.kind !== 'image' && (
            <button type="button" onClick={() => { runCommand('clip.speed'); setCtxMenu(null); }}>
              Velocidad/duración… (Ctrl+R)
            </button>
          )}
          {ctxMenu.clip.kind !== 'audio' && (
            <>
              <button type="button" onClick={() => { applyCatalogEffect('fit-frame', selectedIds); setCtxMenu(null); }}>
                Ajustar a fotograma
              </button>
              <button type="button" onClick={() => { applyCatalogEffect('fill-frame', selectedIds); setCtxMenu(null); }}>
                Rellenar marco
              </button>
            </>
          )}
          <hr />
          <button type="button" onClick={() => { nestSelection(); setCtxMenu(null); }}>
            Anidar
          </button>
          <button type="button" onClick={() => { duplicateClips(selectedIds); setCtxMenu(null); }}>
            Duplicar
          </button>
          <button type="button" onClick={() => { cutSelection(); setCtxMenu(null); }}>
            Cortar (Ctrl+X)
          </button>
          <button type="button" onClick={() => { copySelection(); setCtxMenu(null); }}>
            Copiar (Ctrl+C)
          </button>
          <button type="button" disabled={!hasClipboard} onClick={() => { pasteAtPlayhead(); setCtxMenu(null); }}>
            Pegar en el cabezal (Ctrl+V)
          </button>
          <button type="button" disabled={!hasClipboard} onClick={() => { pasteAttributes(); setCtxMenu(null); }}>
            Pegar atributos (Ctrl+Alt+V)
          </button>
          <button type="button" onClick={() => { removeAttributes(selectedIds); setCtxMenu(null); }}>
            Eliminar atributos
          </button>
          <hr />
          {ctxMenu.clip.kind !== 'image' && (
            <button type="button" onClick={() => { toggleClipReverse(ctxMenu.clip.id); setCtxMenu(null); }}>
              {ctxMenu.clip.reversed ? 'Quitar reversa' : 'Activar reversa'}
            </button>
          )}
          {ctxMenu.clip.kind === 'video' && (
            <button type="button" onClick={() => { createFreezeFrameAtPlayhead(ctxMenu.clip.id); setCtxMenu(null); }}>
              Congelar cuadro
            </button>
          )}
          <hr />
          <button type="button" onClick={() => { deleteClip(selectedIds); setCtxMenu(null); }}>
            Eliminar (Del)
          </button>
          <button type="button" className="danger" onClick={() => { rippleDeleteClip(selectedIds); setCtxMenu(null); }}>
            Borrado Ripple (Shift+Del)
          </button>
        </div>
      )}
    </section>
  );
}
