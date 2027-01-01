import { useEffect, useState } from 'react';
import { activeAudioEffects } from '../engine/shaders';
import { measureAudio, type LoudnessReading } from '../services/workerClient';
import { useEditorStore } from '../store/editorStore';

function Radar({ levels }: { levels: number[] }) {
  const point = (radius: number, angle: number) => [Math.sin(angle) * radius, -Math.cos(angle) * radius].join(',');
  const step = Math.PI * 2 / levels.length;
  return (
    <svg width="208" height="208" viewBox="-105 -105 210 210" role="img" aria-label="Sonoridad momentánea en sentido horario">
      {levels.map((db, i) => {
        const r = Math.min(100, Math.max(0, (db + 50) * 2));
        return <path key={i} fill={db > -14 ? '#ffbb71' : '#28b7bc'}
          d={`M0,0 L${point(r, i * step)} A${r},${r} 0 0 1 ${point(r, (i + 1) * step)} Z`} />;
      })}
      {[20, 40, 54, 80, 100].map(r => <circle key={r} r={r} fill="none" stroke={r === 54 ? '#fff' : '#ffffff40'} />)}
      <line y2="-101" stroke="white" />
    </svg>
  );
}

export function LoudnessModal() {
  const meter = useEditorStore(s => s.meter);
  const clip = useEditorStore(s => meter && s.project.clips.find(c => c.id === meter.clipId));
  const asset = useEditorStore(s => clip && s.project.assets.find(a => a.id === clip.assetId));
  const [reading, setReading] = useState<LoudnessReading | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setReading(null);
    setError('');
    if (!clip || !asset) return;
    const controller = new AbortController();
    measureAudio({ assetId: asset.id, sourcePath: asset.sourcePath ?? '', startSec: clip.sourceInSec,
      endSec: clip.sourceOutSec, effects: activeAudioEffects(clip) }, controller.signal)
      .then(data => { if (!controller.signal.aborted) setReading(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [clip, asset]);
  if (!meter || !clip) return null;
  const close = () => useEditorStore.setState({ meter: null });
  const title = meter.radar ? 'Loudness Radar' : 'Medidor de volumen';
  return (
    <div className="tl-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close(); }}>
      <div className="tl-modal" style={{ width: 'min(420px, 94vw)', textAlign: 'center' }}>
        <span className="dk-tab dk-tab--cian">{title}</span>
        <p>{clip.name} · {(clip.sourceOutSec - clip.sourceInSec).toFixed(2)} s</p>
        {!asset || error ? <p role="alert">{error || 'Medio sin conexión'}</p> : !reading
          ? <p role="status">Midiendo sonoridad…</p> : <>
            {meter.radar && reading.history.length > 1 && <>
              <Radar levels={reading.history} />
              <p>Inicio arriba · Sentido horario · Anillo blanco a −23 LUFS</p>
            </>}
            <strong style={{ color: 'var(--cian)', fontSize: 24 }}>{reading.integrated ?? '—'} LUFS</strong>
            <p>Rango {reading.range ?? '—'} LU · Pico real {reading.peak ?? '−∞'} dBTP</p>
            <p>Tramo de origen con efectos, antes de volumen, velocidad y fundidos de la línea de tiempo.</p>
          </>}
        <button type="button" className="tl-mini-btn" autoFocus onClick={close}>Cerrar</button>
      </div>
    </div>
  );
}
