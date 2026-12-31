import { useState } from 'react';
import { useEditorStore } from '../store/editorStore';
import { requestMattingContract, requestSubtitleContract, type WorkerHealth } from '../services/workerClient';

type InspectorTab = 'effects' | 'subtitles' | 'matting';

interface InspectorPanelProps {
  health: WorkerHealth | null;
}

export function InspectorPanel({ health }: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('effects');
  const [aiNote, setAiNote] = useState<{ message: string; installCommand?: string } | null>(null);
  const [mattingMode, setMattingMode] = useState<'fast_rvm' | 'quality_birefnet'>('fast_rvm');
  const [featherPx, setFeatherPx] = useState(2);
  const [choke, setChoke] = useState(0);

  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);
  const updateClipColor = useEditorStore((s) => s.updateClipColor);
  const updateClipAudio = useEditorStore((s) => s.updateClipAudio);
  const updateClipSpeed = useEditorStore((s) => s.updateClipSpeed);
  const unlinkClip = useEditorStore((s) => s.unlinkClip);
  const addSubtitleCue = useEditorStore((s) => s.addSubtitleCue);
  const updateSubtitleCue = useEditorStore((s) => s.updateSubtitleCue);
  const deleteSubtitleCue = useEditorStore((s) => s.deleteSubtitleCue);

  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;

  const handleTranscribeClick = async () => {
    const assetId = clip?.assetId ?? project.assets[0]?.id;
    if (!assetId) {
      setAiNote({ message: 'Importa primero un video o audio en el panel Medios.' });
      return;
    }
    if (!health) {
      setAiNote({
        message: 'Conecta el worker local para ejecutar faster-whisper (Fase 4).',
        installCommand: '.\\scripts\\dev.ps1',
      });
      return;
    }
    const res = await requestSubtitleContract(assetId);
    setAiNote({ message: res.message, installCommand: res.installCommand });
  };

  const handleMattingClick = async () => {
    const assetId = clip?.assetId ?? project.assets[0]?.id;
    if (!assetId) {
      setAiNote({ message: 'Selecciona primero un clip de video.' });
      return;
    }
    if (!health) {
      setAiNote({
        message: 'Conecta el worker local para ejecutar RobustVideoMatting / BiRefNet (Fase 5).',
        installCommand: '.\\scripts\\dev.ps1',
      });
      return;
    }
    const res = await requestMattingContract(assetId, mattingMode, featherPx, choke);
    setAiNote({ message: res.message, installCommand: res.installCommand });
  };

  return (
    <aside className="tl-panel">
      <div className="tl-tabs-row" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'effects'}
          className={`tl-tab-btn ${tab === 'effects' ? 'active' : ''}`}
          onClick={() => setTab('effects')}
        >
          Efectos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'subtitles'}
          className={`tl-tab-btn ai ${tab === 'subtitles' ? 'active' : ''}`}
          onClick={() => setTab('subtitles')}
        >
          Subtítulos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'matting'}
          className={`tl-tab-btn ai ${tab === 'matting' ? 'active' : ''}`}
          onClick={() => setTab('matting')}
        >
          IA Fondo
        </button>
      </div>

      <div className="tl-panel-body dk-scrollbar">
        {tab === 'effects' && (
          <>
            {!clip ? (
              <p style={{ color: 'var(--gris)' }}>Selecciona un clip en el timeline para ajustar sus controles.</p>
            ) : (
              <>
                <div className="tl-section">
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{clip.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--gris)', marginBottom: 8 }}>
                    {clip.startSec.toFixed(2)}s · dur {clip.durationSec.toFixed(2)}s
                    {clip.linkedClipId ? ' · Vinculado' : ' · Independiente'}
                  </div>
                  {clip.linkedClipId && (
                    <button type="button" className="dk-btn-ghost" onClick={() => unlinkClip(clip.id)}>
                      Desvincular audio/video (Ctrl+L)
                    </button>
                  )}
                </div>

                {clip.kind !== 'audio' && (
                  <>
                    <div className="tl-section">
                      <h3 className="tl-section-title">Movimiento</h3>
                      <label className="tl-field">
                        <span>Posición X</span>
                        <input
                          type="range"
                          min={-600}
                          max={600}
                          step={1}
                          value={clip.transform.x}
                          onChange={(e) => updateClipTransform(clip.id, { x: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.transform.x}px</span>
                      </label>
                      <label className="tl-field">
                        <span>Posición Y</span>
                        <input
                          type="range"
                          min={-600}
                          max={600}
                          step={1}
                          value={clip.transform.y}
                          onChange={(e) => updateClipTransform(clip.id, { y: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.transform.y}px</span>
                      </label>
                      <label className="tl-field">
                        <span>Escala</span>
                        <input
                          type="range"
                          min={0.1}
                          max={3}
                          step={0.05}
                          value={clip.transform.scale}
                          onChange={(e) => updateClipTransform(clip.id, { scale: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{Math.round(clip.transform.scale * 100)}%</span>
                      </label>
                      <label className="tl-field">
                        <span>Opacidad</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.02}
                          value={clip.transform.opacity}
                          onChange={(e) => updateClipTransform(clip.id, { opacity: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{Math.round(clip.transform.opacity * 100)}%</span>
                      </label>
                      <label className="tl-field">
                        <span>Rotación</span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={1}
                          value={clip.transform.rotation}
                          onChange={(e) => updateClipTransform(clip.id, { rotation: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.transform.rotation}°</span>
                      </label>
                    </div>

                    <div className="tl-section">
                      <h3 className="tl-section-title">Color básico</h3>
                      <label className="tl-field">
                        <span>Exposición</span>
                        <input
                          type="range"
                          min={-0.6}
                          max={0.6}
                          step={0.02}
                          value={clip.color.exposure}
                          onChange={(e) => updateClipColor(clip.id, { exposure: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.color.exposure.toFixed(2)}</span>
                      </label>
                      <label className="tl-field">
                        <span>Contraste</span>
                        <input
                          type="range"
                          min={0.2}
                          max={2}
                          step={0.05}
                          value={clip.color.contrast}
                          onChange={(e) => updateClipColor(clip.id, { contrast: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.color.contrast.toFixed(2)}</span>
                      </label>
                      <label className="tl-field">
                        <span>Saturación</span>
                        <input
                          type="range"
                          min={0}
                          max={2}
                          step={0.05}
                          value={clip.color.saturation}
                          onChange={(e) => updateClipColor(clip.id, { saturation: Number(e.target.value) })}
                        />
                        <span className="tl-field-val">{clip.color.saturation.toFixed(2)}</span>
                      </label>
                    </div>
                  </>
                )}

                {clip.kind === 'audio' && (
                  <div className="tl-section">
                    <h3 className="tl-section-title">Audio</h3>
                    <label className="tl-field">
                      <span>Volumen</span>
                      <input
                        type="range"
                        min={-36}
                        max={12}
                        step={0.5}
                        value={clip.audio.volumeDb}
                        onChange={(e) => updateClipAudio(clip.id, { volumeDb: Number(e.target.value) })}
                      />
                      <span className="tl-field-val">{clip.audio.volumeDb.toFixed(1)} dB</span>
                    </label>
                    <label className="tl-field">
                      <span>Paneo</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={clip.audio.pan}
                        onChange={(e) => updateClipAudio(clip.id, { pan: Number(e.target.value) })}
                      />
                      <span className="tl-field-val">{clip.audio.pan.toFixed(2)}</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                      <input
                        type="checkbox"
                        checked={clip.audio.muted}
                        onChange={(e) => updateClipAudio(clip.id, { muted: e.target.checked })}
                      />
                      Silenciar este clip
                    </label>
                  </div>
                )}

                <div className="tl-section">
                  <h3 className="tl-section-title">Tiempo</h3>
                  <label className="tl-field">
                    <span>Velocidad</span>
                    <input
                      type="range"
                      min={0.25}
                      max={4}
                      step={0.25}
                      value={clip.speed}
                      onChange={(e) => updateClipSpeed(clip.id, Number(e.target.value))}
                    />
                    <span className="tl-field-val">{clip.speed}x</span>
                  </label>
                </div>
              </>
            )}
          </>
        )}

        {tab === 'subtitles' && (
          <>
            <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
              <button type="button" className="dk-btn-primary" style={{ flex: 1 }} onClick={() => void handleTranscribeClick()}>
                Generar con Whisper
              </button>
              <button
                type="button"
                className="dk-btn-ghost"
                onClick={() =>
                  addSubtitleCue({
                    trackId: 's1',
                    startSec: Math.round(playheadSec * 100) / 100,
                    endSec: Math.round((playheadSec + 2.5) * 100) / 100,
                    text: 'Nuevo subtítulo',
                  })
                }
              >
                + Manual
              </button>
            </div>

            {aiNote && (
              <div className="tl-note-box">
                {aiNote.message}
                {aiNote.installCommand && <code>{aiNote.installCommand}</code>}
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              {project.subtitleCues.length === 0 ? (
                <p style={{ color: 'var(--gris)', fontSize: 12 }}>
                  Aún no hay subtítulos. Añade uno manual o usa el contrato de faster-whisper (Fase 4).
                </p>
              ) : (
                project.subtitleCues.map((cue) => (
                  <div key={cue.id} className="tl-subtitle-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--oro)' }}>
                      <span>
                        {cue.startSec.toFixed(2)}s → {cue.endSec.toFixed(2)}s
                      </span>
                      <button type="button" className="tl-mini-btn" onClick={() => deleteSubtitleCue(cue.id)}>
                        ×
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={cue.text}
                      onChange={(e) => updateSubtitleCue(cue.id, { text: e.target.value })}
                    />
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'matting' && (
          <>
            <h3 className="tl-section-title" style={{ color: 'var(--rosa)' }}>
              Recorte IA · Sin pantalla verde
            </h3>
            <p style={{ fontSize: 12, color: 'var(--texto-suave)', margin: '0 0 10px' }}>
              Preconfiguración para Fase 5: <strong>RobustVideoMatting</strong> (preview rápido) y{' '}
              <strong>BiRefNet / MatAnyone</strong> (calidad máxima para cabello y bordes).
            </p>
            <label className="tl-field">
              <span>Modo</span>
              <select
                className="tl-select"
                style={{ gridColumn: 'span 2' }}
                value={mattingMode}
                onChange={(e) => setMattingMode(e.target.value as 'fast_rvm' | 'quality_birefnet')}
              >
                <option value="fast_rvm">Rápido (RVM ONNX)</option>
                <option value="quality_birefnet">Alta precisión (BiRefNet)</option>
              </select>
            </label>
            <label className="tl-field">
              <span>Feather</span>
              <input
                type="range"
                min={0}
                max={20}
                value={featherPx}
                onChange={(e) => setFeatherPx(Number(e.target.value))}
              />
              <span className="tl-field-val">{featherPx}px</span>
            </label>
            <label className="tl-field">
              <span>Choke</span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={choke}
                onChange={(e) => setChoke(Number(e.target.value))}
              />
              <span className="tl-field-val">{choke.toFixed(2)}</span>
            </label>

            <button
              type="button"
              className="dk-btn-primary"
              style={{ width: '100%', marginTop: 8 }}
              onClick={() => void handleMattingClick()}
            >
              Quitar fondo (Fase 5)
            </button>

            {aiNote && (
              <div className="tl-note-box">
                {aiNote.message}
                {aiNote.installCommand && <code>{aiNote.installCommand}</code>}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
