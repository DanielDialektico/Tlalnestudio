import { useRef, useState } from 'react';
import { useEditorStore } from '../store/editorStore';
import { resolveWorkerUrl, uploadMediaToWorker, type WorkerHealth } from '../services/workerClient';
import { GRAPHIC_TEMPLATES, type MediaAsset } from '../types/project';

interface MediaBinProps {
  health: WorkerHealth | null;
}

async function readLocalFallbackAsset(file: File): Promise<MediaAsset> {
  const objectUrl = URL.createObjectURL(file);
  const isVideo = file.type.startsWith('video/');
  const isAudio = file.type.startsWith('audio/');
  const kind = isVideo ? 'video' : isAudio ? 'audio' : 'image';
  let durationSec = 5;
  let width: number | null = null;
  let height: number | null = null;

  if (isVideo || isAudio) {
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.preload = 'metadata';
    el.src = objectUrl;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      el.onloadedmetadata = done;
      el.onerror = done;
      setTimeout(done, 2500);
    });
    if (Number.isFinite(el.duration) && el.duration > 0) {
      durationSec = Math.round(el.duration * 1000) / 1000;
    }
    if (el instanceof HTMLVideoElement && el.videoWidth > 0) {
      width = el.videoWidth;
      height = el.videoHeight;
    }
  }

  return {
    id: `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    kind,
    sourcePath: file.name,
    durationSec,
    width,
    height,
    fps: 30,
    hasVideo: isVideo || kind === 'image',
    hasAudio: isVideo || isAudio,
    localObjectUrl: objectUrl,
    streamUrl: objectUrl,
  };
}

export function MediaBin({ health }: MediaBinProps) {
  const [subTab, setSubTab] = useState<'media' | 'templates'>('media');
  const assets = useEditorStore((s) => s.project.assets);
  const overlays = useEditorStore((s) => s.project.overlays ?? []);
  const importAsset = useEditorStore((s) => s.importAsset);
  const addClipToTrack = useEditorStore((s) => s.addClipToTrack);
  const addOverlayFromTemplate = useEditorStore((s) => s.addOverlayFromTemplate);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      for (const file of Array.from(fileList)) {
        if (health) {
          try {
            const uploaded = await uploadMediaToWorker(file);
            importAsset(uploaded);
            continue;
          } catch (err) {
            setStatusMessage(`Worker rechazó ${file.name}, usando modo local: ${(err as Error).message}`);
          }
        }
        const fallback = await readLocalFallbackAsset(file);
        importAsset(fallback);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <aside className="tl-panel">
      <div className="tl-tabs-row" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'media'}
          className={`tl-tab-btn ${subTab === 'media' ? 'active' : ''}`}
          onClick={() => setSubTab('media')}
        >
          Medios
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'templates'}
          className={`tl-tab-btn ${subTab === 'templates' ? 'active' : ''}`}
          onClick={() => setSubTab('templates')}
        >
          Plantillas
        </button>
      </div>

      <div className="tl-panel-body dk-scrollbar">
        {subTab === 'media' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button className="dk-btn-ghost" type="button" onClick={() => inputRef.current?.click()} disabled={importing}>
                {importing ? 'Importando...' : '+ Importar medios'}
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="video/*,audio/*,image/*"
                multiple
                hidden
                onChange={(e) => {
                  void handleFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            <div
              className={`tl-dropzone ${isDragOver ? 'dragover' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                void handleFiles(e.dataTransfer.files);
              }}
            >
              Arrastra video, audio o imagen aquí
              <div style={{ fontSize: 11, color: 'var(--gris)', marginTop: 2 }}>
                {health ? 'Ingesta FFmpeg + miniaturas + waveform' : 'Modo preview local del navegador'}
              </div>
            </div>

            {assets.length === 0 ? (
              <div className="tl-empty-mmerf">
                <img src="/brand/characters/mmerf.png" alt="Mmerf" className="dk-pixel-icon" />
                <div className="dk-dialog dk-dialog--mmerf" style={{ flex: 1 }}>
                  <span className="dk-tab dk-tab--rosa">Mmerf</span>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--texto-suave)' }}>
                    El baúl está vacío. Importa un clip o prueba las plantillas <strong>Códice Pixel</strong>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="tl-asset-list">
                {assets.map((asset) => {
                  const thumb = resolveWorkerUrl(asset.thumbnailUrl);
                  return (
                    <div key={asset.id} className="tl-asset-item">
                      {thumb ? (
                        <img src={thumb} alt={asset.name} className="tl-asset-thumb" />
                      ) : (
                        <div className="tl-asset-thumb">
                          <img
                            src={asset.kind === 'audio' ? '/brand/icons/sonido.png' : '/brand/icons/programacion.png'}
                            alt=""
                            className="dk-pixel-icon"
                            width={20}
                            height={20}
                          />
                        </div>
                      )}
                      <div className="tl-asset-meta">
                        <div className="tl-asset-name" title={asset.name}>
                          {asset.name}
                        </div>
                        <div className="tl-asset-sub">
                          {asset.durationSec.toFixed(1)}s
                          {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                          {asset.hasAudio && asset.hasVideo ? ' · V+A' : ''}
                        </div>
                      </div>
                      <button type="button" className="dk-btn-ghost" title="Añadir al timeline" onClick={() => addClipToTrack(asset.id)}>
                        + TL
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11, color: 'var(--gris)' }}>
              Plantillas reutilizables <strong>Códice Pixel</strong> (se renderizan con muesca oficial y sprites Griseam).
            </div>
            {GRAPHIC_TEMPLATES.map((tpl) => (
              <div key={tpl.kind} className="tl-template-card" style={{ borderLeftColor: tpl.defaultAccent }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--font-pixel)', fontSize: 13 }}>{tpl.label}</div>
                  <div style={{ fontSize: 11, color: 'var(--gris)' }}>{tpl.description}</div>
                </div>
                <button type="button" className="dk-btn-ghost" onClick={() => addOverlayFromTemplate(tpl.kind)}>
                  + Poner
                </button>
              </div>
            ))}

            {overlays.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div className="tl-section-title">En el timeline ({overlays.length})</div>
                {overlays.map((ov) => (
                  <button
                    key={ov.id}
                    type="button"
                    className="dk-btn-ghost"
                    style={{ width: '100%', textAlign: 'left', marginBottom: 4, borderLeft: `3px solid ${ov.accentColor}` }}
                    onClick={() => setSelectedOverlayId(ov.id)}
                  >
                    {ov.title} · {ov.startSec.toFixed(1)}s
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
