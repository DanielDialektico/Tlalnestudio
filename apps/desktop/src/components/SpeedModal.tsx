import { useState } from 'react';
import { useCommands } from '../services/commandBus';
import { useEditorStore } from '../store/editorStore';

const parse = (text: string) => Number(text.replace(',', '.'));

/** Velocidad/duración (Ctrl+R). Velocidad y duración están ligadas: al escribir una cambia la otra. */
export function SpeedModal() {
  const [clipId, setClipId] = useState<string | null>(null);
  const [percent, setPercent] = useState('100');
  const [duration, setDuration] = useState('');
  const [reversed, setReversed] = useState(false);
  const [ripple, setRipple] = useState(true);
  const clip = useEditorStore((s) => s.project.clips.find((c) => c.id === clipId));

  useCommands({
    'clip.speed': () => {
      const { project, selectedClipId, setStatusMessage } = useEditorStore.getState();
      const target = project.clips.find((c) => c.id === selectedClipId);
      if (!target || target.kind === 'image' || target.freezeFrameSec !== null) {
        setStatusMessage('Selecciona un clip de video o audio para cambiar su velocidad');
        return;
      }
      setClipId(target.id);
      setPercent(String(Math.round(target.speed * 1000) / 10));
      setDuration(target.durationSec.toFixed(2));
      setReversed(target.reversed);
    },
  });

  if (!clip) return null;
  const span = clip.sourceOutSec - clip.sourceInSec;
  const speed = parse(percent) / 100;
  const valid = speed >= 0.25 && speed <= 8;

  const accept = () => {
    if (!valid) return;
    const store = useEditorStore.getState();
    // Velocidad y reversa se deshacen juntas.
    store.beginGesture();
    if (Math.abs(speed - clip.speed) > 0.0005) store.updateClipSpeed(clip.id, speed, { stopAtNeighbor: !ripple });
    if (reversed !== clip.reversed) store.toggleClipReverse(clip.id);
    store.endGesture();
    setClipId(null);
  };

  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Velocidad y duración">
      <form
        className="tl-modal"
        style={{ width: 'min(380px, 94vw)' }}
        onSubmit={(e) => {
          e.preventDefault();
          accept();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setClipId(null);
          e.stopPropagation();
        }}
      >
        <span className="dk-tab dk-tab--cian">Velocidad/duración</span>
        <label className="tl-field" style={{ marginTop: 14 }}>
          <span>Velocidad</span>
          <input
            className="tl-select"
            autoFocus
            inputMode="decimal"
            value={percent}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setPercent(e.target.value);
              const next = parse(e.target.value) / 100;
              if (next > 0) setDuration((span / next).toFixed(2));
            }}
          />
          <span className="tl-field-val">%</span>
        </label>
        <label className="tl-field">
          <span>Duración</span>
          <input
            className="tl-select"
            inputMode="decimal"
            value={duration}
            onChange={(e) => {
              setDuration(e.target.value);
              const next = parse(e.target.value);
              if (next > 0) setPercent(String(Math.round((span / next) * 1000) / 10));
            }}
          />
          <span className="tl-field-val">s</span>
        </label>
        <label className="tl-check">
          <input type="checkbox" checked={reversed} onChange={(e) => setReversed(e.target.checked)} /> Velocidad inversa
        </label>
        <label className="tl-check">
          <input type="checkbox" checked={ripple} onChange={(e) => setRipple(e.target.checked)} /> Desplazar los clips que siguen
        </label>
        {!valid && <p style={{ color: 'var(--oro)', fontSize: 12 }}>La velocidad debe estar entre 25 y 800 %.</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" className="dk-btn-ghost" onClick={() => setClipId(null)}>Cancelar</button>
          <button type="submit" className="dk-btn-primary" disabled={!valid}>Aceptar</button>
        </div>
      </form>
    </div>
  );
}
