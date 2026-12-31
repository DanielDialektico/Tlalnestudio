import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '../store/editorStore';
import {
  detectAssetSilences,
  exportSubtitlesFile,
  fetchMattingPreviewFrame,
  pollMattingJob,
  pollSubtitleJob,
  startMattingJob,
  startSubtitleJob,
  type MattingJobStatus,
  type SubtitleJobStatus,
  type WorkerHealth,
} from '../services/workerClient';
import type { MattingBgMode, MattingMode, SubtitleHighlightColor, SubtitlePreset } from '../types/project';

type InspectorTab = 'effects' | 'subtitles' | 'matting';

interface InspectorPanelProps {
  health: WorkerHealth | null;
}

export function InspectorPanel({ health }: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('effects');
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  // Fase 4: Subtítulos Whisper
  const [whisperModel, setWhisperModel] = useState<'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo'>('small');
  const [whisperLang, setWhisperLang] = useState('es');
  const [maxWords, setMaxWords] = useState(6);
  const [subJob, setSubJob] = useState<SubtitleJobStatus | null>(null);
  const [cuttingSilences, setCuttingSilences] = useState(false);
  const srtInputRef = useRef<HTMLInputElement | null>(null);

  // Fase 5: Eliminación de fondo sin pantalla verde
  const [matteJob, setMatteJob] = useState<MattingJobStatus | null>(null);
  const [previewFrameUrl, setPreviewFrameUrl] = useState<string | null>(null);
  const [previewProvider, setPreviewProvider] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);
  const updateClipColor = useEditorStore((s) => s.updateClipColor);
  const updateClipAudio = useEditorStore((s) => s.updateClipAudio);
  const updateClipMatting = useEditorStore((s) => s.updateClipMatting);
  const updateClipSpeed = useEditorStore((s) => s.updateClipSpeed);
  const unlinkClip = useEditorStore((s) => s.unlinkClip);
  const cutSilencesFromClip = useEditorStore((s) => s.cutSilencesFromClip);
  const setSubtitleCues = useEditorStore((s) => s.setSubtitleCues);
  const importSrtText = useEditorStore((s) => s.importSrtText);
  const updateSubtitleStyle = useEditorStore((s) => s.updateSubtitleStyle);
  const addSubtitleCue = useEditorStore((s) => s.addSubtitleCue);
  const updateSubtitleCue = useEditorStore((s) => s.updateSubtitleCue);
  const deleteSubtitleCue = useEditorStore((s) => s.deleteSubtitleCue);

  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const videoClip = clip && clip.kind === 'video' ? clip : project.clips.find((c) => c.kind === 'video') ?? null;

  // Poll Whisper subtitle job
  useEffect(() => {
    if (!subJob || subJob.status === 'completed' || subJob.status === 'failed') return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await pollSubtitleJob(subJob.jobId);
        setSubJob(updated);
        if (updated.status === 'completed') {
          setSubtitleCues(updated.cues);
          setAiMessage(
            `Subtítulos listos: ${updated.cues.length} bloques (${updated.languageDetected ?? whisperLang}) en ${updated.deviceUsed}.`
          );
        } else if (updated.status === 'failed') {
          setAiMessage(`Error en Whisper: ${updated.error}`);
        }
      } catch (err) {
        setAiMessage((err as Error).message);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [subJob, setSubtitleCues, whisperLang]);

  // Poll Matting job
  useEffect(() => {
    if (!matteJob || matteJob.status === 'completed' || matteJob.status === 'failed') return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await pollMattingJob(matteJob.jobId);
        setMatteJob(updated);
        if (updated.status === 'completed' && videoClip) {
          updateClipMatting(videoClip.id, {
            enabled: true,
            matteId: updated.matteId,
            alphaUrl: updated.alphaUrl,
            previewUrl: updated.previewUrl,
          });
          setAiMessage(
            `Recorte IA listo: ${updated.framesProcessed} cuadros vía ${updated.providerUsed}. Activado en "${videoClip.name}".`
          );
        } else if (updated.status === 'failed') {
          setAiMessage(`Error en recorte IA: ${updated.error}`);
        }
      } catch (err) {
        setAiMessage((err as Error).message);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [matteJob, videoClip, updateClipMatting]);

  // Cleanup preview frame blob URL on change
  useEffect(() => {
    return () => {
      if (previewFrameUrl) URL.revokeObjectURL(previewFrameUrl);
    };
  }, [previewFrameUrl]);

  const handleTranscribeClick = async () => {
    const assetId = clip?.assetId ?? project.assets[0]?.id;
    if (!assetId) {
      setAiMessage('Importa primero un video o audio en el panel Medios.');
      return;
    }
    if (!health) {
      setAiMessage('Enciende el worker local (.\\scripts\\dev.ps1) para transcribir con Whisper.');
      return;
    }
    setAiMessage(null);
    try {
      const created = await startSubtitleJob({
        assetId,
        trackId: 's1',
        language: whisperLang,
        modelSize: whisperModel,
        wordTimestamps: true,
        vadFilter: true,
        maxWordsPerCue: maxWords,
        sourceInSec: clip?.sourceInSec,
        sourceOutSec: clip?.sourceOutSec,
        timelineOffsetSec: clip?.startSec ?? 0,
      });
      setSubJob(created);
    } catch (err) {
      setAiMessage((err as Error).message);
    }
  };

  const handleCutSilences = async () => {
    if (!clip || !health) {
      setAiMessage('Selecciona un clip en el timeline con el worker local encendido.');
      return;
    }
    setCuttingSilences(true);
    try {
      const silences = await detectAssetSilences(clip.assetId, -35, 0.45);
      if (silences.length === 0) {
        setAiMessage('No se detectaron silencios mayores a 0.45 s en este clip.');
      } else {
        cutSilencesFromClip(clip.id, silences);
        setAiMessage(`Se detectaron y recortaron ${silences.length} silencio(s) automáticamente.`);
      }
    } catch (err) {
      setAiMessage((err as Error).message);
    } finally {
      setCuttingSilences(false);
    }
  };

  const handleExportSubtitles = async (format: 'srt' | 'ass') => {
    if (project.subtitleCues.length === 0) {
      setAiMessage('No hay subtítulos para exportar.');
      return;
    }
    try {
      const content = await exportSubtitlesFile({
        format,
        cues: project.subtitleCues,
        style: project.subtitleStyle,
        width: project.settings.width,
        height: project.settings.height,
      });
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'subtitulos'}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      setAiMessage(`Exportado archivo .${format}`);
    } catch (err) {
      setAiMessage((err as Error).message);
    }
  };

  const handlePreviewMattingFrame = async () => {
    if (!videoClip || !health) {
      setAiMessage('Selecciona un clip de video con el worker local encendido.');
      return;
    }
    setPreviewLoading(true);
    setAiMessage(null);
    try {
      const localT =
        playheadSec >= videoClip.startSec && playheadSec <= videoClip.startSec + videoClip.durationSec
          ? videoClip.sourceInSec + (playheadSec - videoClip.startSec) * videoClip.speed
          : videoClip.sourceInSec;
      const { blobUrl, provider } = await fetchMattingPreviewFrame({
        assetId: videoClip.assetId,
        timeSec: Math.max(0, localT),
        mode: videoClip.matting.mode,
        featherPx: videoClip.matting.featherPx,
        choke: videoClip.matting.choke,
      });
      setPreviewFrameUrl(blobUrl);
      setPreviewProvider(provider);
    } catch (err) {
      setAiMessage((err as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleProcessFullMatting = async () => {
    if (!videoClip || !health) {
      setAiMessage('Selecciona un clip de video con el worker local encendido.');
      return;
    }
    setAiMessage(null);
    try {
      const created = await startMattingJob({
        assetId: videoClip.assetId,
        mode: videoClip.matting.mode,
        featherPx: videoClip.matting.featherPx,
        choke: videoClip.matting.choke,
        backgroundMode: videoClip.matting.backgroundMode,
        blurStrength: videoClip.matting.blurStrength,
        backgroundColor: videoClip.matting.backgroundColor,
        sourceInSec: videoClip.sourceInSec,
        sourceOutSec: videoClip.sourceOutSec,
      });
      setMatteJob(created);
    } catch (err) {
      setAiMessage((err as Error).message);
    }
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
            <div className="tl-section">
              <h3 className="tl-section-title" style={{ color: 'var(--rosa)' }}>
                Whisper local · Fase 4
              </h3>
              <label className="tl-field">
                <span>Modelo</span>
                <select
                  className="tl-select"
                  style={{ gridColumn: 'span 2' }}
                  value={whisperModel}
                  onChange={(e) => setWhisperModel(e.target.value as typeof whisperModel)}
                >
                  <option value="tiny">tiny (ultra rápido)</option>
                  <option value="base">base</option>
                  <option value="small">small (recomendado)</option>
                  <option value="medium">medium</option>
                  <option value="large-v3-turbo">large-v3-turbo (máxima calidad)</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Idioma</span>
                <select
                  className="tl-select"
                  style={{ gridColumn: 'span 2' }}
                  value={whisperLang}
                  onChange={(e) => setWhisperLang(e.target.value)}
                >
                  <option value="es">Español</option>
                  <option value="en">Inglés</option>
                  <option value="auto">Detectar automático</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Palabras/cue</span>
                <input type="range" min={2} max={12} value={maxWords} onChange={(e) => setMaxWords(Number(e.target.value))} />
                <span className="tl-field-val">{maxWords}</span>
              </label>

              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button
                  type="button"
                  className="dk-btn-primary"
                  style={{ flex: 1 }}
                  disabled={subJob !== null && !['completed', 'failed'].includes(subJob.status)}
                  onClick={() => void handleTranscribeClick()}
                >
                  {subJob && !['completed', 'failed'].includes(subJob.status)
                    ? `Transcribiendo ${Math.round(subJob.progress * 100)}%`
                    : 'Generar subtítulos'}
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

              {subJob && !['completed', 'failed'].includes(subJob.status) && (
                <div className="tl-progress-track">
                  <div className="tl-progress-fill" style={{ width: `${Math.round(subJob.progress * 100)}%`, background: 'var(--rosa)' }} />
                </div>
              )}

              <button
                type="button"
                className="dk-btn-ghost"
                style={{ width: '100%', marginTop: 6 }}
                disabled={cuttingSilences || !clip}
                onClick={() => void handleCutSilences()}
              >
                {cuttingSilences ? 'Analizando silencios...' : 'Cortar silencios automáticamente'}
              </button>
            </div>

            <div className="tl-section">
              <h3 className="tl-section-title">Estilo Dialéktico</h3>
              <label className="tl-field">
                <span>Preset</span>
                <select
                  className="tl-select"
                  style={{ gridColumn: 'span 2' }}
                  value={project.subtitleStyle.preset}
                  onChange={(e) => updateSubtitleStyle({ preset: e.target.value as SubtitlePreset })}
                >
                  <option value="dialektico-classic">Clásico (Rubik + caja Noche)</option>
                  <option value="dialektico-karaoke">Karaoke palabra por palabra</option>
                  <option value="dialektico-pixel">Pixel art (Determination)</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Posición</span>
                <select
                  className="tl-select"
                  style={{ gridColumn: 'span 2' }}
                  value={project.subtitleStyle.position}
                  onChange={(e) => updateSubtitleStyle({ position: e.target.value as 'bottom' | 'center' | 'top' })}
                >
                  <option value="bottom">Abajo</option>
                  <option value="center">Centro</option>
                  <option value="top">Arriba</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Tamaño</span>
                <input
                  type="range"
                  min={24}
                  max={84}
                  value={project.subtitleStyle.fontSize}
                  onChange={(e) => updateSubtitleStyle({ fontSize: Number(e.target.value) })}
                />
                <span className="tl-field-val">{project.subtitleStyle.fontSize}px</span>
              </label>
              <label className="tl-field">
                <span>Resaltado</span>
                <select
                  className="tl-select"
                  style={{ gridColumn: 'span 2' }}
                  value={project.subtitleStyle.highlightColor}
                  onChange={(e) => updateSubtitleStyle({ highlightColor: e.target.value as SubtitleHighlightColor })}
                >
                  <option value="#3FE0D0">Cian Arcano (#3FE0D0)</option>
                  <option value="#E8B04B">Oro Moneda (#E8B04B)</option>
                  <option value="#FF66CC">Rosa Mmerf (#FF66CC)</option>
                  <option value="#5CCB5F">Verde Poción (#5CCB5F)</option>
                </select>
              </label>

              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => void handleExportSubtitles('srt')}>
                  Export .SRT
                </button>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => void handleExportSubtitles('ass')}>
                  Export .ASS
                </button>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => srtInputRef.current?.click()}>
                  Import .SRT
                </button>
                <input
                  ref={srtInputRef}
                  type="file"
                  accept=".srt"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) importSrtText(await f.text());
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            {aiMessage && <div className="tl-note-box">{aiMessage}</div>}

            <div style={{ marginTop: 10 }}>
              {project.subtitleCues.length === 0 ? (
                <p style={{ color: 'var(--gris)', fontSize: 12 }}>
                  Aún no hay subtítulos. Pulsa «Generar subtítulos» para transcribir con faster-whisper local.
                </p>
              ) : (
                project.subtitleCues.map((cue) => (
                  <div key={cue.id} className="tl-subtitle-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--oro)' }}>
                      <button
                        type="button"
                        className="tl-mini-btn"
                        style={{ color: 'var(--oro)', borderColor: 'transparent' }}
                        onClick={() => setPlayheadSec(cue.startSec)}
                      >
                        {cue.startSec.toFixed(2)}s → {cue.endSec.toFixed(2)}s
                      </button>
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
            <p style={{ fontSize: 11, color: 'var(--gris)', margin: '0 0 8px' }}>
              Motor activo: <strong style={{ color: 'var(--cian)' }}>{health?.capabilities.mattingProvider ?? 'offline'}</strong>
              {health?.capabilities.rvmModelCached ? ' · RVM en caché' : ''}
            </p>

            {!videoClip ? (
              <p style={{ color: 'var(--gris)', fontSize: 12 }}>Añade o selecciona un clip de video en el timeline.</p>
            ) : (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={videoClip.matting.enabled}
                    disabled={!videoClip.matting.alphaUrl}
                    onChange={(e) => updateClipMatting(videoClip.id, { enabled: e.target.checked })}
                  />
                  Activar máscara IA en «{videoClip.name}»
                </label>

                <label className="tl-field">
                  <span>Modo</span>
                  <select
                    className="tl-select"
                    style={{ gridColumn: 'span 2' }}
                    value={videoClip.matting.mode}
                    onChange={(e) => updateClipMatting(videoClip.id, { mode: e.target.value as MattingMode })}
                  >
                    <option value="fast_rvm">Rápido (RobustVideoMatting ONNX)</option>
                    <option value="quality_birefnet">Alta precisión (BiRefNet Lite)</option>
                  </select>
                </label>

                <label className="tl-field">
                  <span>Fondo</span>
                  <select
                    className="tl-select"
                    style={{ gridColumn: 'span 2' }}
                    value={videoClip.matting.backgroundMode}
                    onChange={(e) => updateClipMatting(videoClip.id, { backgroundMode: e.target.value as MattingBgMode })}
                  >
                    <option value="transparent">Transparente (ver pista inferior)</option>
                    <option value="blur">Desenfoque de fondo</option>
                    <option value="color">Color sólido</option>
                  </select>
                </label>

                {videoClip.matting.backgroundMode === 'blur' && (
                  <label className="tl-field">
                    <span>Blur</span>
                    <input
                      type="range"
                      min={2}
                      max={40}
                      value={videoClip.matting.blurStrength}
                      onChange={(e) => updateClipMatting(videoClip.id, { blurStrength: Number(e.target.value) })}
                    />
                    <span className="tl-field-val">{videoClip.matting.blurStrength}px</span>
                  </label>
                )}

                {videoClip.matting.backgroundMode === 'color' && (
                  <label className="tl-field">
                    <span>Color</span>
                    <input
                      type="color"
                      value={videoClip.matting.backgroundColor}
                      onChange={(e) => updateClipMatting(videoClip.id, { backgroundColor: e.target.value })}
                    />
                    <span className="tl-field-val">{videoClip.matting.backgroundColor}</span>
                  </label>
                )}

                <label className="tl-field">
                  <span>Feather</span>
                  <input
                    type="range"
                    min={0}
                    max={20}
                    value={videoClip.matting.featherPx}
                    onChange={(e) => updateClipMatting(videoClip.id, { featherPx: Number(e.target.value) })}
                  />
                  <span className="tl-field-val">{videoClip.matting.featherPx}px</span>
                </label>
                <label className="tl-field">
                  <span>Choke</span>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={videoClip.matting.choke}
                    onChange={(e) => updateClipMatting(videoClip.id, { choke: Number(e.target.value) })}
                  />
                  <span className="tl-field-val">{videoClip.matting.choke.toFixed(2)}</span>
                </label>

                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button
                    type="button"
                    className="dk-btn-ghost"
                    style={{ flex: 1 }}
                    disabled={previewLoading}
                    onClick={() => void handlePreviewMattingFrame()}
                  >
                    {previewLoading ? 'Probando...' : 'Probar cuadro'}
                  </button>
                  <button
                    type="button"
                    className="dk-btn-primary"
                    style={{ flex: 1.3 }}
                    disabled={matteJob !== null && !['completed', 'failed'].includes(matteJob.status)}
                    onClick={() => void handleProcessFullMatting()}
                  >
                    {matteJob && !['completed', 'failed'].includes(matteJob.status)
                      ? `${Math.round(matteJob.progress * 100)}%`
                      : 'Procesar clip'}
                  </button>
                </div>

                {matteJob && !['completed', 'failed'].includes(matteJob.status) && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: 11, color: 'var(--texto-suave)' }}>
                      {matteJob.status} · {matteJob.framesProcessed}/{matteJob.totalFrames} cuadros
                    </div>
                    <div className="tl-progress-track">
                      <div
                        className="tl-progress-fill"
                        style={{ width: `${Math.round(matteJob.progress * 100)}%`, background: 'var(--rosa)' }}
                      />
                    </div>
                  </div>
                )}

                {previewFrameUrl && (
                  <div className="tl-matte-preview-wrap">
                    <div className="tl-matte-checker">
                      <img src={previewFrameUrl} alt="Vista previa RGBA sin fondo" />
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--gris)', marginTop: 4 }}>
                      Cuadro RGBA generado vía {previewProvider}
                    </div>
                  </div>
                )}
              </>
            )}

            {aiMessage && <div className="tl-note-box">{aiMessage}</div>}
          </>
        )}
      </div>
    </aside>
  );
}
