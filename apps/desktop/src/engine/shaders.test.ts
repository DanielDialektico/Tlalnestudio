import { describe, expect, it } from 'vitest';
import { AUDIO_EFFECTS, SHADER_EFFECTS, SHADER_TRANSITIONS, effectCode, shaderUniforms, transitionCode } from './shaders';

/** Los que pone el monitor en todos los sombreadores: un ajuste con el mismo nombre los pisaría. */
const INTERNAL = ['flip_y', 'grow_uv', 'grow', 'px', 'time', 'duration', 'stage', 'progress', 'image', 'imageA', 'imageB'];

describe('catálogo de sombreadores', () => {
  it('ningún ajuste repite un nombre interno ni se queda sin control', () => {
    for (const [catalog, code] of [[AUDIO_EFFECTS, (def: { code: string }) => def.code.replace(/^float/gm, 'uniform float')], [SHADER_EFFECTS, effectCode], [SHADER_TRANSITIONS, transitionCode]] as const) {
      expect(catalog.size).toBeGreaterThan(45);
      for (const def of catalog.values()) {
        const source = code(def);
        for (const p of def.params) {
          const declared = source.match(new RegExp(`uniform [^;]*\\b${p.key}\\b`, 'g')) ?? [];
          expect(declared, `${def.id}.${p.key}`).toHaveLength(1);
          expect(INTERNAL, `${def.id}.${p.key}`).not.toContain(p.key);
          const value = def.defaults[p.key];
          if (p.kind === 'number') expect(Number(value) >= p.min && Number(value) <= p.max, `${def.id}.${p.key}`).toBe(true);
          if (p.kind === 'color') expect(value).toMatch(/^#[0-9A-F]{6}$/i);
          if (p.kind === 'select') expect(p.options[Number(value)], `${def.id}.${p.key}`).toBeDefined();
        }
        expect(Object.values(shaderUniforms(def, {})).flat().every(Number.isFinite), def.id).toBe(true);
      }
    }
  });
});
