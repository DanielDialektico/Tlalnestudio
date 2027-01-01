import { describe, expect, it } from 'vitest';
import { createEmptyProject, makeDefaultClipFields } from '../store/editorStore';
import type { MediaAsset, TimelineClip } from '../types/project';
import { expandCuts, nextAtCut } from './cutTransitions';
import { projectForExport } from './sequence';
import { splitClips } from './timelineOps';

const asset = { id: 'v', kind: 'video', durationSec: 10, width: 1920, height: 1080 } as MediaAsset;
const clip = (id: string, startSec: number, sourceInSec: number, extra: Partial<TimelineClip> = {}): TimelineClip => ({
  ...makeDefaultClipFields(), id, assetId: 'v', trackId: 'v1', kind: 'video', name: id, startSec, durationSec: 4,
  sourceInSec, sourceOutSec: sourceInSec + 4, linkedClipId: null, speed: 1, ...extra,
});
const cutOut = { type: 'cross-dissolve' as const, durationSec: 1, align: 'center' as const, nextId: 'b' };
const make = (...clips: TimelineClip[]) => ({ ...createEmptyProject(), assets: [asset], clips });

describe('transición en el corte', () => {
  it('encima los dos clips medio segundo a cada lado', () => {
    const [a, b] = expandCuts(make(clip('a', 0, 0, { cutOut }), clip('b', 4, 2)));
    expect([a.durationSec, a.sourceOutSec, a.transitionOut.type]).toEqual([4.5, 4.5, 'none']);
    expect([b.startSec, b.sourceInSec, b.durationSec, b.transitionIn.durationSec]).toEqual([3.5, 1.5, 4.5, 1]);
  });
  it('congela el borde si falta material y no cambia si se despegan', () => {
    const [, b] = expandCuts(make(clip('a', 0, 0, { cutOut }), clip('b', 4, 0.2)));
    expect([b.startSec, b.sourceInSec, b.holdStartSec]).toEqual([3.5, 0, 0.3]);
    const apart = make(clip('a', 0, 0, { cutOut }), clip('b', 5, 2));
    expect(expandCuts(apart)).toEqual(apart.clips);
  });
  it('suma los dos clips cuando el que entra no tapa el cuadro', () => {
    const small = clip('b', 4, 2, { transform: { ...makeDefaultClipFields().transform, scale: 0.5 } });
    const [a, b] = expandCuts(make(clip('a', 0, 0, { cutOut }), small));
    expect([a.transitionOut.type, b.effects.blendMode]).toEqual(['cross-dissolve', 'plus-lighter']);
  });
  it('al dividir, la transición se queda con el trozo pegado al corte', () => {
    const clips = splitClips([clip('a', 0, 0, { cutOut }), clip('b', 4, 2)], new Set(['a']), 2, () => 'c');
    expect(clips.map((c) => c.cutOut?.nextId)).toEqual([undefined, 'b', undefined]);
    expect(nextAtCut(clips, clips[1])?.id).toBe('b');
  });
  it('exportar un rango que empieza en medio conserva la duración', () => {
    const out = projectForExport(make(clip('a', 0, 0, { cutOut }), clip('b', 4, 0.2)), { inSec: 3.6, outSec: 6 });
    expect(out.clips.map((c) => [c.startSec, c.durationSec])).toEqual([[0, 0.9], [0, 2.4]]);
    expect(out.clips[1].holdStartSec).toBeCloseTo(0.2);
  });
});
