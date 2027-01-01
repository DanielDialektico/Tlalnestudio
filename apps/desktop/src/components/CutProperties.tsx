import type { AudioFadeCurve, CutTransition, TimelineClip } from '../types/project';
import { missingMedia } from '../engine/cutTransitions';
import { EFFECT_CATALOG } from '../engine/effects/catalog';
import { useEditorStore } from '../store/editorStore';
import { TransitionDuration, TransitionParams, TransitionSelect } from './TransitionFields';

const ALIGN: [CutTransition['align'], string][] = [
  ['center', 'Centrar en el corte'],
  ['start', 'Empezar en el corte'],
  ['end', 'Terminar en el corte'],
];

/** Propiedades de la transición seleccionada entre dos clips. */
export function CutProperties({ left, right, cut }: { left: TimelineClip; right: TimelineClip; cut: CutTransition }) {
  const assets = useEditorStore((s) => s.project.assets);
  const setCut = useEditorStore((s) => s.setCut);
  const audio = left.kind === 'audio';
  const missing = missingMedia(left, right, cut, assets);
  return (
    <div className="tl-section" data-cut-properties>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 className="tl-section-title">Transición en el corte</h3>
        <button type="button" className="tl-mini-btn" onClick={() => setCut(left.id, null)}>Eliminar</button>
      </div>
      <p style={{ fontSize: 12, color: 'var(--gris)' }}>{left.name} → {right.name}</p>
      <label className="tl-field">
        <span>Tipo</span>
        {audio ? (
          <select className="tl-select" style={{ gridColumn: 'span 2' }} value={cut.curve ?? 'qsin'} onChange={(e) => setCut(left.id, { curve: e.target.value as AudioFadeCurve })}>
            {EFFECT_CATALOG.flatMap((i) => (i.action.type === 'fade' ? [<option key={i.id} value={i.action.curve}>{i.name}</option>] : []))}
          </select>
        ) : (
          <TransitionSelect label="Tipo de transición" value={cut.type} onChange={(type) => setCut(left.id, { type, params: undefined })} />
        )}
      </label>
      <TransitionDuration seconds={cut.durationSec} audio={audio} onChange={durationSec => setCut(left.id, { durationSec })} />
      <label className="tl-field">
        <span>Alineación</span>
        <select className="tl-select" style={{ gridColumn: 'span 2' }} value={cut.align} onChange={(e) => setCut(left.id, { align: e.target.value as CutTransition['align'] })}>
          {ALIGN.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {!audio && <TransitionParams transition={cut} onChange={(params) => setCut(left.id, { params })} />}
      {missing > 0.02 && (
        <div className="tl-note-box">
          {audio
            ? `Faltan ${missing.toFixed(2)} s de audio más allá del corte: el cruce será más corto.`
            : cut.type === 'dip-to-black' ? null : `Faltan ${missing.toFixed(2)} s de video más allá del corte: se repite el fotograma del borde.`}
        </div>
      )}
    </div>
  );
}
