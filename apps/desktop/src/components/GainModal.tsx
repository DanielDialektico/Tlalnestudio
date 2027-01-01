import { useState } from 'react';
import { clipPeakDb } from '../engine/audioGain';
import { useCommands } from '../services/commandBus';
import { getSelectedIds, useEditorStore } from '../store/editorStore';

type GainMode = 'set' | 'adjust' | 'max' | 'each';
const MODES: [GainMode, string, string][] = [
  ['set', 'Establecer volumen en', '0'],
  ['adjust', 'Ajustar ganancia en', '3'],
  ['max', 'Normalizar pico máximo en', '-1'],
  ['each', 'Normalizar todos los picos en', '-1'],
];

/** Ganancia de audio (G), con las cuatro opciones de Premiere. */
export function GainModal() {
  const [ids, setIds] = useState<string[]>([]);
  const [mode, setMode] = useState<GainMode>('adjust');
  const [db, setDb] = useState('0');
  const project = useEditorStore((s) => s.project);
  const clips = project.clips.filter((c) => ids.includes(c.id));

  useCommands({
    'clip.gain': () => {
      const state = useEditorStore.getState();
      const picked = getSelectedIds(state);
      const own = state.project.clips.filter((c) => picked.includes(c.id));
      const linked = new Set(own.map((c) => c.linkedClipId));
      const audio = state.project.clips.filter((c) => c.kind === 'audio' && (picked.includes(c.id) || linked.has(c.id)));
      if (audio.length === 0) state.setStatusMessage('Selecciona un clip con audio para cambiar su ganancia');
      setIds(audio.map((c) => c.id));
      setMode('adjust');
      setDb('0');
    },
  });

  if (clips.length === 0) return null;
  const peaks = clips.map((c) => clipPeakDb(c, project.assets.find((a) => a.id === c.assetId)));
  const known = peaks.filter((p): p is number => p !== null);
  const loudest = known.length ? Math.max(...known) : null;
  const value = Number(db.replace(',', '.'));
  const valid = db.trim() !== '' && Number.isFinite(value);

  const accept = () => {
    if (!valid) return;
    const changes = clips.flatMap((c, i) => {
      const now = c.audio.volumeDb;
      const peak = mode === 'each' ? peaks[i] : loudest;
      if (mode === 'set') return [{ id: c.id, deltaDb: value - now }];
      if (mode === 'adjust') return [{ id: c.id, deltaDb: value }];
      return peak === null ? [] : [{ id: c.id, deltaDb: value - peak - now }];
    });
    useEditorStore.getState().applyGain(changes);
    setIds([]);
  };

  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Ganancia de audio">
      <form
        className="tl-modal"
        style={{ width: 'min(400px, 94vw)' }}
        onSubmit={(e) => {
          e.preventDefault();
          accept();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setIds([]);
          e.stopPropagation();
        }}
      >
        <span className="dk-tab dk-tab--cian">Ganancia de audio</span>
        <div style={{ margin: '14px 0 8px' }}>
          {MODES.map(([id, label, initial]) => (
            <label key={id} className="tl-check">
              <input
                type="radio"
                name="gain-mode"
                checked={mode === id}
                disabled={(id === 'max' || id === 'each') && loudest === null}
                onChange={() => {
                  setMode(id);
                  setDb(initial);
                }}
              />{' '}
              {label}
            </label>
          ))}
        </div>
        <label className="tl-field">
          <span>Valor</span>
          <input className="tl-select" autoFocus inputMode="decimal" value={db} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDb(e.target.value)} />
          <span className="tl-field-val">dB</span>
        </label>
        <p style={{ color: 'var(--gris)', fontSize: 12 }}>
          {loudest === null ? 'Aún no hay forma de onda para medir el pico.' : `Pico original: ${loudest.toFixed(1)} dB`} · El volumen va de −60 a +12 dB.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" className="dk-btn-ghost" onClick={() => setIds([])}>Cancelar</button>
          <button type="submit" className="dk-btn-primary" disabled={!valid}>Aceptar</button>
        </div>
      </form>
    </div>
  );
}
