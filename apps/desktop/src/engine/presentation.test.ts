import { describe, expect, it } from 'vitest';
import { getProjectDuration } from '../store/editorStore';
import {
  DEFAULT_AUDIO,
  DEFAULT_COLOR,
  DEFAULT_EFFECTS,
  DEFAULT_MATTING,
  DEFAULT_TRANSFORM,
  DEFAULT_TRANSITION,
  type GraphicOverlay,
  type TimelineClip,
} from '../types/project';
import { computeOverlayLayout } from './overlayLayout';
import { computeClipPresentation, computeFadeMultiplier, fadeGain } from './presentation';

const clip = (patch: Partial<TimelineClip>): TimelineClip => ({
  id: 'c', assetId: 'a', trackId: 'v1', kind: 'video', name: 'c', startSec: 0, durationSec: 2, sourceInSec: 0, sourceOutSec: 2,
  linkedClipId: null, speed: 1, reversed: false, freezeFrameSec: null, transform: DEFAULT_TRANSFORM, audio: DEFAULT_AUDIO,
  color: DEFAULT_COLOR, effects: DEFAULT_EFFECTS, matting: DEFAULT_MATTING, transitionIn: DEFAULT_TRANSITION,
  transitionOut: DEFAULT_TRANSITION, keyframes: {}, ...patch,
});

const outro: GraphicOverlay = {
  id: 'o', kind: 'outro-dialektico', title: 'Fin', subtitle: '', character: 'none', accentColor: '#730303',
  startSec: 2, durationSec: 4, x: 10, y: 0, scale: 1,
};

describe('presentación del monitor igual a la exportación', () => {
  it('oscurece con dip-to-black en vez de transparentar', () => {
    const { style } = computeClipPresentation(clip({ transitionIn: { type: 'dip-to-black', durationSec: 1 } }), 0.4, 1920);
    expect(style.opacity).toBe(1);
    expect(style.filter).toContain('brightness(0.4000)');
  });

  it('desliza el ancho completo del proyecto', () => {
    const { style } = computeClipPresentation(clip({ transitionIn: { type: 'slide-left', durationSec: 1 } }), 0.5, 1920);
    expect(style.transform).toContain('translate(960px');
  });

  it('conserva el recorte durante un wipe', () => {
    const effects = { ...DEFAULT_EFFECTS, crop: { top: 10, right: 0, bottom: 0, left: 20 } };
    const { style } = computeClipPresentation(clip({ effects, transitionIn: { type: 'wipe-left', durationSec: 1 } }), 0.5, 1920);
    expect(style.clipPath).toBe('inset(10% 50% 0% 20%)');
  });

  it('usa la curva de fundido elegida, con las fórmulas de afade', () => {
    expect(fadeGain('tri', 0.5)).toBe(0.5);
    expect(fadeGain('qsin', 0.5)).toBeCloseTo(0.7071, 4);
    expect(fadeGain('exp', 0.5)).toBeCloseTo(0.00316, 4);
    expect(computeFadeMultiplier({ ...DEFAULT_AUDIO, fadeInSec: 1 }, 1.5, 4)).toBe(1);
  });

  it('cuenta los cierres en la duración y los coloca en píxeles del proyecto', () => {
    expect(getProjectDuration([clip({})], [], [outro])).toBe(6);
    const l = computeOverlayLayout(outro, 1280, 720, null);
    expect([l.x, l.y, l.width, l.height]).toEqual([330, 280, 640, 160]);
  });

  it('mide el recorte sobre la imagen y no sobre las franjas vacías', () => {
    const effects = { ...DEFAULT_EFFECTS, crop: { top: 10, right: 0, bottom: 0, left: 50 } };
    const { style } = computeClipPresentation(clip({ effects }), 1, 1920, { width: 0.4, height: 1 });
    expect(style.clipPath).toBe('inset(10% 0% 0% 50%)');
  });
});
