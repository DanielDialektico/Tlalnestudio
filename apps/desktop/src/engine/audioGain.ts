import type { MediaAsset, TimelineClip } from '../types/project';

export const MIN_DB = -60;
export const MAX_DB = 12;
const limit = (db: number) => Math.round(Math.min(MAX_DB, Math.max(MIN_DB, db)) * 10) / 10;

export function clipWaveform(clip: TimelineClip, asset?: MediaAsset): number[] {
  const peaks = asset?.waveformPeaks;
  if (!peaks?.length || !asset?.durationSec) return [];
  const perSec = peaks.length / asset.durationSec;
  const from = Math.max(0, Math.floor(clip.sourceInSec * perSec));
  const slice = peaks.slice(from, Math.max(from + 1, Math.ceil(clip.sourceOutSec * perSec)));
  return clip.reversed ? slice.reverse() : slice;
}

/** Pico en dBFS del tramo que usa el clip, sin contar su volumen. `null` si no hay forma de onda o es silencio. */
export function clipPeakDb(clip: TimelineClip, asset?: MediaAsset): number | null {
  const peak = Math.max(0, ...clipWaveform(clip, asset));
  return peak > 0 ? 20 * Math.log10(peak) : null;
}

/** Sube o baja el clip `deltaDb`, también en sus keyframes de volumen. */
export function withGain(clip: TimelineClip, deltaDb: number): TimelineClip {
  const track = clip.keyframes?.volumeDb;
  return {
    ...clip,
    audio: { ...clip.audio, volumeDb: limit(clip.audio.volumeDb + deltaDb) },
    keyframes: track?.length ? { ...clip.keyframes, volumeDb: track.map((k) => ({ ...k, value: limit(k.value + deltaDb) })) } : clip.keyframes,
  };
}
