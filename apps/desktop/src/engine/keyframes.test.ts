import { describe, expect, it } from 'vitest';
import { applyEasing, buildAnimationPreset, evaluateClipStateAtTime, evaluateTrackValue, solveCubicBezier } from './keyframes';
import { parseCubeLut } from './cubeLut';
import { createEmptyProject } from '../store/editorStore';
import {
  DEFAULT_AUDIO,
  DEFAULT_COLOR,
  DEFAULT_EFFECTS,
  DEFAULT_MATTING,
  DEFAULT_TRANSFORM,
  DEFAULT_TRANSITION,
  type TimelineClip,
} from '../types/project';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'c1',
    assetId: 'a1',
    trackId: 'v1',
    kind: 'video',
    name: 'clip',
    startSec: 0,
    durationSec: 4,
    sourceInSec: 0,
    sourceOutSec: 4,
    linkedClipId: null,
    speed: 1,
    reversed: false,
    freezeFrameSec: null,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_AUDIO },
    color: { ...DEFAULT_COLOR },
    effects: { ...DEFAULT_EFFECTS, chromaKey: { ...DEFAULT_EFFECTS.chromaKey }, pixelArt: { ...DEFAULT_EFFECTS.pixelArt }, crop: { ...DEFAULT_EFFECTS.crop } },
    matting: { ...DEFAULT_MATTING },
    transitionIn: { ...DEFAULT_TRANSITION },
    transitionOut: { ...DEFAULT_TRANSITION },
    keyframes: {},
    ...overrides,
  };
}

describe('keyframes & Bézier engine', () => {
  it('solves cubic-bezier endpoints and monotonic midpoint', () => {
    expect(solveCubicBezier(0, 0.42, 0, 0.58, 1)).toBeCloseTo(0, 4);
    expect(solveCubicBezier(1, 0.42, 0, 0.58, 1)).toBeCloseTo(1, 4);
    expect(solveCubicBezier(0.5, 0.42, 0, 0.58, 1)).toBeCloseTo(0.5, 2);
    expect(applyEasing(0.25, 'ease-in')).toBeLessThan(0.25);
    expect(applyEasing(0.25, 'ease-out')).toBeGreaterThan(0.25);
    expect(applyEasing(0.7, 'hold')).toBe(0);
  });

  it('interpolates linear and hold keyframes accurately', () => {
    const kfs = [
      { id: '1', timeSec: 0, value: 0, easing: 'linear' as const },
      { id: '2', timeSec: 2, value: 100, easing: 'hold' as const },
      { id: '3', timeSec: 4, value: 200, easing: 'linear' as const },
    ];
    expect(evaluateTrackValue(kfs, 1, -1)).toBeCloseTo(50, 2);
    expect(evaluateTrackValue(kfs, 3, -1)).toBeCloseTo(100, 2);
    expect(evaluateTrackValue(kfs, 4, -1)).toBeCloseTo(200, 2);
  });

  it('evaluates animation presets and transition progress', () => {
    const clip = makeClip({
      transitionIn: { type: 'cross-dissolve', durationSec: 1.0 },
      transitionOut: { type: 'dip-to-black', durationSec: 1.0 },
    });
    clip.keyframes = buildAnimationPreset(clip, 'zoom-in-smooth');

    const startState = evaluateClipStateAtTime(clip, 0.5);
    expect(startState.inProgress).toBeCloseTo(0.5, 2);
    expect(startState.outProgress).toBe(1);
    expect(startState.scale).toBeGreaterThan(1.0);

    const endState = evaluateClipStateAtTime(clip, 3.5);
    expect(endState.outProgress).toBeCloseTo(0.5, 2);
    expect(endState.scale).toBeGreaterThan(1.1);
  });

  it('parses a minimal valid .cube 3D LUT', () => {
    const lines = ['TITLE "Identity"', 'LUT_3D_SIZE 2'];
    for (let b = 0; b <= 1; b++) {
      for (let g = 0; g <= 1; g++) {
        for (let r = 0; r <= 1; r++) {
          lines.push(`${r} ${g} ${b}`);
        }
      }
    }
    const parsed = parseCubeLut(lines.join('\n'));
    expect(parsed).not.toBeNull();
    expect(parsed!.size).toBe(2);
    expect(parsed!.data.length).toBe(24);
    expect(createEmptyProject('x').schemaVersion).toBe('1.2.0');
  });
});
