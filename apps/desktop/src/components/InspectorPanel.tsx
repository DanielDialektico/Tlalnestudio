import { useEffect, useRef, useState } from 'react';
import { applyEasing } from '../engine/keyframes';
import { useEditorStore } from '../store/editorStore';
import {
  detectAssetSilences,
  exportSubtitlesFile,
  fetchLuts,
  fetchMattingPreviewFrame,
  pollMattingJob,
  pollSubtitleJob,
  startMattingJob,
  startSubtitleJob,
  uploadCustomLut,
  type LutItem,
  type MattingJobStatus,
  type SubtitleJobStatus,
  type WorkerHealth,
} from '../services/workerClient';
import type {
  AnimationPresetId,
  AudioFadeCurve,
  BlendMode,
  EasingType,
  KeyframeableProp,
  MattingBgMode,
  MattingMode,
  SubtitleHighlightColor,
  SubtitlePreset,
  VideoTransitionType,
} from '../types/project';

type InspectorTab = 'effects' | 'color' | 'audio' | 'subtitles' | 'matting';

interface InspectorPanelProps {
  health: WorkerHealth | null;
  forcedTab?: InspectorTab;
}

const TRANSITION_OPTIONS: { value: VideoTransitionType; label: string }[] = [
  { value: 'none', label: 'Ninguna' },
  { value: 'cross-dissolve', label: 'Cross Dissolve' },
  { value: 'dip-to-black', label: 'Dip to Black' },
  { value: 'wipe-left', label: 'Wipe Izquierda' },
  { value: 'wipe-right', label: 'Wipe Derecha' },
  { value: 'slide-left', label: 'Slide Izquierda' },
  { value: 'zoom-in', label: 'Zoom In' },
  { value: 'pixelize', label: 'Pixelize' },
  { value: 'glitch', label: 'Glitch' },
];

const ANIMATION_PRESETS: { id: AnimationPresetId; label: string }[] = [
  { id: 'fade-in-out', label: 'Fade In/Out' },
  { id: 'zoom-in-smooth', label: 'Zoom suave' },
  { id: 'slide-up-in', label: 'Slide arriba' },
  { id: 'pop-in', label: 'Pop in' },
  { id: 'camera-shake', label: 'Shake' },
];

function BezierCurveGraph({ easing, bezier }: { easing: EasingType; bezier: [number, number, number, number] }) {
  const pts: string[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const y = applyEasing(t, easing, bezier);
    const px = 8 + t * 84;
    const py = 52 - y * 44;
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }
  return (
    <svg className="tl-bezier-svg" viewBox="0 0 100 60" aria-label="Curva de interpolación">
      <rect x="8" y="8" width="84" height="44" fill="var(--noche)" stroke="var(--borde-sutil)" strokeWidth="1" />
      <line x1="8" y1="52" x2="92" y2="8" stroke="var(--grafito)" strokeDasharray="3 3" strokeWidth="1" />
      <polyline points={pts.join(' ')} fill="none" stroke="var(--cian)" strokeWidth="2" />
    </svg>
  );
}

