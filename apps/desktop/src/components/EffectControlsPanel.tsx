import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { effectDefaults } from '../engine/effectOps';
import { CLIP_EFFECTS, type ClipPatch } from '../engine/effects/clipEffects';
import {
  addEffect,
  duplicateEffect,
  effectValues,
  moveEffect,
  removeCrop,
  removeEffect,
  removeMask,
  resetEffect,
  setEffectParams,
  toggleEffect,
  toggleParamAnimation,
  trackAt,
  withStack,
  type TrackPath,
} from '../engine/effects/stack';
import { MASK_PARAMS, isAnimatable, stackEffect, type StackParam } from '../engine/effects/stackEffects';
import { evaluateClipStateAtTime, isUniformScale } from '../engine/keyframes';
import { MASK_DEFAULTS } from '../engine/maskShape';
import { MAX_SCALE } from '../engine/monitorTransform';
import { useEditorStore } from '../store/editorStore';
import {
  DEFAULT_TRANSFORM,
  formatTimecode,
  type BlendMode,
  BLEND_MODES,
  type EasingType,
  type EffectEntry,
  type Keyframe,
  type KeyframeableProp,
  type TimelineClip,
} from '../types/project';
import { ScrubValue } from './ScrubValue';
import { StabilizeControl } from './StabilizeControl';

interface Row {
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: number;
  decimals?: number;
  suffix?: string;
}
interface PropRow extends Row {
  prop: KeyframeableProp;
  reset: number;
}

const MOTION: PropRow[] = [
  { prop: 'x', label: 'Posición X', min: -20000, max: 20000, step: 1, suffix: 'px', reset: 0 },
  { prop: 'y', label: 'Posición Y', min: -20000, max: 20000, step: 1, suffix: 'px', reset: 0 },
  { prop: 'scale', label: 'Escala', min: 1, max: MAX_SCALE * 100, step: 0.5, unit: 100, decimals: 1, suffix: '%', reset: DEFAULT_TRANSFORM.scale },
];
const SCALE_Y: PropRow = { prop: 'scaleY', label: 'Altura de escala', min: 1, max: MAX_SCALE * 100, step: 0.5, unit: 100, decimals: 1, suffix: '%', reset: 1 };
const MOTION_END: PropRow[] = [
  { prop: 'rotation', label: 'Rotación', min: -20000, max: 20000, step: 0.5, decimals: 1, suffix: '°', reset: 0 },
  { prop: 'anchorX', label: 'Punto de anclaje X', min: -20000, max: 20000, step: 1, decimals: 1, suffix: 'px', reset: 0 },
  { prop: 'anchorY', label: 'Punto de anclaje Y', min: -20000, max: 20000, step: 1, decimals: 1, suffix: 'px', reset: 0 },
];
const CROP: PropRow[] = ([['cropLeft', 'Izquierda'], ['cropTop', 'Superior'], ['cropRight', 'Derecha'], ['cropBottom', 'Inferior']] as const).map(([prop, label]) => ({
  prop, label, min: 0, max: 100, step: 0.5, decimals: 1, suffix: '%', reset: 0,
}));
const OPACITY: PropRow = { prop: 'opacity', label: 'Opacidad', min: 0, max: 100, step: 0.5, unit: 100, decimals: 1, suffix: '%', reset: 1 };
const VOLUME: PropRow = { prop: 'volumeDb', label: 'Nivel', min: -60, max: 12, step: 0.1, decimals: 1, suffix: 'dB', reset: 0 };

const MASK_SHAPES = [
  ['ellipse', '◯', 'elipse'],
  ['rect', '▭', 'rectángulo'],
  ['path', '✒', 'pluma'],
] as const;

const EASINGS: { value: EasingType; label: string }[] = [
  { value: 'linear', label: 'Lineal' },
  { value: 'ease-in-out', label: 'Entrada y salida lentas' },
  { value: 'ease-in', label: 'Salida lenta' },
  { value: 'ease-out', label: 'Entrada lenta' },
  { value: 'hold', label: 'Mantener' },
  { value: 'cubic-bezier', label: 'Bézier' },
];

interface Selected {
  clipId: string;
  path: TrackPath;
  id: string;
}

