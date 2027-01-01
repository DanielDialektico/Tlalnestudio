import { useEditorStore } from '../store/editorStore';
import { LABEL_COLORS, formatTimecode, type MediaAsset, type TimelineClip } from '../types/project';

/** Propiedades > Información: nombre, etiqueta de color y datos del medio. */
export function ClipInfo({ clip, asset }: { clip: TimelineClip; asset: MediaAsset | null }) {
  const updateClipInfo = useEditorStore((s) => s.updateClipInfo);
  const fps = useEditorStore((s) => s.project.settings.fps);
  const row = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="tl-info-row">
        <span>{label}</span>
        <span title={value}>{value}</span>
      </div>
    ) : null;
  return (
    <div className="tl-section">
      <h3 className="tl-section-title">Clip</h3>
      <label className="tl-field">
        <span>Nombre</span>
        <input className="tl-select" style={{ gridColumn: 'span 2' }} value={clip.name} onChange={(e) => updateClipInfo(clip.id, { name: e.target.value })} />
      </label>
      <div className="tl-field">
        <span>Etiqueta</span>
        <div style={{ gridColumn: 'span 2', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          <button type="button" className="tl-label-swatch" aria-label="Sin etiqueta" title="Sin etiqueta" aria-pressed={!clip.labelColor} onClick={() => updateClipInfo(clip.id, { labelColor: undefined })}>
            ∅
          </button>
          {LABEL_COLORS.map(([name, color]) => (
            <button key={color} type="button" className="tl-label-swatch" style={{ background: color }} aria-label={`Etiqueta ${name}`} title={name} aria-pressed={clip.labelColor === color} onClick={() => updateClipInfo(clip.id, { labelColor: color })} />
          ))}
        </div>
      </div>
      {row('Inicio', formatTimecode(clip.startSec, fps))}
      {row('Duración', formatTimecode(clip.durationSec, fps))}
      {row('Entrada', clip.kind === 'image' ? null : formatTimecode(clip.sourceInSec, fps))}
      {row('Salida', clip.kind === 'image' ? null : formatTimecode(clip.sourceOutSec, fps))}
      {row('Velocidad', clip.kind === 'image' ? null : `${Math.round(clip.speed * 100)} %${clip.reversed ? ', invertida' : ''}`)}
      {asset && (
        <>
          <h3 className="tl-section-title" style={{ marginTop: 10 }}>Origen</h3>
          {row('Archivo', asset.name)}
          {row('Ubicación', asset.sourcePath)}
          {row('Tamaño', asset.width && asset.height ? `${asset.width} × ${asset.height}` : null)}
          {row('Fotogramas', asset.fps && asset.kind !== 'image' ? `${Number(asset.fps.toFixed(3))} fps` : null)}
          {row('Duración', asset.kind === 'image' ? null : formatTimecode(asset.durationSec, fps))}
          {row('Vídeo', asset.codecVideo)}
          {row('Audio', asset.codecAudio)}
        </>
      )}
    </div>
  );
}
