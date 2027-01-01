import { describe, expect, it } from 'vitest';
import type { MediaAsset, SubtitleCue, TimelineClip } from '../types/project';
import { clipPeakDb, clipWaveform, withGain } from './audioGain';
import { mergeCues, splitCue } from './subtitleOps';

const cue: SubtitleCue = { id: 'a', trackId: 's1', startSec: 0, endSec: 4, text: 'uno dos tres cuatro' };

describe('subtítulos', () => {
  it('parte en el cabezal y une sin perder texto', () => {
    const [a, b] = splitCue(cue, 1, 'b')!;
    expect([a.text, a.endSec, b.text, b.startSec, b.endSec]).toEqual(['uno', 1, 'dos tres cuatro', 1, 4]);
    expect(mergeCues(a, b)).toEqual({ ...cue, words: undefined });
  });
  it('parte a la mitad si el cabezal está fuera, y usa los tiempos de las palabras', () => {
    expect(splitCue(cue, 9, 'b')![0].endSec).toBe(2);
    const words = ['uno', 'dos', 'tres', 'cuatro'].map((word, i) => ({ word, startSec: i ? 3 + i * 0.2 : 0, endSec: i ? 3.2 + i * 0.2 : 0.4 }));
    expect(splitCue({ ...cue, words }, 2, 'b')![0].text).toBe('uno');
    expect(splitCue({ ...cue, text: 'uno' }, 2, 'b')).toBeNull();
  });
});

describe('ganancia', () => {
  const clip = { sourceInSec: 0, sourceOutSec: 1, audio: { volumeDb: 0 }, keyframes: { volumeDb: [{ value: -6 }] } } as unknown as TimelineClip;
  it('dibuja solo la selección de audio en el sentido de reproducción', () => {
    const asset = { durationSec: 2, waveformPeaks: [0.5, 0.25, 1, 1] } as MediaAsset;
    expect(clipWaveform({ ...clip, reversed: true }, asset)).toEqual([0.25, 0.5]);
    expect(clipWaveform(clip, asset)).toEqual([0.5, 0.25]);
  });

  it('mide solo el tramo usado y mueve también los keyframes', () => {
    const asset = { durationSec: 2, waveformPeaks: [0.5, 0.25, 1, 1] } as MediaAsset;
    expect(clipPeakDb(clip, asset)).toBeCloseTo(-6.02, 1);
    const louder = withGain(clip, 6);
    expect([louder.audio.volumeDb, louder.keyframes!.volumeDb![0].value]).toEqual([6, 0]);
  });
});