/** Controles de efectos: propiedades del clip a la izquierda y su línea de tiempo de keyframes a la derecha. */
export function EffectControlsPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const setValue = useEditorStore((s) => s.setTransformAtPlayhead);
  const toggleAnimation = useEditorStore((s) => s.toggleAnimation);
  const setClipKeyframe = useEditorStore((s) => s.setClipKeyframe);
  const updateKeyframe = useEditorStore((s) => s.updateKeyframe);
  const removeClipKeyframe = useEditorStore((s) => s.removeClipKeyframe);
  const patchClipEffects = useEditorStore((s) => s.patchClipEffects);
  const updateClipMatting = useEditorStore((s) => s.updateClipMatting);
  const updateClipEffects = useEditorStore((s) => s.updateClipEffects);
  const setUniformScale = useEditorStore((s) => s.setUniformScale);
  const editEffects = useEditorStore((s) => s.editEffects);
  const activeMask = useEditorStore((s) => s.activeMask);
  const setActiveMask = useEditorStore((s) => s.setActiveMask);
  const [dragged, setDragged] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const laneRef = useRef<HTMLDivElement | null>(null);

  const clip = project.clips.find((c) => c.id === selectedClipId);
  if (!clip) {
    return (
      <section className="tl-effect-controls">
        <p className="tl-fxc-empty">Selecciona un clip en la cronología o en el monitor para ver sus controles.</p>
      </section>
    );
  }
  // Un video vinculado muestra también su audio, como en Premiere.
  const partner = project.clips.find((c) => c.id === clip.linkedClipId);
  const group = [clip, partner].filter((c): c is TimelineClip => Boolean(c)).sort((a) => (a.kind === 'audio' ? 1 : -1));
  const local = Math.min(clip.durationSec, Math.max(0, playheadSec - clip.startSec));
  const pos = (sec: number) => `${(Math.min(clip.durationSec, Math.max(0, sec)) / clip.durationSec) * 100}%`;
  const halfFrame = 0.5 / (project.settings.fps || 30);

  const secAt = (clientX: number) => {
    const rect = laneRef.current!.getBoundingClientRect();
    return Math.min(clip.durationSec, Math.max(0, ((clientX - rect.left) / rect.width) * clip.durationSec));
  };
  const drag = (move: (ev: PointerEvent) => void) => {
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };
  const scrub = (e: ReactPointerEvent) => {
    const go = (x: number) => setPlayheadSec(clip.startSec + secAt(x));
    go(e.clientX);
    drag((ev) => go(ev.clientX));
  };
  const startKeyframeDrag = (e: ReactPointerEvent, owner: TimelineClip, path: TrackPath, k: Keyframe) => {
    e.stopPropagation();
    setSelected({ clipId: owner.id, path, id: k.id });
    const fromX = e.clientX;
    let moved = false;
    drag((ev) => {
      if (!moved && Math.abs(ev.clientX - fromX) < 3) return;
      moved = true;
      updateKeyframe(owner.id, path, k.id, { timeSec: secAt(ev.clientX) });
    });
  };

  const section = (key: string, title: string, rows: () => ReactNode, extra?: ReactNode) => (
    <div key={key} className="tl-fxc-section">
      <div className="tl-fxc-row tl-fxc-row--title">
        <div className="tl-fxc-cell">
          <button
            type="button"
            className="tl-fxc-toggle"
            aria-expanded={!closed.has(key)}
            onClick={() =>
              setClosed((cur) => {
                const next = new Set(cur);
                if (!next.delete(key)) next.add(key);
                return next;
              })
            }
          >
            {closed.has(key) ? '▸' : '▾'} {title}
          </button>
          {extra}
        </div>
        <div className="tl-fxc-lane" />
      </div>
      {!closed.has(key) && rows()}
    </div>
  );

  /** Fila con cronómetro, valor y keyframes. Sin `toggle`, el parámetro no se puede animar. */
  const trackRow = (owner: TimelineClip, path: TrackPath, row: Row, value: number, set: (v: number) => void, toggle?: () => void, reset?: number) => {
    const unit = row.unit ?? 1;
    const track = [...trackAt(owner, path)].sort((a, b) => a.timeSec - b.timeSec);
    const here = track.find((k) => Math.abs(k.timeSec - local) <= halfFrame);
    const prev = track.filter((k) => k.timeSec < local - halfFrame).pop();
    const next = track.find((k) => k.timeSec > local + halfFrame);
    const animated = track.length > 0;
    return (
      <div key={path} className="tl-fxc-row">
        <div className="tl-fxc-cell">
          {toggle ? <button
            type="button"
            className={`tl-fxc-icon ${animated ? 'active' : ''}`}
            aria-label={`${animated ? 'Quitar' : 'Activar'} animación de ${row.label}`}
            title={animated ? 'Quitar la animación: borra sus keyframes y conserva el valor actual' : 'Activar animación: crea un keyframe en el cabezal'}
            onClick={toggle}
          >
            ⏱
          </button> : <span className="tl-fxc-icon" />}
          <span className="tl-fxc-label">{row.label}</span>
          <ScrubValue
            label={row.label}
            value={value * unit}
            min={row.min}
            max={row.max}
            step={row.step}
            decimals={row.decimals}
            suffix={row.suffix}
            onChange={(v) => set(v / unit)}
          />
          <span className="tl-fxc-nav">
            {animated && (
              <>
                <button type="button" className="tl-fxc-icon" disabled={!prev} aria-label="Keyframe anterior" onClick={() => prev && setPlayheadSec(clip.startSec + prev.timeSec)}>
                  ◂
                </button>
                <button
                  type="button"
                  className={`tl-fxc-icon ${here ? 'active' : ''}`}
                  aria-label={here ? 'Quitar keyframe' : 'Agregar keyframe'}
                  onClick={() => (here ? removeClipKeyframe(owner.id, path, here.id) : set(value))}
                >
                  ◆
                </button>
                <button type="button" className="tl-fxc-icon" disabled={!next} aria-label="Keyframe siguiente" onClick={() => next && setPlayheadSec(clip.startSec + next.timeSec)}>
                  ▸
                </button>
              </>
            )}
          </span>
          {reset !== undefined && (
            <button type="button" className="tl-fxc-icon" title="Restablecer" aria-label={`Restablecer ${row.label}`} onClick={() => set(reset)}>
              ↺
            </button>
          )}
        </div>
        <div className="tl-fxc-lane">
          {track.map((k) => (
            <button
              key={k.id}
              type="button"
              className={`tl-fxc-kf ${selected?.id === k.id ? 'selected' : ''} ${k.easing === 'hold' ? 'hold' : ''}`}
              style={{ left: pos(k.timeSec) }}
              aria-label={`Keyframe de ${row.label} en ${k.timeSec.toFixed(2)} s`}
              title={`${k.timeSec.toFixed(2)} s · ${Number((k.value * unit).toFixed(2))}${row.suffix ?? ''}`}
              onPointerDown={(e) => startKeyframeDrag(e, owner, path, k)}
              onDoubleClick={() => setPlayheadSec(clip.startSec + k.timeSec)}
              onKeyDown={(e) => {
                if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                e.stopPropagation();
                removeClipKeyframe(owner.id, path, k.id);
              }}
            />
          ))}
        </div>
      </div>
    );
  };

  const propRow = (owner: TimelineClip, row: PropRow) =>
    trackRow(
      owner,
      row.prop,
      row,
      evaluateClipStateAtTime(owner, local)[row.prop],
      (v) => setValue(owner.id, { [row.prop]: v }),
      () => toggleAnimation(owner.id, row.prop),
      row.reset
    );

  /** Fila sin keyframes: un control cualquiera. */
  const plainRow = (key: string, label: string, control: ReactNode) => (
    <div key={key} className="tl-fxc-row">
      <label className="tl-fxc-cell">
        <span className="tl-fxc-icon" />
        <span className="tl-fxc-label">{label}</span>
        {control}
      </label>
      <div className="tl-fxc-lane" />
    </div>
  );

  const paramRow = (owner: TimelineClip, entry: EffectEntry, p: StackParam) => {
    const value = effectValues(entry, local)[p.key];
    const set = (v: number | string | boolean) => editEffects(owner.id, (c, at, makeId) => setEffectParams(c, entry.id, { [p.key]: v }, at, makeId));
    if (p.kind === 'number') {
      const toggle = isAnimatable(entry.type, p)
        ? () => editEffects(owner.id, (c, at, makeId) => toggleParamAnimation(c, entry.id, p.key, at, makeId))
        : undefined;
      return trackRow(owner, `${entry.id}/${p.key}`, { ...p, min: p.min * (p.unit ?? 1), max: p.max * (p.unit ?? 1), step: p.step * (p.unit ?? 1) }, Number(value), set, toggle);
    }
    if (p.kind === 'color') return plainRow(p.key, p.label, <input type="color" value={String(value)} onChange={(e) => set(e.target.value)} />);
    if (p.kind === 'toggle') return plainRow(p.key, p.label, <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} />);
    const options: [string, string][] =
      p.kind === 'track'
        ? [['', 'Ninguna'], ...project.tracks.filter((t) => (t.kind === 'video' || t.kind === 'graphic') && t.id !== owner.trackId).map((t): [string, string] => [t.id, t.name])]
        : p.options;
    return plainRow(
      p.key,
      p.label,
      <select className="tl-select" value={String(value)} onChange={(e) => set(typeof value === 'number' ? Number(e.target.value) : e.target.value)}>
        {options.map(([id, label]) => (
          <option key={id} value={id}>{label}</option>
        ))}
      </select>
    );
  };

  const startMask = (owner: TimelineClip, effectId: string | null, shape: string) => {
    let target: string | null = null;
    // La pluma empieza sin puntos: se dibujan en el monitor.
    const params = { ...MASK_DEFAULTS, maskShape: shape, ...(shape === 'path' ? { maskX: 50, maskY: 50, maskW: 100, maskH: 100 } : {}) };
    editEffects(
      owner.id,
      (c, at, makeId) => {
        if (effectId) {
          target = effectId;
          return setEffectParams(c, effectId, params, at, makeId);
        }
        const next = addEffect(c, 'mask', params, makeId);
        target = next.effectStack?.[next.effectStack.length - 1].id ?? null;
        return next;
      },
      shape === 'path' ? 'Haz clic en el Monitor de Programa para poner puntos; cierra la forma en el primero' : 'Ajusta la máscara en el Monitor de Programa'
    );
    if (target) setActiveMask({ clipId: owner.id, effectId: target });
  };
  const maskButtons = (owner: TimelineClip, effectId: string | null, name: string) => (
    <div key="mask-new" className="tl-fxc-row">
      <div className="tl-fxc-cell">
        <span className="tl-fxc-icon" />
        {MASK_SHAPES.map(([shape, icon, label]) => (
          <button key={shape} type="button" className="tl-fxc-icon" title={`Crear máscara de ${label}`} aria-label={`Crear máscara de ${label} en ${name}`} onClick={() => startMask(owner, effectId, shape)}>
            {icon}
          </button>
        ))}
      </div>
      <div className="tl-fxc-lane" />
    </div>
  );
  const maskRows = (owner: TimelineClip, entry: EffectEntry) => {
    const editing = activeMask?.effectId === entry.id && activeMask.clipId === owner.id;
    const shape = String(entry.params.maskShape);
    return (
      <div key="mask">
        <div className="tl-fxc-row">
          <div className="tl-fxc-cell">
            <button type="button" className={`tl-fxc-toggle ${editing ? 'active' : ''}`} aria-pressed={editing} title="Editar la forma en el Monitor de Programa" onClick={() => setActiveMask(editing ? null : { clipId: owner.id, effectId: entry.id })}>
              {MASK_SHAPES.find(([s]) => s === shape)?.[1]} Máscara{editing ? ' (editando)' : ''}
            </button>
            {entry.type !== 'mask' && (
              <button type="button" className="tl-fxc-icon" style={{ marginLeft: 'auto' }} title="Quitar máscara" aria-label="Quitar máscara" onClick={() => editEffects(owner.id, (c) => removeMask(c, entry.id))}>
                ✕
              </button>
            )}
          </div>
          <div className="tl-fxc-lane" />
        </div>
        {MASK_PARAMS.filter((p) => p.key !== 'maskRadius' || shape === 'rect').map((p) => paramRow(owner, entry, p))}
      </div>
    );
  };

  const stackSections = (owner: TimelineClip) => {
    const stack = withStack(owner).effectStack;
    return stack.map((entry, index) => {
      const def = stackEffect(entry.type);
      if (!def) return null;
      return (
        <div
          key={entry.id}
          className={`tl-fxc-effect ${entry.enabled ? '' : 'off'} ${dragged && dragged !== entry.id ? 'droppable' : ''}`}
          onDragOver={(e) => dragged && e.preventDefault()}
          onDrop={(e) => {
            if (!dragged) return;
            e.preventDefault();
            editEffects(owner.id, (c) => moveEffect(c, dragged, index));
            setDragged(null);
          }}
        >
          {section(
            entry.id,
            def.name,
            () => (
              <>
                {owner.kind !== 'audio' && entry.type !== 'mask' && entry.type !== 'trackMatte' && !entry.params.maskShape && maskButtons(owner, entry.id, def.name)}
                {entry.params.maskShape && maskRows(owner, entry)}
                {entry.type === 'stabilize' && plainRow('analysis', 'Estabilización', <StabilizeControl clip={owner} entry={entry} />)}
                {def.params.filter((p) => entry.type !== 'stabilize' || ['strength', 'margin'].includes(p.key)).map((p) => paramRow(owner, entry, p))}
              </>
            ),
            <span className="tl-fxc-actions">
              <button type="button" className={`tl-fxc-icon tl-fxc-fx ${entry.enabled ? 'active' : ''}`} aria-pressed={entry.enabled} title={entry.enabled ? 'Desactivar efecto' : 'Activar efecto'} aria-label={`${entry.enabled ? 'Desactivar' : 'Activar'} ${def.name}`} onClick={() => editEffects(owner.id, (c) => toggleEffect(c, entry.id))}>
                fx
              </button>
              <span
                className="tl-fxc-icon"
                draggable
                role="img"
                aria-label={`Arrastrar ${def.name} para cambiar el orden`}
                title="Arrastra para cambiar el orden"
                style={{ cursor: 'grab' }}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', def.name);
                  setDragged(entry.id);
                }}
                onDragEnd={() => setDragged(null)}
              >
                ⠿
              </span>
              <button type="button" className="tl-fxc-icon" disabled={index === 0} title="Subir" aria-label={`Subir ${def.name}`} onClick={() => editEffects(owner.id, (c) => moveEffect(c, entry.id, index - 1))}>
                ▴
              </button>
              <button type="button" className="tl-fxc-icon" disabled={index === stack.length - 1} title="Bajar" aria-label={`Bajar ${def.name}`} onClick={() => editEffects(owner.id, (c) => moveEffect(c, entry.id, index + 1))}>
                ▾
              </button>
              <button type="button" className="tl-fxc-icon" title="Duplicar efecto" aria-label={`Duplicar ${def.name}`} onClick={() => editEffects(owner.id, (c, _at, makeId) => duplicateEffect(c, entry.id, makeId))}>
                ⧉
              </button>
              <button type="button" className="tl-fxc-icon" title="Restablecer efecto" aria-label={`Restablecer ${def.name}`} onClick={() => editEffects(owner.id, (c) => resetEffect(c, entry.id, { ...effectDefaults(def.type) }))}>
                ↺
              </button>
              <button type="button" className="tl-fxc-icon" title="Quitar efecto" aria-label={`Quitar ${def.name}`} onClick={() => editEffects(owner.id, (c) => removeEffect(c, entry.id))}>
                ✕
              </button>
            </span>
          )}
        </div>
      );
    });
  };
  const hasCrop = (owner: TimelineClip) => CROP.some((r) => trackAt(owner, r.prop).length > 0 || evaluateClipStateAtTime(owner, local)[r.prop] > 0);

  const effectSections = (owner: TimelineClip) =>
    CLIP_EFFECTS.filter((def) => def.isActive(owner)).map((def) => {
      const change = (patch: ClipPatch) => patchClipEffects(owner.id, patch);
      return section(
        def.id,
        def.name,
        () => (
          <>
            {def.params.map((p) => {
              const unit = p.unit ?? 1;
              return (
                <div key={p.key} className="tl-fxc-row">
                  <div className="tl-fxc-cell">
                    <span className="tl-fxc-icon" />
                    <span className="tl-fxc-label">{p.label}</span>
                    <ScrubValue
                      label={p.label}
                      value={p.get(owner) * unit}
                      min={p.min * unit}
                      max={p.max * unit}
                      step={p.step * unit}
                      decimals={p.decimals}
                      suffix={p.suffix}
                      onChange={(v) => change(p.set(v / unit, owner))}
                    />
                  </div>
                  <div className="tl-fxc-lane" />
                </div>
              );
            })}
          </>
        ),
        <span style={{ marginLeft: 'auto', display: 'flex' }}>
          <button type="button" className="tl-fxc-icon" title="Restablecer efecto" aria-label={`Restablecer ${def.name}`} onClick={() => change(def.apply)}>
            ↺
          </button>
          <button type="button" className="tl-fxc-icon" title="Quitar efecto" aria-label={`Quitar ${def.name}`} onClick={() => change(def.remove)}>
            ✕
          </button>
        </span>
      );
    });

  const chosenOwner = group.find((c) => c.id === selected?.clipId);
  const chosen = selected && chosenOwner && trackAt(chosenOwner, selected.path).find((k) => k.id === selected.id);

  return (
    <section className="tl-effect-controls">
      <div className="tl-fxc-row tl-fxc-head">
        <div className="tl-fxc-cell">
          <strong className="tl-fxc-name">{clip.name}</strong>
        </div>
        <div ref={laneRef} className="tl-fxc-lane tl-fxc-ruler" onPointerDown={scrub} aria-label="Tiempo del clip">
          <span>{formatTimecode(clip.startSec, project.settings.fps)}</span>
          <span>{formatTimecode(clip.startSec + clip.durationSec, project.settings.fps)}</span>
        </div>
      </div>
      <div className="tl-fxc-body dk-scrollbar">
        {group.map((owner) =>
          owner.kind === 'audio' ? (
            <div key={owner.id}>
              <div className="tl-fxc-group">Audio</div>
              {section('volume', 'Volumen', () => propRow(owner, VOLUME))}
              {effectSections(owner)}
              {stackSections(owner)}
            </div>
          ) : (
            <div key={owner.id}>
              <div className="tl-fxc-group">Vídeo</div>
              {section('motion', 'Movimiento', () => (
                <>
                  {MOTION.map((row) => propRow(owner, row.prop === 'scale' && !isUniformScale(owner) ? { ...row, label: 'Ancho de escala' } : row))}
                  {!isUniformScale(owner) && propRow(owner, SCALE_Y)}
                  {plainRow('uniform', 'Escala uniforme', <input type="checkbox" checked={isUniformScale(owner)} onChange={(e) => setUniformScale(owner.id, e.target.checked)} />)}
                  {MOTION_END.map((row) => propRow(owner, row))}
                </>
              ))}
              {section('opacity', 'Opacidad', () => (
                <>
                  {maskButtons(owner, null, 'Opacidad')}
                  {owner.matting?.alphaUrl &&
                    plainRow('object', 'Recorte u objeto', (
                      <>
                        <input type="checkbox" aria-label="Activar recorte u objeto" checked={owner.matting.enabled} onChange={(e) => updateClipMatting(owner.id, { enabled: e.target.checked })} />
                        <button type="button" className="tl-fxc-icon" aria-label="Quitar recorte u objeto" title="Quitar" onClick={() => updateClipMatting(owner.id, { enabled: false, matteId: null, alphaUrl: null, previewUrl: null })}>✕</button>
                      </>
                    ))}
                  {propRow(owner, OPACITY)}
                  <div className="tl-fxc-row">
                    <label className="tl-fxc-cell">
                      <span className="tl-fxc-icon" />
                      <span className="tl-fxc-label">Modo de fusión</span>
                      <select
                        className="tl-select"
                        value={owner.effects.blendMode}
                        onChange={(e) => updateClipEffects(owner.id, { blendMode: e.target.value as BlendMode })}
                      >
                        {BLEND_MODES.map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                    </label>
                    <div className="tl-fxc-lane" />
                  </div>
                </>
              ))}
              {hasCrop(owner) && section('crop', 'Recortar', () => CROP.map((row) => propRow(owner, row)), (
                <span className="tl-fxc-actions">
                  <button type="button" className="tl-fxc-icon" title="Quitar efecto" aria-label="Quitar Recortar" onClick={() => editEffects(owner.id, removeCrop)}>
                    ✕
                  </button>
                </span>
              ))}
              {owner.effects.blurPx > 0 && section('layer-blur', 'Desenfoque de la capa', () =>
                plainRow('blurPx', 'Desenfoque', <ScrubValue label="Desenfoque de la capa" value={owner.effects.blurPx} min={0} max={30} step={0.1} decimals={1} suffix="px" onChange={(blurPx) => updateClipEffects(owner.id, { blurPx })} />)
              )}
              {stackSections(owner)}
            </div>
          )
        )}
        <p className="tl-fxc-hint">Arrastra efectos desde el panel Efectos (Mayús+7) hasta el clip.</p>
        <div className="tl-fxc-playhead-area" aria-hidden="true">
          <div className="tl-fxc-playhead" style={{ left: pos(local) }} />
        </div>
      </div>
      <div className="tl-fxc-foot">
        <span className="dk-timecode">{formatTimecode(playheadSec, project.settings.fps)}</span>
        {chosen && selected && chosenOwner && (
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            Interpolación
            <select
              className="tl-select"
              value={chosen.easing}
              onChange={(e) =>
                setClipKeyframe(chosenOwner.id, selected.path, chosen.timeSec, chosen.value, e.target.value as EasingType, chosen.bezier)
              }
            >
              {EASINGS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
        )}
      </div>
    </section>
  );
}