function AleacorHistogram({ exposure, contrast, saturation }: { exposure: number; contrast: number; saturation: number }) {
  // Scope visual estilizado reactivo a los ajustes Lumetri del clip
  const bars = Array.from({ length: 24 }, (_, i) => {
    const x = i / 23;
    const shifted = Math.min(1, Math.max(0, (x - 0.5) * contrast + 0.5 + exposure * 0.45));
    const r = Math.exp(-Math.pow((shifted - 0.42) * 3.8, 2)) * (0.65 + saturation * 0.25);
    const g = Math.exp(-Math.pow((shifted - 0.5) * 4.2, 2)) * 0.85;
    const b = Math.exp(-Math.pow((shifted - 0.58) * 3.6, 2)) * (0.6 + saturation * 0.28);
    return { r, g, b };
  });
  return (
    <div className="tl-scope-box">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <img src="./brand/characters/aelacor_1.png" alt="Aleacor" className="dk-pixel-icon" width={28} />
        <div>
          <span className="dk-tab" style={{ background: 'var(--verde)', color: 'var(--noche)', fontSize: 11, padding: '1px 7px' }}>
            Aleacor · Scope RGB
          </span>
        </div>
      </div>
      <svg viewBox="0 0 120 42" style={{ width: '100%', height: 48, background: 'var(--noche)', display: 'block' }}>
        {bars.map((bar, i) => {
          const x = i * 5 + 1;
          return (
            <g key={i}>
              <rect x={x} y={40 - bar.r * 36} width={4} height={bar.r * 36} fill="#B90101" opacity={0.55} />
              <rect x={x} y={40 - bar.g * 36} width={4} height={bar.g * 36} fill="#5CCB5F" opacity={0.5} />
              <rect x={x} y={40 - bar.b * 36} width={4} height={bar.b * 36} fill="#3FE0D0" opacity={0.45} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function VuMeter({ db, muted }: { db: number; muted: boolean }) {
  const norm = muted ? 0 : Math.min(1, Math.max(0, (db + 36) / 48));
  const segments = 12;
  const lit = Math.round(norm * segments);
  return (
    <div className="tl-vu-bar" aria-hidden="true">
      {Array.from({ length: segments }, (_, i) => {
        const active = i < lit;
        const color = i >= 10 ? '#B90101' : i >= 7 ? '#E8B04B' : '#5CCB5F';
        return (
          <span
            key={i}
            className="tl-vu-seg"
            style={{ background: active ? color : 'var(--carbon)' }}
          />
        );
      })}
    </div>
  );
}

export function InspectorPanel({ health, forcedTab }: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>(forcedTab ?? 'effects');
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [easing, setEasing] = useState<EasingType>('ease-in-out');
  const [bezier, setBezier] = useState<[number, number, number, number]>([0.42, 0, 0.58, 1]);
  const [luts, setLuts] = useState<LutItem[]>([]);
  const lutInputRef = useRef<HTMLInputElement | null>(null);

  // Fase 4: Subtítulos Whisper
  const [whisperModel, setWhisperModel] = useState<'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo'>('small');
  const [whisperLang, setWhisperLang] = useState('es');
  const [maxWords, setMaxWords] = useState(6);
  const [subJob, setSubJob] = useState<SubtitleJobStatus | null>(null);
  const [cuttingSilences, setCuttingSilences] = useState(false);
  const srtInputRef = useRef<HTMLInputElement | null>(null);

  // Fase 5: Matting
  const [matteJob, setMatteJob] = useState<MattingJobStatus | null>(null);
  const [previewFrameUrl, setPreviewFrameUrl] = useState<string | null>(null);
  const [previewProvider, setPreviewProvider] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const playheadSec = useEditorStore((s) => s.playheadSec);
  const setPlayheadSec = useEditorStore((s) => s.setPlayheadSec);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const deleteOverlay = useEditorStore((s) => s.deleteOverlay);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);
  const updateClipColor = useEditorStore((s) => s.updateClipColor);
  const updateClipEffects = useEditorStore((s) => s.updateClipEffects);
  const updateClipAudio = useEditorStore((s) => s.updateClipAudio);
  const updateClipMatting = useEditorStore((s) => s.updateClipMatting);
  const updateClipTransition = useEditorStore((s) => s.updateClipTransition);
  const updateClipSpeed = useEditorStore((s) => s.updateClipSpeed);
  const toggleClipReverse = useEditorStore((s) => s.toggleClipReverse);
  const createFreezeFrameAtPlayhead = useEditorStore((s) => s.createFreezeFrameAtPlayhead);
  const updateAudioMaster = useEditorStore((s) => s.updateAudioMaster);
  const toggleTrackFlag = useEditorStore((s) => s.toggleTrackFlag);
  const setClipKeyframe = useEditorStore((s) => s.setClipKeyframe);
  const removeClipKeyframe = useEditorStore((s) => s.removeClipKeyframe);
  const applyClipAnimationPreset = useEditorStore((s) => s.applyClipAnimationPreset);
  const unlinkClip = useEditorStore((s) => s.unlinkClip);
  const cutSilencesFromClip = useEditorStore((s) => s.cutSilencesFromClip);
  const setSubtitleCues = useEditorStore((s) => s.setSubtitleCues);
  const importSrtText = useEditorStore((s) => s.importSrtText);
  const updateSubtitleStyle = useEditorStore((s) => s.updateSubtitleStyle);
  const addSubtitleCue = useEditorStore((s) => s.addSubtitleCue);
  const updateSubtitleCue = useEditorStore((s) => s.updateSubtitleCue);
  const deleteSubtitleCue = useEditorStore((s) => s.deleteSubtitleCue);

  const clip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedOverlay = (project.overlays ?? []).find((o) => o.id === selectedOverlayId) ?? null;
  // Respeta la selección real: nunca modifica silenciosamente otro clip distinto al seleccionado
  const visualClip = clip && clip.kind !== 'audio' ? clip : null;
  const videoClip = clip && clip.kind === 'video' ? clip : null;
  const audioTracks = project.tracks.filter((t) => t.kind === 'audio');

  // Sincroniza pestaña con workspace del TopBar
  useEffect(() => {
    if (forcedTab) setTab(forcedTab);
  }, [forcedTab]);

  // Cambio inteligente de pestaña según tipo de selección
  useEffect(() => {
    if (selectedOverlay) {
      setTab('effects');
    } else if (clip?.kind === 'audio') {
      setTab('audio');
    } else if (clip && tab === 'audio') {
      setTab('effects');
    }
  }, [clip?.id, clip?.kind, selectedOverlay?.id]);

  useEffect(() => {
    if (!health) return;
    void fetchLuts().then(setLuts);
  }, [health]);

  useEffect(() => {
    if (!subJob || subJob.status === 'completed' || subJob.status === 'failed') return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await pollSubtitleJob(subJob.jobId);
        setSubJob(updated);
        if (updated.status === 'completed') {
          setSubtitleCues(updated.cues);
          setAiMessage(`Subtítulos listos: ${updated.cues.length} bloques (${updated.languageDetected ?? whisperLang}) en ${updated.deviceUsed}.`);
        } else if (updated.status === 'failed') {
          setAiMessage(`Error en Whisper: ${updated.error}`);
        }
      } catch (err) {
        setAiMessage((err as Error).message);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [subJob, setSubtitleCues, whisperLang]);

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
          setAiMessage(`Recorte IA listo: ${updated.framesProcessed} cuadros vía ${updated.providerUsed}.`);
        } else if (updated.status === 'failed') {
          setAiMessage(`Error en recorte IA: ${updated.error}`);
        }
      } catch (err) {
        setAiMessage((err as Error).message);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [matteJob, videoClip, updateClipMatting]);

  useEffect(() => {
    return () => {
      if (previewFrameUrl) URL.revokeObjectURL(previewFrameUrl);
    };
  }, [previewFrameUrl]);

  const addKeyframeNow = (prop: KeyframeableProp, value: number) => {
    if (!clip) return;
    const localT = Math.max(0, Math.min(clip.durationSec, playheadSec - clip.startSec));
    setClipKeyframe(clip.id, prop, localT, value, easing, easing === 'cubic-bezier' ? bezier : undefined);
  };

  const handleUploadLut = async (file: File | undefined) => {
    if (!file || !clip) return;
    try {
      const uploaded = await uploadCustomLut(file);
      setLuts((prev) => [...prev, uploaded]);
      updateClipColor(clip.id, { lutId: uploaded.id });
    } catch (err) {
      setAiMessage((err as Error).message);
    }
  };

  const handleTranscribeClick = async () => {
    const assetId = clip?.assetId ?? project.assets[0]?.id;
    if (!assetId) return setAiMessage('Importa primero un video o audio en Medios.');
    if (!health) return setAiMessage('Enciende el worker local (.\\scripts\\dev.ps1).');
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
    if (!clip || !health) return setAiMessage('Selecciona un clip con el worker encendido.');
    setCuttingSilences(true);
    try {
      const silences = await detectAssetSilences(clip.assetId, -35, 0.45);
      if (silences.length === 0) setAiMessage('No se detectaron silencios mayores a 0.45 s.');
      else {
        cutSilencesFromClip(clip.id, silences);
        setAiMessage(`Recortados ${silences.length} silencio(s) automáticamente.`);
      }
    } catch (err) {
      setAiMessage((err as Error).message);
    } finally {
      setCuttingSilences(false);
    }
  };

  const handleExportSubtitles = async (format: 'srt' | 'ass') => {
    if (project.subtitleCues.length === 0) return setAiMessage('No hay subtítulos para exportar.');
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
    if (!videoClip || !health) return setAiMessage('Selecciona un clip de video con el worker encendido.');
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
    if (!videoClip || !health) return setAiMessage('Selecciona un clip de video con el worker encendido.');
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

  const keyframeCount = (prop: KeyframeableProp) => clip?.keyframes?.[prop]?.length ?? 0;

  return (
    <aside className="tl-panel">
      <div className="tl-tabs-row" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'effects'} className={`tl-tab-btn ${tab === 'effects' ? 'active' : ''}`} onClick={() => setTab('effects')}>
          FX
        </button>
        <button type="button" role="tab" aria-selected={tab === 'color'} className={`tl-tab-btn ${tab === 'color' ? 'active' : ''}`} onClick={() => setTab('color')}>
          Color
        </button>
        <button type="button" role="tab" aria-selected={tab === 'audio'} className={`tl-tab-btn ${tab === 'audio' ? 'active' : ''}`} onClick={() => setTab('audio')}>
          Audio
        </button>
        <button type="button" role="tab" aria-selected={tab === 'subtitles'} className={`tl-tab-btn ai ${tab === 'subtitles' ? 'active' : ''}`} onClick={() => setTab('subtitles')}>
          Subs
        </button>
        <button type="button" role="tab" aria-selected={tab === 'matting'} className={`tl-tab-btn ai ${tab === 'matting' ? 'active' : ''}`} onClick={() => setTab('matting')}>
          IA
        </button>
      </div>

      <div className="tl-panel-body dk-scrollbar">
        {tab === 'effects' && (
          <>
            {selectedOverlay ? (
              <div className="tl-section">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span className="dk-tab" style={{ fontSize: 12, background: selectedOverlay.accentColor }}>
                    Plantilla · {selectedOverlay.kind}
                  </span>
                  <button type="button" className="tl-mini-btn" onClick={() => deleteOverlay(selectedOverlay.id)}>
                    Eliminar
                  </button>
                </div>
                <label className="tl-field">
                  <span>Título</span>
                  <input
                    className="tl-select"
                    style={{ gridColumn: 'span 2' }}
                    value={selectedOverlay.title}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { title: e.target.value })}
                  />
                </label>
                <label className="tl-field">
                  <span>Subtítulo</span>
                  <input
                    className="tl-select"
                    style={{ gridColumn: 'span 2' }}
                    value={selectedOverlay.subtitle}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { subtitle: e.target.value })}
                  />
                </label>
                <label className="tl-field">
                  <span>Personaje</span>
                  <select
                    className="tl-select"
                    style={{ gridColumn: 'span 2' }}
                    value={selectedOverlay.character}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { character: e.target.value as typeof selectedOverlay.character })}
                  >
                    <option value="none">Ninguno</option>
                    <option value="mmerf">Mmerf</option>
                    <option value="dialektico">Dialéktico</option>
                    <option value="aelacor">Aleacor</option>
                    <option value="kagnadi">Kagnadi</option>
                  </select>
                </label>
                <label className="tl-field">
                  <span>Acento</span>
                  <input
                    type="color"
                    value={selectedOverlay.accentColor}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { accentColor: e.target.value })}
                  />
                  <span className="tl-field-val">{selectedOverlay.accentColor}</span>
                </label>
                <label className="tl-field">
                  <span>Inicio</span>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    className="tl-select"
                    value={selectedOverlay.startSec}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { startSec: Math.max(0, Number(e.target.value)) })}
                  />
                  <span className="tl-field-val">s</span>
                </label>
                <label className="tl-field">
                  <span>Duración</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    className="tl-select"
                    value={selectedOverlay.durationSec}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { durationSec: Math.max(0.5, Number(e.target.value)) })}
                  />
                  <span className="tl-field-val">s</span>
                </label>
                <label className="tl-field">
                  <span>Escala</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={selectedOverlay.scale}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { scale: Number(e.target.value) })}
                  />
                  <span className="tl-field-val">{Math.round(selectedOverlay.scale * 100)}%</span>
                </label>
              </div>
            ) : !clip ? (
              <p style={{ color: 'var(--gris)' }}>Selecciona un clip en el timeline para animar, añadir transiciones o efectos.</p>
            ) : (
              <>
                <div className="tl-section">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip.name}</strong>
                    {clip.linkedClipId && (
                      <button type="button" className="tl-mini-btn" onClick={() => unlinkClip(clip.id)}>
                        Unlink
                      </button>
                    )}
                  </div>
                  {clip.kind !== 'image' && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      <button type="button" className={`tl-mini-btn ${clip.reversed ? 'active' : ''}`} onClick={() => toggleClipReverse(clip.id)}>
                        Reversa
                      </button>
                      {clip.kind === 'video' && (
                        <button type="button" className="tl-mini-btn" onClick={() => createFreezeFrameAtPlayhead(clip.id)}>
                          Congelar cuadro
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {clip.kind !== 'audio' && (
                  <>
                    <details className="tl-accordion" open>
                      <summary className="tl-section-title">Movimiento y Keyframes ◆</summary>
                      {(
                        [
                          { prop: 'x' as KeyframeableProp, label: 'Pos X', min: -600, max: 600, step: 1, val: clip.transform.x, fmt: `${clip.transform.x}px` },
                          { prop: 'y' as KeyframeableProp, label: 'Pos Y', min: -600, max: 600, step: 1, val: clip.transform.y, fmt: `${clip.transform.y}px` },
                          { prop: 'scale' as KeyframeableProp, label: 'Escala', min: 0.1, max: 3, step: 0.05, val: clip.transform.scale, fmt: `${Math.round(clip.transform.scale * 100)}%` },
                          { prop: 'opacity' as KeyframeableProp, label: 'Opacidad', min: 0, max: 1, step: 0.02, val: clip.transform.opacity, fmt: `${Math.round(clip.transform.opacity * 100)}%` },
                          { prop: 'rotation' as KeyframeableProp, label: 'Rotación', min: -180, max: 180, step: 1, val: clip.transform.rotation, fmt: `${clip.transform.rotation}°` },
                        ]
                      ).map((row) => (
                        <div key={row.prop} className="tl-field-kf">
                          <button
                            type="button"
                            className={`tl-kf-btn ${keyframeCount(row.prop) > 0 ? 'has-kf' : ''}`}
                            title={`Añadir keyframe en ${row.label} (${keyframeCount(row.prop)})`}
                            onClick={() => addKeyframeNow(row.prop, row.val)}
                          >
                            ◆
                          </button>
                          <span>{row.label}</span>
                          <input
                            type="range"
                            min={row.min}
                            max={row.max}
                            step={row.step}
                            value={row.val}
                            onChange={(e) => updateClipTransform(clip.id, { [row.prop]: Number(e.target.value) })}
                          />
                          <span className="tl-field-val">{row.fmt}</span>
                        </div>
                      ))}

                      <div className="tl-field" style={{ marginTop: 6 }}>
                        <span>Curva</span>
                        <select className="tl-select" style={{ gridColumn: 'span 2' }} value={easing} onChange={(e) => setEasing(e.target.value as EasingType)}>
                          <option value="linear">Linear</option>
                          <option value="ease-in-out">Ease In/Out</option>
                          <option value="ease-in">Ease In</option>
                          <option value="ease-out">Ease Out</option>
                          <option value="hold">Hold (salto)</option>
                          <option value="cubic-bezier">Cubic Bézier</option>
                        </select>
                      </div>

                      {easing === 'cubic-bezier' && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 6 }}>
                          {(['x1', 'y1', 'x2', 'y2'] as const).map((lbl, idx) => (
                            <label key={lbl} style={{ fontSize: 10, color: 'var(--gris)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              {lbl}
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.02}
                                value={bezier[idx]}
                                onChange={(e) => {
                                  const next: [number, number, number, number] = [...bezier];
                                  next[idx] = Number(e.target.value);
                                  setBezier(next);
                                }}
                              />
                            </label>
                          ))}
                        </div>
                      )}

                      <BezierCurveGraph easing={easing} bezier={bezier} />

                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                        {ANIMATION_PRESETS.map((p) => (
                          <button key={p.id} type="button" className="tl-mini-btn" onClick={() => applyClipAnimationPreset(clip.id, p.id)}>
                            {p.label}
                          </button>
                        ))}
                      </div>

                      {Object.entries(clip.keyframes ?? {}).some(([, arr]) => (arr?.length ?? 0) > 0) && (
                        <div style={{ marginTop: 8, fontSize: 10, color: 'var(--gris)' }}>
                          {(Object.entries(clip.keyframes ?? {}) as [KeyframeableProp, NonNullable<typeof clip.keyframes.x>][]).map(
                            ([prop, list]) =>
                              list.map((kf) => (
                                <div key={kf.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                                  <span>
                                    <strong style={{ color: 'var(--oro)' }}>◆ {prop}</strong> @ {kf.timeSec.toFixed(2)}s = {kf.value.toFixed(2)} ({kf.easing})
                                  </span>
                                  <button type="button" className="tl-mini-btn" onClick={() => removeClipKeyframe(clip.id, prop, kf.id)}>
                                    ×
                                  </button>
                                </div>
                              ))
                          )}
                        </div>
                      )}
                    </details>

                    <details className="tl-accordion">
                      <summary className="tl-section-title">Transiciones (Entrada / Salida)</summary>
                      <label className="tl-field">
                        <span>Entrada</span>
                        <select
                          className="tl-select"
                          style={{ gridColumn: 'span 2' }}
                          value={clip.transitionIn.type}
                          onChange={(e) => updateClipTransition(clip.id, 'in', { type: e.target.value as VideoTransitionType })}
                        >
                          {TRANSITION_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </label>
                      {clip.transitionIn.type !== 'none' && (
                        <label className="tl-field">
                          <span>Dur. In</span>
                          <input type="range" min={0.1} max={2.5} step={0.1} value={clip.transitionIn.durationSec} onChange={(e) => updateClipTransition(clip.id, 'in', { durationSec: Number(e.target.value) })} />
                          <span className="tl-field-val">{clip.transitionIn.durationSec.toFixed(1)}s</span>
                        </label>
                      )}
                      <label className="tl-field">
                        <span>Salida</span>
                        <select
                          className="tl-select"
                          style={{ gridColumn: 'span 2' }}
                          value={clip.transitionOut.type}
                          onChange={(e) => updateClipTransition(clip.id, 'out', { type: e.target.value as VideoTransitionType })}
                        >
                          {TRANSITION_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </label>
                      {clip.transitionOut.type !== 'none' && (
                        <label className="tl-field">
                          <span>Dur. Out</span>
                          <input type="range" min={0.1} max={2.5} step={0.1} value={clip.transitionOut.durationSec} onChange={(e) => updateClipTransition(clip.id, 'out', { durationSec: Number(e.target.value) })} />
                          <span className="tl-field-val">{clip.transitionOut.durationSec.toFixed(1)}s</span>
                        </label>
                      )}
                    </details>

                    <details className="tl-accordion">
                      <summary className="tl-section-title">Efectos visuales y Pixel Art</summary>
                      <label className="tl-field">
                        <span>Fusión</span>
                        <select className="tl-select" style={{ gridColumn: 'span 2' }} value={clip.effects.blendMode} onChange={(e) => updateClipEffects(clip.id, { blendMode: e.target.value as BlendMode })}>
                          <option value="normal">Normal</option>
                          <option value="screen">Screen (Trama)</option>
                          <option value="multiply">Multiply (Multiplicar)</option>
                          <option value="overlay">Overlay (Superponer)</option>
                        </select>
                      </label>
                      <label className="tl-field">
                        <span>Blur</span>
                        <input type="range" min={0} max={24} step={0.5} value={clip.effects.blurPx} onChange={(e) => updateClipEffects(clip.id, { blurPx: Number(e.target.value) })} />
                        <span className="tl-field-val">{clip.effects.blurPx}px</span>
                      </label>
                      <label className="tl-field">
                        <span>Nitidez</span>
                        <input type="range" min={0} max={2} step={0.1} value={clip.effects.sharpen} onChange={(e) => updateClipEffects(clip.id, { sharpen: Number(e.target.value) })} />
                        <span className="tl-field-val">{clip.effects.sharpen.toFixed(1)}</span>
                      </label>
                      <label className="tl-field">
                        <span>Viñeta</span>
                        <input type="range" min={0} max={1} step={0.05} value={clip.effects.vignette} onChange={(e) => updateClipEffects(clip.id, { vignette: Number(e.target.value) })} />
                        <span className="tl-field-val">{Math.round(clip.effects.vignette * 100)}%</span>
                      </label>
                      <label className="tl-field">
                        <span>RGB Shift</span>
                        <input type="range" min={0} max={16} step={1} value={clip.effects.chromaticAberration} onChange={(e) => updateClipEffects(clip.id, { chromaticAberration: Number(e.target.value) })} />
                        <span className="tl-field-val">{clip.effects.chromaticAberration}px</span>
                      </label>

                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={clip.effects.pixelArt.enabled}
                          onChange={(e) => updateClipEffects(clip.id, { pixelArt: { ...clip.effects.pixelArt, enabled: e.target.checked } })}
                        />
                        <strong style={{ color: 'var(--cian)' }}>Pixel Art Dialéktico</strong>
                      </label>
                      {clip.effects.pixelArt.enabled && (
                        <>
                          <label className="tl-field">
                            <span>Ancho px</span>
                            <input type="range" min={180} max={640} step={20} value={clip.effects.pixelArt.targetWidth} onChange={(e) => updateClipEffects(clip.id, { pixelArt: { ...clip.effects.pixelArt, targetWidth: Number(e.target.value) } })} />
                            <span className="tl-field-val">{clip.effects.pixelArt.targetWidth}</span>
                          </label>
                          <label className="tl-field">
                            <span>Niveles</span>
                            <input type="range" min={4} max={24} step={1} value={clip.effects.pixelArt.colorLevels} onChange={(e) => updateClipEffects(clip.id, { pixelArt: { ...clip.effects.pixelArt, colorLevels: Number(e.target.value) } })} />
                            <span className="tl-field-val">{clip.effects.pixelArt.colorLevels}</span>
                          </label>
                        </>
                      )}

                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={clip.effects.chromaKey.enabled}
                          onChange={(e) => updateClipEffects(clip.id, { chromaKey: { ...clip.effects.chromaKey, enabled: e.target.checked } })}
                        />
                        Chroma Key clásico (pantalla verde)
                      </label>
                      {clip.effects.chromaKey.enabled && (
                        <>
                          <label className="tl-field">
                            <span>Color</span>
                            <input type="color" value={clip.effects.chromaKey.color} onChange={(e) => updateClipEffects(clip.id, { chromaKey: { ...clip.effects.chromaKey, color: e.target.value } })} />
                            <span className="tl-field-val">{clip.effects.chromaKey.color}</span>
                          </label>
                          <label className="tl-field">
                            <span>Similitud</span>
                            <input type="range" min={0.05} max={0.5} step={0.02} value={clip.effects.chromaKey.similarity} onChange={(e) => updateClipEffects(clip.id, { chromaKey: { ...clip.effects.chromaKey, similarity: Number(e.target.value) } })} />
                            <span className="tl-field-val">{clip.effects.chromaKey.similarity.toFixed(2)}</span>
                          </label>
                        </>
                      )}
                    </details>

                    <details className="tl-accordion">
                      <summary className="tl-section-title">{clip.kind === 'image' ? 'Recorte (Crop)' : 'Recorte (Crop) y Velocidad'}</summary>
                      <label className="tl-field">
                        <span>Arriba</span>
                        <input type="range" min={0} max={40} value={clip.effects.crop.top} onChange={(e) => updateClipEffects(clip.id, { crop: { ...clip.effects.crop, top: Number(e.target.value) } })} />
                        <span className="tl-field-val">{clip.effects.crop.top}%</span>
                      </label>
                      <label className="tl-field">
                        <span>Abajo</span>
                        <input type="range" min={0} max={40} value={clip.effects.crop.bottom} onChange={(e) => updateClipEffects(clip.id, { crop: { ...clip.effects.crop, bottom: Number(e.target.value) } })} />
                        <span className="tl-field-val">{clip.effects.crop.bottom}%</span>
                      </label>
                      {clip.kind !== 'image' && (
                        <label className="tl-field">
                          <span>Velocidad</span>
                          <input type="range" min={0.25} max={4} step={0.25} value={clip.speed} onChange={(e) => updateClipSpeed(clip.id, Number(e.target.value))} />
                          <span className="tl-field-val">{clip.speed}x</span>
                        </label>
                      )}
                    </details>
                  </>
                )}
              </>
            )}
          </>
        )}

        {tab === 'color' && (
          <>
            {!visualClip ? (
              <p style={{ color: 'var(--gris)' }}>Selecciona un clip de video o imagen en el timeline para graduar color y aplicar LUTs `.cube`.</p>
            ) : (
              <>
                <AleacorHistogram
                  exposure={visualClip.color.exposure}
                  contrast={visualClip.color.contrast}
                  saturation={visualClip.color.saturation}
                />

                <div className="tl-section" style={{ marginTop: 10 }}>
                  <h3 className="tl-section-title">Lumetri · {visualClip.name}</h3>
                  {(
                    [
                      { key: 'exposure', label: 'Exposición', min: -0.6, max: 0.6, step: 0.02, val: visualClip.color.exposure },
                      { key: 'contrast', label: 'Contraste', min: 0.2, max: 2, step: 0.05, val: visualClip.color.contrast },
                      { key: 'saturation', label: 'Saturación', min: 0, max: 2, step: 0.05, val: visualClip.color.saturation },
                      { key: 'temperature', label: 'Temp.', min: -1, max: 1, step: 0.05, val: visualClip.color.temperature },
                      { key: 'tint', label: 'Tinte', min: -1, max: 1, step: 0.05, val: visualClip.color.tint },
                      { key: 'highlights', label: 'Altas luces', min: -1, max: 1, step: 0.05, val: visualClip.color.highlights },
                      { key: 'shadows', label: 'Sombras', min: -1, max: 1, step: 0.05, val: visualClip.color.shadows },
                    ] as const
                  ).map((row) => (
                    <label key={row.key} className="tl-field">
                      <span>{row.label}</span>
                      <input
                        type="range"
                        min={row.min}
                        max={row.max}
                        step={row.step}
                        value={row.val}
                        onChange={(e) => updateClipColor(visualClip.id, { [row.key]: Number(e.target.value) })}
                      />
                      <span className="tl-field-val">{row.val.toFixed(2)}</span>
                    </label>
                  ))}
                </div>

                <div className="tl-section">
                  <h3 className="tl-section-title">LUTs 3D (.cube)</h3>
                  <select
                    className="tl-select"
                    style={{ width: '100%', marginBottom: 6 }}
                    value={visualClip.color.lutId ?? ''}
                    onChange={(e) => updateClipColor(visualClip.id, { lutId: e.target.value || null })}
                  >
                    <option value="">Sin LUT</option>
                    {luts.map((lut) => (
                      <option key={lut.id} value={lut.id}>
                        {lut.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="dk-btn-ghost" style={{ width: '100%' }} onClick={() => lutInputRef.current?.click()}>
                    + Subir LUT .cube personalizada
                  </button>
                  <input
                    ref={lutInputRef}
                    type="file"
                    accept=".cube"
                    hidden
                    onChange={(e) => {
                      void handleUploadLut(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              </>
            )}
          </>
        )}

        {tab === 'audio' && (
          <>
            <div className="tl-section">
              <h3 className="tl-section-title">Mezclador de pistas</h3>
              {audioTracks.map((t) => (
                <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <span style={{ width: 28, fontFamily: 'var(--font-pixel)', color: 'var(--verde)' }}>{t.name}</span>
                  <VuMeter db={t.muted ? -60 : 0} muted={t.muted} />
                  <button type="button" className={`tl-mini-btn ${t.muted ? 'active-mute' : ''}`} onClick={() => toggleTrackFlag(t.id, 'muted')}>
                    M
                  </button>
                  <button type="button" className={`tl-mini-btn ${t.solo ? 'active' : ''}`} onClick={() => toggleTrackFlag(t.id, 'solo')}>
                    S
                  </button>
                </div>
              ))}

              <label className="tl-field" style={{ marginTop: 8 }}>
                <span>Master</span>
                <input
                  type="range"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={project.audioMaster?.volumeDb ?? 0}
                  onChange={(e) => updateAudioMaster({ volumeDb: Number(e.target.value) })}
                />
                <span className="tl-field-val">{(project.audioMaster?.volumeDb ?? 0).toFixed(1)} dB</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={project.audioMaster?.normalizeLufs ?? false}
                  onChange={(e) => updateAudioMaster({ normalizeLufs: e.target.checked })}
                />
                Normalizar mezcla ({project.audioMaster?.targetLufs ?? -14} LUFS · YouTube/Reels)
              </label>
            </div>

            {clip && clip.kind === 'audio' ? (
              <div className="tl-section">
                <h3 className="tl-section-title">Clip: {clip.name}</h3>
                <div className="tl-field-kf">
                  <button
                    type="button"
                    className={`tl-kf-btn ${keyframeCount('volumeDb') > 0 ? 'has-kf' : ''}`}
                    title="Keyframe de volumen"
                    onClick={() => addKeyframeNow('volumeDb', clip.audio.volumeDb)}
                  >
                    ◆
                  </button>
                  <span>Volumen</span>
                  <input type="range" min={-36} max={12} step={0.5} value={clip.audio.volumeDb} onChange={(e) => updateClipAudio(clip.id, { volumeDb: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.volumeDb.toFixed(1)} dB</span>
                </div>
                <label className="tl-field">
                  <span>Fade In</span>
                  <input type="range" min={0} max={5} step={0.1} value={clip.audio.fadeInSec} onChange={(e) => updateClipAudio(clip.id, { fadeInSec: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.fadeInSec.toFixed(1)}s</span>
                </label>
                <label className="tl-field">
                  <span>Fade Out</span>
                  <input type="range" min={0} max={5} step={0.1} value={clip.audio.fadeOutSec} onChange={(e) => updateClipAudio(clip.id, { fadeOutSec: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.fadeOutSec.toFixed(1)}s</span>
                </label>
                <label className="tl-field">
                  <span>Curva</span>
                  <select className="tl-select" style={{ gridColumn: 'span 2' }} value={clip.audio.fadeCurve} onChange={(e) => updateClipAudio(clip.id, { fadeCurve: e.target.value as AudioFadeCurve })}>
                    <option value="qsin">Constant Power (qsin)</option>
                    <option value="exp">Exponential Fade (exp)</option>
                    <option value="tri">Linear (tri)</option>
                  </select>
                </label>

                <h3 className="tl-section-title" style={{ marginTop: 8 }}>EQ 3 Bandas & Dinámica</h3>
                <label className="tl-field">
                  <span>Graves</span>
                  <input type="range" min={-12} max={12} step={0.5} value={clip.audio.eqLowDb} onChange={(e) => updateClipAudio(clip.id, { eqLowDb: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.eqLowDb.toFixed(1)} dB</span>
                </label>
                <label className="tl-field">
                  <span>Medios</span>
                  <input type="range" min={-12} max={12} step={0.5} value={clip.audio.eqMidDb} onChange={(e) => updateClipAudio(clip.id, { eqMidDb: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.eqMidDb.toFixed(1)} dB</span>
                </label>
                <label className="tl-field">
                  <span>Agudos</span>
                  <input type="range" min={-12} max={12} step={0.5} value={clip.audio.eqHighDb} onChange={(e) => updateClipAudio(clip.id, { eqHighDb: Number(e.target.value) })} />
                  <span className="tl-field-val">{clip.audio.eqHighDb.toFixed(1)} dB</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={clip.audio.compressor} onChange={(e) => updateClipAudio(clip.id, { compressor: e.target.checked })} />
                  Compresor de voz (-18 dB · 3:1)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12 }}>
                  <input type="checkbox" checked={clip.audio.denoise} onChange={(e) => updateClipAudio(clip.id, { denoise: e.target.checked })} />
                  Reducción de ruido de voz (`afftdn`)
                </label>
              </div>
            ) : (
              <p style={{ color: 'var(--gris)', fontSize: 12 }}>Selecciona un clip de audio (verde) en el timeline para ajustar EQ, fades, compresor y limpieza de voz.</p>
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
                <select className="tl-select" style={{ gridColumn: 'span 2' }} value={whisperModel} onChange={(e) => setWhisperModel(e.target.value as typeof whisperModel)}>
                  <option value="tiny">tiny (ultra rápido)</option>
                  <option value="base">base</option>
                  <option value="small">small (recomendado)</option>
                  <option value="medium">medium</option>
                  <option value="large-v3-turbo">large-v3-turbo (máxima calidad)</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Idioma</span>
                <select className="tl-select" style={{ gridColumn: 'span 2' }} value={whisperLang} onChange={(e) => setWhisperLang(e.target.value)}>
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

              <button type="button" className="dk-btn-ghost" style={{ width: '100%', marginTop: 6 }} disabled={cuttingSilences || !clip} onClick={() => void handleCutSilences()}>
                {cuttingSilences ? 'Analizando silencios...' : 'Cortar silencios automáticamente'}
              </button>
            </div>

            <div className="tl-section">
              <h3 className="tl-section-title">Estilo Dialéktico</h3>
              <label className="tl-field">
                <span>Preset</span>
                <select className="tl-select" style={{ gridColumn: 'span 2' }} value={project.subtitleStyle.preset} onChange={(e) => updateSubtitleStyle({ preset: e.target.value as SubtitlePreset })}>
                  <option value="dialektico-classic">Clásico (Rubik + caja Noche)</option>
                  <option value="dialektico-karaoke">Karaoke palabra por palabra</option>
                  <option value="dialektico-pixel">Pixel art (Determination)</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Posición</span>
                <select className="tl-select" style={{ gridColumn: 'span 2' }} value={project.subtitleStyle.position} onChange={(e) => updateSubtitleStyle({ position: e.target.value as 'bottom' | 'center' | 'top' })}>
                  <option value="bottom">Abajo</option>
                  <option value="center">Centro</option>
                  <option value="top">Arriba</option>
                </select>
              </label>
              <label className="tl-field">
                <span>Tamaño</span>
                <input type="range" min={24} max={84} value={project.subtitleStyle.fontSize} onChange={(e) => updateSubtitleStyle({ fontSize: Number(e.target.value) })} />
                <span className="tl-field-val">{project.subtitleStyle.fontSize}px</span>
              </label>
              <label className="tl-field">
                <span>Resaltado</span>
                <select className="tl-select" style={{ gridColumn: 'span 2' }} value={project.subtitleStyle.highlightColor} onChange={(e) => updateSubtitleStyle({ highlightColor: e.target.value as SubtitleHighlightColor })}>
                  <option value="#3FE0D0">Cian Arcano (#3FE0D0)</option>
                  <option value="#E8B04B">Oro Moneda (#E8B04B)</option>
                  <option value="#FF66CC">Rosa Mmerf (#FF66CC)</option>
                  <option value="#5CCB5F">Verde Poción (#5CCB5F)</option>
                </select>
              </label>
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => void handleExportSubtitles('srt')}>Export .SRT</button>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => void handleExportSubtitles('ass')}>Export .ASS</button>
                <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} onClick={() => srtInputRef.current?.click()}>Import .SRT</button>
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
                <p style={{ color: 'var(--gris)', fontSize: 12 }}>Aún no hay subtítulos.</p>
              ) : (
                project.subtitleCues.map((cue) => (
                  <div key={cue.id} className="tl-subtitle-row">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--oro)' }}>
                      <button type="button" className="tl-mini-btn" style={{ color: 'var(--oro)', borderColor: 'transparent' }} onClick={() => setPlayheadSec(cue.startSec)}>
                        {cue.startSec.toFixed(2)}s → {cue.endSec.toFixed(2)}s
                      </button>
                      <button type="button" className="tl-mini-btn" onClick={() => deleteSubtitleCue(cue.id)}>×</button>
                    </div>
                    <textarea rows={2} value={cue.text} onChange={(e) => updateSubtitleCue(cue.id, { text: e.target.value })} />
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'matting' && (
          <>
            <h3 className="tl-section-title" style={{ color: 'var(--rosa)' }}>Recorte IA · Sin pantalla verde</h3>
            <p style={{ fontSize: 11, color: 'var(--gris)', margin: '0 0 8px' }}>
              Motor activo: <strong style={{ color: 'var(--cian)' }}>{health?.capabilities.mattingProvider ?? 'offline'}</strong>
              {health?.capabilities.rvmModelCached ? ' · RVM en caché' : ''}
            </p>

            {!videoClip ? (
              <p style={{ color: 'var(--gris)', fontSize: 12 }}>Añade o selecciona un clip de video en el timeline.</p>
            ) : (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <input type="checkbox" checked={videoClip.matting.enabled} disabled={!videoClip.matting.alphaUrl} onChange={(e) => updateClipMatting(videoClip.id, { enabled: e.target.checked })} />
                  Activar máscara IA en «{videoClip.name}»
                </label>

                <label className="tl-field">
                  <span>Modo</span>
                  <select className="tl-select" style={{ gridColumn: 'span 2' }} value={videoClip.matting.mode} onChange={(e) => updateClipMatting(videoClip.id, { mode: e.target.value as MattingMode })}>
                    <option value="fast_rvm">Rápido (RobustVideoMatting ONNX)</option>
                    <option value="quality_birefnet">Alta precisión (BiRefNet Lite)</option>
                  </select>
                </label>

                <label className="tl-field">
                  <span>Fondo</span>
                  <select className="tl-select" style={{ gridColumn: 'span 2' }} value={videoClip.matting.backgroundMode} onChange={(e) => updateClipMatting(videoClip.id, { backgroundMode: e.target.value as MattingBgMode })}>
                    <option value="transparent">Transparente (ver pista inferior)</option>
                    <option value="blur">Desenfoque de fondo</option>
                    <option value="color">Color sólido</option>
                  </select>
                </label>

                {videoClip.matting.backgroundMode === 'blur' && (
                  <label className="tl-field">
                    <span>Blur</span>
                    <input type="range" min={2} max={40} value={videoClip.matting.blurStrength} onChange={(e) => updateClipMatting(videoClip.id, { blurStrength: Number(e.target.value) })} />
                    <span className="tl-field-val">{videoClip.matting.blurStrength}px</span>
                  </label>
                )}

                {videoClip.matting.backgroundMode === 'color' && (
                  <label className="tl-field">
                    <span>Color</span>
                    <input type="color" value={videoClip.matting.backgroundColor} onChange={(e) => updateClipMatting(videoClip.id, { backgroundColor: e.target.value })} />
                    <span className="tl-field-val">{videoClip.matting.backgroundColor}</span>
                  </label>
                )}

                <label className="tl-field">
                  <span>Feather</span>
                  <input type="range" min={0} max={20} value={videoClip.matting.featherPx} onChange={(e) => updateClipMatting(videoClip.id, { featherPx: Number(e.target.value) })} />
                  <span className="tl-field-val">{videoClip.matting.featherPx}px</span>
                </label>
                <label className="tl-field">
                  <span>Choke</span>
                  <input type="range" min={-1} max={1} step={0.05} value={videoClip.matting.choke} onChange={(e) => updateClipMatting(videoClip.id, { choke: Number(e.target.value) })} />
                  <span className="tl-field-val">{videoClip.matting.choke.toFixed(2)}</span>
                </label>

                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <button type="button" className="dk-btn-ghost" style={{ flex: 1 }} disabled={previewLoading} onClick={() => void handlePreviewMattingFrame()}>
                    {previewLoading ? 'Probando...' : 'Probar cuadro'}
                  </button>
                  <button
                    type="button"
                    className="dk-btn-primary"
                    style={{ flex: 1.3 }}
                    disabled={matteJob !== null && !['completed', 'failed'].includes(matteJob.status)}
                    onClick={() => void handleProcessFullMatting()}
                  >
                    {matteJob && !['completed', 'failed'].includes(matteJob.status) ? `${Math.round(matteJob.progress * 100)}%` : 'Procesar clip'}
                  </button>
                </div>

                {matteJob && !['completed', 'failed'].includes(matteJob.status) && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: 11, color: 'var(--texto-suave)' }}>
                      {matteJob.status} · {matteJob.framesProcessed}/{matteJob.totalFrames} cuadros
                    </div>
                    <div className="tl-progress-track">
                      <div className="tl-progress-fill" style={{ width: `${Math.round(matteJob.progress * 100)}%`, background: 'var(--rosa)' }} />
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
