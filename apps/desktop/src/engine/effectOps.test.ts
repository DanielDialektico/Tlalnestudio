import { describe, expect, it } from 'vitest';
import { DEFAULT_COLOR, DEFAULT_EFFECTS, type EffectEntry, type SubtitleStyle, type TimelineClip } from '../types/project';
import { computeRgbHistogram } from './cubeLut';
import { clipOps, hasAnimatedEffects } from './effectOps';
import { activeCues, layoutCue } from './subtitleLayout';

const clip = (patch: Partial<TimelineClip>) => ({ color: DEFAULT_COLOR, effects: DEFAULT_EFFECTS, ...patch }) as TimelineClip;
const key = (timeSec: number, value: number) => ({ id: `${timeSec}`, timeSec, value, easing: 'linear' as const });

describe('operaciones de efectos', () => {
  it('un clip sin ajustes no se procesa', () => {
    expect(clipOps(clip({}))).toEqual([]);
  });

  it('deduce el orden de los campos fijos cuando no hay pila', () => {
    const ops = clipOps(
      clip({
        color: { ...DEFAULT_COLOR, temperature: 0.2, lutId: 'x' },
        effects: { ...DEFAULT_EFFECTS, vignette: 0.5, chromaKey: { ...DEFAULT_EFFECTS.chromaKey, enabled: true } },
      })
    );
    expect(ops.map((o) => o.type)).toEqual(['chromaKey', 'lut', 'grade', 'vignette']);
  });

  it('la pila manda, respeta el orden y evalúa los keyframes', () => {
    const effectStack: EffectEntry[] = [
      { id: '1', type: 'vignette', enabled: true, params: {}, keyframes: { amount: [key(0, 0), key(2, 1)] } },
      { id: '2', type: 'sharpen', enabled: false, params: {} },
      { id: '3', type: 'desconocido', enabled: true, params: {} },
      { id: '4', type: 'grade', enabled: true, params: { exposure: 0.3 } },
    ];
    const c = clip({ effectStack, effects: { ...DEFAULT_EFFECTS, sharpen: 1 } });
    expect(hasAnimatedEffects(c)).toBe(true);
    expect(clipOps(c, 0.5)).toMatchObject([
      { type: 'vignette', amount: 0.25 },
      { type: 'grade', exposure: 0.3, contrast: 1 },
    ]);
  });
});

describe('subtítulos', () => {
  const style: SubtitleStyle = { preset: 'dialektico-classic', fontSize: 40, position: 'bottom', highlightColor: '#3FE0D0' };

  it('coloca el cuadro igual que layout_cue en Python', () => {
    // Con medio em por letra: "aaaa bbbb" mide 180 px y cabe en una línea de 1000 px.
    const box = layoutCue([['aaaa', 'bbbb']], style, 1000, 500, (t) => t.length * 0.5)!;
    expect(box).toMatchObject({ x: 385.6, width: 228.8, height: 66, y: 389 });
    expect(box.lines[0].words.map((w) => Math.round(w.x * 10) / 10)).toEqual([412.4, 512.4]);
  });

  it('parte las líneas que no caben y oculta el subtítulo justo al terminar', () => {
    expect(layoutCue([['aaaa', 'bbbb']], style, 250, 500, (t) => t.length * 0.5)!.lines).toHaveLength(2);
    const cue = { id: 'c', trackId: 's', startSec: 1, endSec: 2, text: 'x' };
    expect(activeCues([cue], 1)).toHaveLength(1);
    expect(activeCues([cue], 2)).toHaveLength(0);
  });
});

it('el histograma cuenta los píxeles reales', () => {
  const data = new Uint8ClampedArray(40 * 4);
  for (let i = 0; i < 40; i++) data.set([i < 10 ? 100 : 200, 0, 255, 255], i * 4);
  const h = computeRgbHistogram({ data, width: 40, height: 1 } as ImageData, 64);
  expect(h.r[25]).toBeCloseTo(1 / 3);
  expect(h.r[50]).toBe(1);
  expect(h.g[0]).toBe(1);
  expect(h.b[63]).toBe(1);
});
