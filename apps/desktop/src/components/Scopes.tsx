import { useEffect, useRef } from 'react';
import { readLevels } from '../engine/audioEngine';
import { computeRgbHistogram } from '../engine/cubeLut';
import { drawProgram } from '../engine/programFrame';
import { useEditorStore } from '../store/editorStore';

const BINS = 64;
const SCOPE_WIDTH = 256;

/** Histograma RGB de lo que muestra el Monitor de Programa, sin plantillas ni subtítulos. */
export function ProgramHistogram() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const { settings } = useEditorStore.getState().project;
    const frame = document.createElement('canvas');
    frame.width = SCOPE_WIDTH;
    frame.height = Math.max(2, Math.round((SCOPE_WIDTH * settings.height) / settings.width));
    const source = frame.getContext('2d', { willReadFrequently: true });
    const target = canvasRef.current?.getContext('2d');
    if (!source || !target) return;

    const measure = () => {
      const { project, playheadSec } = useEditorStore.getState();
      const { width, height } = target.canvas;
      target.globalCompositeOperation = 'source-over';
      target.clearRect(0, 0, width, height);
      if (drawProgram(source, project, playheadSec) === 0) return;
      const h = computeRgbHistogram(source.getImageData(0, 0, frame.width, frame.height), BINS);
      target.globalCompositeOperation = 'lighter';
      for (const [bins, color] of [[h.r, '#D8323C'], [h.g, '#3FAE45'], [h.b, '#3C6CE0']] as const) {
        target.fillStyle = color;
        bins.forEach((v, i) => target.fillRect((i * width) / BINS, height * (1 - v), width / BINS, height * v));
      }
    };
    measure();
    // Medir cinco veces por segundo basta para graduar y no frena la reproducción.
    const timer = window.setInterval(measure, 200);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="tl-scope-box">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <img src="./brand/characters/aelacor_1.png" alt="Aleacor" className="dk-pixel-icon" width={28} />
        <span className="dk-tab" style={{ background: 'var(--verde)', color: 'var(--noche)', fontSize: 11, padding: '1px 7px' }}>
          Aleacor · Scope RGB
        </span>
      </div>
      <canvas
        ref={canvasRef}
        width={256}
        height={72}
        aria-label="Histograma RGB del fotograma actual"
        style={{ width: '100%', height: 72, background: 'var(--noche)', display: 'block' }}
      />
    </div>
  );
}

/** Llama a `paint` con los picos medidos, en dBFS, mientras el componente está en pantalla. */
function useLevels(trackId: string | undefined, paint: (levels: [number, number]) => void) {
  const latest = useRef(paint);
  latest.current = paint;
  useEffect(() => {
    let raf = 0;
    let shown: [number, number] = [-Infinity, -Infinity];
    let last = performance.now();
    const tick = (now: number) => {
      // El pico sube al instante y baja 24 dB por segundo.
      const fall = ((now - last) / 1000) * 24;
      last = now;
      const read = readLevels(trackId);
      shown = [Math.max(read[0], shown[0] - fall), Math.max(read[1], shown[1] - fall)];
      latest.current(shown);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trackId]);
}

export function TrackMeter({ trackId }: { trackId: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLevels(trackId, ([l, r]) => {
    const lit = Math.ceil(((Math.max(l, r) + 48) / 48) * 12);
    ref.current?.childNodes.forEach((node, i) => {
      const color = i >= 11 ? '#B90101' : i >= 8 ? '#E8B04B' : '#5CCB5F';
      (node as HTMLElement).style.background = i < lit ? color : 'var(--carbon)';
    });
  });
  return (
    <div ref={ref} className="tl-vu-bar" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => (
        <span key={i} className="tl-vu-seg" />
      ))}
    </div>
  );
}

const DB_MARKS = [0, -6, -12, -18, -24, -30, -36, -42, -48, -54];
const SEGMENTS = 27;
const DB_PER_SEGMENT = 54 / SEGMENTS;

/** Medidor maestro: picos reales de la mezcla, en la misma escala que las marcas. */
export function AudioMasterMeter() {
  const masterDb = useEditorStore((s) => s.project.audioMaster?.volumeDb ?? 0);
  const columns = useRef<(HTMLDivElement | null)[]>([]);
  useLevels(undefined, (levels) => {
    levels.forEach((db, ch) => {
      columns.current[ch]?.childNodes.forEach((node, i) => {
        const floor = -(i + 1) * DB_PER_SEGMENT;
        const lit = db > floor;
        const color = floor >= -4 ? '#B90101' : floor >= -12 ? '#E8B04B' : '#5CCB5F';
        const el = node as HTMLElement;
        el.style.background = lit ? color : '#1d1522';
        el.style.opacity = lit ? '1' : '0.7';
      });
    });
  });
  return (
    <aside className="tl-db-meter" aria-label="Medidor de audio Master en dB" title={`Master Audio (${masterDb.toFixed(1)} dB)`}>
      <div className="tl-db-bars">
        {[0, 1].map((ch) => (
          <div key={ch} className="tl-db-col" ref={(el) => void (columns.current[ch] = el)}>
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <span key={i} className="tl-db-seg" />
            ))}
          </div>
        ))}
        <div className="tl-db-scale">
          {DB_MARKS.map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
        </div>
      </div>
      <div className="tl-db-footer">dB</div>
    </aside>
  );
}
