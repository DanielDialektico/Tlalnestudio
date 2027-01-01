import { EFFECT_CATALOG, LEGACY_TRANSITIONS } from '../engine/effects/catalog';
import { SHADER_TRANSITIONS } from '../engine/shaders';
import type { ClipTransition, VideoTransitionType } from '../types/project';
import { ScrubValue } from './ScrubValue';
import { useEditorStore } from '../store/editorStore';

export function TransitionDuration({ seconds, audio = false, onChange, maxSeconds = 5 }: {
  seconds: number; audio?: boolean; onChange: (value: number) => void; maxSeconds?: number;
}) {
  const fps = useEditorStore(s => s.project.settings.fps) || 30;
  const unit = audio ? 1 : fps;
  const value = audio ? seconds : Math.round(seconds * fps);
  const max = audio ? maxSeconds : Math.max(1, Math.floor(maxSeconds * fps));
  return (
    <label className="tl-field" title={audio ? 'Duración en segundos' : `${seconds.toFixed(3)} s a ${fps} fps`}>
      <span>Duración</span>
      <input type="range" min={audio ? 0.05 : 1} max={max} step={audio ? 0.05 : 1}
        value={value} onChange={e => onChange(Number(e.target.value) / unit)} />
      <span className="tl-field-val">{audio ? `${value.toFixed(2)} s` : `${value} fot.`}</span>
    </label>
  );
}

const FOLDERS = new Map<string, [string, string][]>();
for (const { action, folder, name } of EFFECT_CATALOG) {
  if (action.type !== 'transition') continue;
  FOLDERS.set(folder, [...(FOLDERS.get(folder) ?? []), [action.transition, name]]);
}
const GROUPS = [...FOLDERS].sort(([a], [b]) => a.localeCompare(b, 'es'));

/** Lista de transiciones de video, agrupadas como en el panel Efectos. */
export function TransitionSelect({ value, label, none, onChange }: { value: VideoTransitionType; label: string; none?: boolean; onChange: (type: VideoTransitionType) => void }) {
  return (
    <select className="tl-select" style={{ gridColumn: 'span 2' }} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {none && <option value="none">Ninguna</option>}
      {LEGACY_TRANSITIONS[value] && <option value={value}>{LEGACY_TRANSITIONS[value]}</option>}
      {GROUPS.map(([folder, items]) => (
        <optgroup key={folder} label={folder}>
          {items.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** Ajustes propios de la transición elegida. */
export function TransitionParams({ transition, onChange }: { transition: ClipTransition; onChange: (params: ClipTransition['params']) => void }) {
  const def = SHADER_TRANSITIONS.get(transition.type);
  if (!def?.params.length) return null;
  const values = { ...def.defaults, ...transition.params };
  const set = (key: string, value: number | string | boolean) => onChange({ ...transition.params, [key]: value });
  return (
    <>
      {def.params.map((p) => {
        const value = values[p.key];
        const unit = p.kind === 'number' ? p.unit ?? 1 : 1;
        return (
          <label key={p.key} className="tl-field">
            <span>{p.label}</span>
            <span style={{ gridColumn: 'span 2', display: 'flex' }}>
              {p.kind === 'number' && (
                <ScrubValue label={p.label} value={Number(value) * unit} min={p.min * unit} max={p.max * unit} step={p.step * unit} decimals={p.decimals} suffix={p.suffix} onChange={(v) => set(p.key, v / unit)} />
              )}
              {p.kind === 'color' && <input type="color" value={String(value)} onChange={(e) => set(p.key, e.target.value)} />}
              {p.kind === 'toggle' && <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(p.key, e.target.checked)} />}
              {p.kind === 'select' && (
                <select className="tl-select" style={{ flex: 1 }} value={String(value)} onChange={(e) => set(p.key, Number(e.target.value))}>
                  {p.options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
            </span>
          </label>
        );
      })}
      <button type="button" className="tl-mini-btn" onClick={() => onChange(undefined)}>Restablecer transición</button>
    </>
  );
}
