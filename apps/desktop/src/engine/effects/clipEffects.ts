import {
  DEFAULT_AUDIO,
  type ClipAudio,
  type ClipColor,
  type ClipEffects,
  type TimelineClip,
} from '../../types/project';

/** Cambio que un efecto hace sobre un clip. */
export interface ClipPatch {
  effects?: Partial<ClipEffects>;
  color?: Partial<ClipColor>;
  audio?: Partial<ClipAudio>;
}

export interface EffectParam {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  /** Factor entre el valor guardado y el que se muestra. */
  unit?: number;
  get: (clip: TimelineClip) => number;
  set: (value: number, clip: TimelineClip) => ClipPatch;
}

export interface ClipEffectDef {
  id: string;
  name: string;
  folder: string;
  media: 'video' | 'audio';
  description: string;
  keywords?: string;
  isActive: (clip: TimelineClip) => boolean;
  /** Valores con los que se nota el efecto al soltarlo sobre un clip. */
  apply: ClipPatch;
  remove: ClipPatch;
  params: EffectParam[];
}

type NumericKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];
type ParamSpec = Omit<EffectParam, 'key' | 'get' | 'set'>;

const aud = (key: NumericKey<ClipAudio>, spec: ParamSpec): EffectParam => ({
  key, ...spec, get: (c) => c.audio[key], set: (v) => ({ audio: { [key]: v } }),
});
/** Ajustes rápidos de la pestaña Audio, que se guardan en `clip.audio`. Los efectos del panel están en `stackEffects.ts`. */
export const CLIP_EFFECTS: ClipEffectDef[] = [
  {
    id: 'compressor', name: 'Compresor (pestaña Audio)', folder: 'Amplitud y compresión', media: 'audio', keywords: 'dinámica voz',
    description: 'Empareja las partes fuertes y suaves de la voz.',
    isActive: (c) => c.audio.compressor, apply: { audio: { compressor: true } }, remove: { audio: { compressor: false } }, params: [],
  },
  {
    id: 'parametric-eq', name: 'Ecualizador (pestaña Audio)', folder: 'Filtro y EC', media: 'audio', keywords: 'eq graves agudos medios',
    description: 'Sube o baja graves, medios y agudos.',
    isActive: (c) => c.audio.eqLowDb !== 0 || c.audio.eqMidDb !== 0 || c.audio.eqHighDb !== 0,
    apply: { audio: { eqLowDb: -2, eqMidDb: 1.5, eqHighDb: 2 } }, remove: { audio: { eqLowDb: 0, eqMidDb: 0, eqHighDb: 0 } },
    params: [
      aud('eqLowDb', { label: 'Graves', min: -12, max: 12, step: 0.1, decimals: 1, suffix: 'dB' }),
      aud('eqMidDb', { label: 'Medios', min: -12, max: 12, step: 0.1, decimals: 1, suffix: 'dB' }),
      aud('eqHighDb', { label: 'Agudos', min: -12, max: 12, step: 0.1, decimals: 1, suffix: 'dB' }),
    ],
  },
  {
    id: 'denoise', name: 'Reducción de ruido (pestaña Audio)', folder: 'Reducción de ruido y restauración', media: 'audio', keywords: 'denoise zumbido fondo',
    description: 'Baja el ruido de fondo constante.',
    isActive: (c) => c.audio.denoise, apply: { audio: { denoise: true } },
    remove: { audio: { denoise: false, denoiseStrength: DEFAULT_AUDIO.denoiseStrength } },
    params: [aud('denoiseStrength', { label: 'Cantidad', min: 0, max: 30, step: 0.1, decimals: 1, suffix: 'dB' })],
  },
];
