import type { ClipAudio } from '../types/project';

/**
 * Mezcla del monitor con Web Audio: ecualizador, compresor, volumen y medición real.
 * Los filtros usan las mismas fórmulas que `equalizer` y `acompressor` de FFmpeg en la exportación.
 */

/** Puerto de `acompressor` (threshold=-18dB, ratio=3, attack=20, release=200, knee por defecto, RMS). */
export const COMPRESSOR_WORKLET = `
class TlalneCompressor extends AudioWorkletProcessor {
  constructor() { super(); this.level = 0; }
  process([input], [output]) {
    if (!input.length) return true;
    const T = Math.pow(10, -18 / 20), RATIO = 3, KNEE = 2.82843;
    const thres = Math.log(T), kneeStart = Math.log(T / Math.sqrt(KNEE)), kneeStop = Math.log(T * Math.sqrt(KNEE));
    const startSq = (T / Math.sqrt(KNEE)) ** 2, compressedStop = (kneeStop - thres) / RATIO + thres;
    const attack = Math.min(1, 1 / (20 * sampleRate / 4000)), release = Math.min(1, 1 / (200 * sampleRate / 4000));
    const n = input[0].length;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (const ch of input) s += Math.abs(ch[i]);
      s /= input.length; s *= s;
      this.level += (s - this.level) * (s > this.level ? attack : release);
      let gain = 1;
      if (this.level > startSq) {
        const slope = Math.log(this.level) * 0.5;
        let out = (slope - thres) / RATIO + thres;
        if (slope < kneeStop) {
          const w = kneeStop - kneeStart, t = (slope - kneeStart) / w, m0 = w, m1 = w / RATIO;
          const t2 = t * t, t3 = t2 * t, c2 = -3 * kneeStart - 2 * m0 + 3 * compressedStop - m1, c3 = 2 * kneeStart + m0 - 2 * compressedStop + m1;
          out = c3 * t3 + c2 * t2 + m0 * t + kneeStart;
        }
        gain = Math.exp(out - slope);
      }
      for (let c = 0; c < output.length; c++) output[c][i] = (input[c] || input[0])[i] * gain;
    }
    return true;
  }
}
registerProcessor('tlalne-compressor', TlalneCompressor);
`;

interface Meter {
  input: GainNode;
  analysers: [AnalyserNode, AnalyserNode];
}

export interface ClipChannel {
  /** `pans` son los balances que se aplican en cadena: el del clip y el de su pista. */
  update(audio: ClipAudio, gain: number, pans?: number[]): void;
  disconnect(): void;
}

let context: AudioContext | null = null;
let master: Meter | null = null;
let workletReady = false;
const tracks = new Map<string, Meter>();
const sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
const waiting = new Set<() => void>();
const samples = new Float32Array(2048);

function createMeter(ctx: AudioContext, output: AudioNode): Meter {
  const input = ctx.createGain();
  // Una pista mono debe leerse igual en los dos canales.
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  const split = ctx.createChannelSplitter(2);
  input.connect(output);
  input.connect(split);
  const analysers = [0, 1].map((ch) => {
    const a = ctx.createAnalyser();
    a.fftSize = samples.length;
    split.connect(a, ch);
    return a;
  }) as [AnalyserNode, AnalyserNode];
  return { input, analysers };
}

function getContext(): { ctx: AudioContext; master: Meter } {
  if (!context || !master) {
    context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    master = createMeter(context, context.destination);
    // Una URL data: funciona también en el .exe, que carga la página desde file://; una blob: no siempre.
    const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(COMPRESSOR_WORKLET)}`;
    void context.audioWorklet
      .addModule(url)
      .then(() => {
        workletReady = true;
        waiting.forEach((rebuild) => rebuild());
        waiting.clear();
      })
      .catch((err) => console.error('El compresor no se puede escuchar en el monitor:', err));
  }
  return { ctx: context, master };
}

export function resumeAudio(): void {
  if (context?.state === 'suspended') void context.resume();
}

export function setMasterGain(db: number): void {
  if (master) master.input.gain.value = Math.pow(10, db / 20);
}

/** Ganancia de cada lado con uno o varios balances de -1 (izquierda) a 1 (derecha). */
export function balance(pans: number[]): [number, number] {
  return [pans.reduce((g, p) => g * Math.min(1, 1 - p), 1), pans.reduce((g, p) => g * Math.min(1, 1 + p), 1)];
}

export function connectClip(el: HTMLMediaElement, trackId: string): ClipChannel {
  const { ctx, master: out } = getContext();
  let source = sources.get(el);
  if (!source) {
    source = ctx.createMediaElementSource(el);
    sources.set(el, source);
  }
  let track = tracks.get(trackId);
  if (!track) {
    track = createMeter(ctx, out.input);
    tracks.set(trackId, track);
  }
  const bands = [100, 1000, 8000].map((frequency) => {
    const f = ctx.createBiquadFilter();
    f.type = 'peaking';
    f.frequency.value = frequency;
    f.Q.value = 1;
    f.gain.value = 0;
    return f;
  });
  const volume = ctx.createGain();
  volume.gain.value = 0;
  source.connect(bands[0]).connect(bands[1]).connect(bands[2]);
  // Balance como el de Premiere: atenúa el lado contrario y no toca el otro.
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  const sides = [0, 1].map((ch) => {
    const side = ctx.createGain();
    split.connect(side, ch).connect(merge, 0, ch);
    return side;
  });
  // Un clip mono llega igual a los dos lados.
  volume.channelCount = 2;
  volume.channelCountMode = 'explicit';
  volume.connect(split);
  merge.connect(track.input);

  let compressor: AudioWorkletNode | null = null;
  let wanted = false;
  const last = bands[2];
  const route = () => {
    last.disconnect();
    if (wanted && workletReady) {
      compressor ??= new AudioWorkletNode(ctx, 'tlalne-compressor');
      last.connect(compressor).connect(volume);
    } else {
      last.connect(volume);
      if (wanted) waiting.add(route);
    }
  };
  route();

  return {
    update(audio, gain, pans = []) {
      [audio.eqLowDb, audio.eqMidDb, audio.eqHighDb].forEach((db, i) => {
        bands[i].gain.value = Math.abs(db) > 0.1 ? db : 0;
      });
      volume.gain.setTargetAtTime(gain, ctx.currentTime, 0.008);
      balance(pans).forEach((g, ch) => sides[ch].gain.setTargetAtTime(g, ctx.currentTime, 0.008));
      if (audio.compressor !== wanted) {
        wanted = audio.compressor;
        route();
      }
    },
    disconnect() {
      waiting.delete(route);
      source.disconnect();
      last.disconnect();
      compressor?.disconnect();
      volume.disconnect();
      merge.disconnect();
    },
  };
}

function peakDb(analyser: AnalyserNode): number {
  analyser.getFloatTimeDomainData(samples);
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

/** Picos en dBFS [izquierdo, derecho] de una pista o de la mezcla, tomados del audio que suena. */
export function readLevels(trackId?: string): [number, number] {
  const meter = trackId ? tracks.get(trackId) : master;
  if (!meter) return [-Infinity, -Infinity];
  return [peakDb(meter.analysers[0]), peakDb(meter.analysers[1])];
}
