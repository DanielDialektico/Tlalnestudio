import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clipOps } from '../engine/effectOps';
import { localPoint, posePoint, type Point, type Pose, type Size } from '../engine/monitorTransform';
import { previewObjectMask, type ObjectRegion } from '../services/workerClient';
import { trackSelection, useTracking } from '../services/objectTracking';
import { useEditorStore } from '../store/editorStore';
import type { TimelineClip } from '../types/project';

interface ObjectMaskToolProps {
  clip: TimelineClip;
  /** Instante del medio original que se ve en el monitor. */
  sourceSec: number;
  pose: Pose;
  media: Size;
  frame: Size;
  toStage: (p: Point) => Point;
  fromClient: (e: { clientX: number; clientY: number }) => Point;
}

/** Herramienta Máscara de objeto: se encierra algo en la imagen, se revisa la selección y se sigue por todo el clip. */
export function ObjectMaskTool({ clip, sourceSec, pose, media, frame, toStage, fromClient }: ObjectMaskToolProps) {
  const setTool = useEditorStore((s) => s.setTool);
  const [draft, setDraft] = useState<ObjectRegion | null>(null);
  const [regions, setRegions] = useState<ObjectRegion[]>([]);
  const [seed, setSeed] = useState(sourceSec);
  const [invert, setInvert] = useState(false);
  const [featherPx, setFeather] = useState(0);
  const [choke, setChoke] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const progress = useTracking((s) => s[clip.id]);
  const running = progress !== undefined;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  // La imagen puede estar volteada por un efecto; la selección se guarda sobre el original.
  const ops = clipOps(clip, 0);
  const flipped = (type: 'flipH' | 'flipV') => ops.filter((op) => op.type === type && !op.maskShape).length % 2 === 1;
  const flip = { x: flipped('flipH'), y: flipped('flipV') };

  const fraction = (e: { clientX: number; clientY: number }): Point => {
    const p = localPoint(pose, frame, fromClient(e));
    const at = { x: Math.min(1, Math.max(0, p.x / media.width + 0.5)), y: Math.min(1, Math.max(0, p.y / media.height + 0.5)) };
    return { x: flip.x ? 1 - at.x : at.x, y: flip.y ? 1 - at.y : at.y };
  };
  const corner = (x: number, y: number): Point =>
    toStage(posePoint(pose, media, frame, (flip.x ? 1 - x : x) * 2 - 1, (flip.y ? 1 - y : y) * 2 - 1));

  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!regions.some((r) => r.add)) {
      setBusy(false);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    setBusy(true);
    const timer = window.setTimeout(() => {
      previewObjectMask({ assetId: clip.assetId, regions, timeSec: seed, invert, featherPx, choke })
      .then((u) => {
        url = u;
        if (cancelled) URL.revokeObjectURL(u);
        else setPreview(u);
      })
      .catch((err: Error) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setBusy(false));
    }, 120);
    return () => {
      window.clearTimeout(timer);
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [regions, seed, invert, clip.assetId, featherPx, choke]);

  const onDown = (e: ReactPointerEvent<SVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (running) return;
    const from = fraction(e);
    const add = !e.altKey;
    const extend = (e.shiftKey || e.altKey) && (clip.kind === 'image' || Math.abs(seed - sourceSec) < 1e-4);
    if (!add && (!extend || !regions.length)) return setError('Primero selecciona el objeto en este fotograma.');
    if (extend && regions.length >= 32) return setError('Máximo de 32 recuadros. Empieza otra selección.');
    let region: ObjectRegion | null = null;
    const onMove = (ev: PointerEvent) => {
      const to = fraction(ev);
      region = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y), add };
      setDraft(region);
    };
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      stop.current = null;
      setDraft(null);
    };
    const onUp = () => {
      end();
      if (!region || region.w < 0.01 || region.h < 0.01) return;
      const next = region;
      setSeed(sourceSec);
      setRegions((list) => (extend ? [...list, next] : [next]));
    };
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
  };

  const create = () => {
    setError(null);
    useEditorStore.getState().setSelectedClipId(clip.id);
    trackSelection(clip, { regions, timeSec: seed, invert, featherPx, choke })
      .catch((err: Error) => setError(err.message));
  };

  const [o, u, v] = [corner(0, 0), corner(1, 0), corner(0, 1)];
  const matrix = `matrix(${(u.x - o.x) / 100},${(u.y - o.y) / 100},${(v.x - o.x) / 100},${(v.y - o.y) / 100},${o.x},${o.y})`;
  const outline = draft && [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => corner(draft.x + draft.w * a, draft.y + draft.h * b)).map((p) => `${p.x},${p.y}`).join(' ');
  const sameFrame = clip.kind === 'image' || Math.abs(seed - sourceSec) < 1e-4;
  const shown = preview && sameFrame;

  return (
    <>
      {shown && <div className="tl-object-tint" data-object-preview style={{ transform: matrix, maskImage: `url(${preview})`, WebkitMaskImage: `url(${preview})` }} />}
      <svg className="tl-transform-box" aria-label="Máscara de objeto">
        <rect width="100%" height="100%" fill="transparent" style={{ pointerEvents: 'all', cursor: running ? 'progress' : 'crosshair' }} data-object-canvas onPointerDown={onDown} />
        {outline && <polygon points={outline} className="tl-mask-outline" style={draft.add ? undefined : { stroke: 'var(--rojo)' }} />}
      </svg>
      <div className="tl-object-bar" onPointerDown={(e) => e.stopPropagation()}>
        {error ? (
          <span role="alert" style={{ color: 'var(--rojo)' }}>{error}</span>
        ) : running ? (
          <span>Siguiendo el objeto · {Math.round(progress * 100)} %</span>
        ) : regions.length && !sameFrame ? (
          <span>Vuelve al fotograma elegido o selecciona de nuevo</span>
        ) : busy ? (
          <span>Buscando el objeto…</span>
        ) : regions.length === 0 ? (
          <span>Arrastra un recuadro alrededor del objeto</span>
        ) : (
          <span title="Mayús y arrastrar suma otra parte; Alt y arrastrar la quita">Mayús suma, Alt quita</span>
        )}
        {regions.length > 0 && !running && (
          <>
            <label>Suavizar <input type="range" min={0} max={20} value={featherPx} onChange={(e) => setFeather(e.target.valueAsNumber)} /> {featherPx} px</label>
            <label>Expansión <input type="range" min={-1} max={1} step={0.05} value={choke} onChange={(e) => setChoke(e.target.valueAsNumber)} /> {Math.round(choke * 100)} %</label>
            <label>
              <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} /> Invertir
            </label>
            <button type="button" className="tl-mini-btn" onClick={() => { setRegions([]); setError(null); }}>Empezar de nuevo</button>
            <button type="button" className="dk-btn-primary" disabled={busy || !shown} onClick={create}>{clip.kind === 'image' ? 'Crear máscara' : 'Crear y seguir'}</button>
          </>
        )}
        {!running && <button type="button" className="tl-mini-btn" onClick={() => setTool('select')}>Cancelar</button>}
      </div>
    </>
  );
}
