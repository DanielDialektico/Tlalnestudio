import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, type GraphicOverlay } from '../types/project';
import { computeTextLayout } from './textLayout';

const text: GraphicOverlay = {
  id: 't', kind: 'text', title: 'Año\nIII', subtitle: '', character: 'none', accentColor: '#FF66CC', startSec: 0, durationSec: 5, x: 20, y: -10, scale: 1,
  textStyle: { ...DEFAULT_TEXT_STYLE, size: 80, align: 'left', shadowDistance: 200, shadowAngle: 180 },
};
const layout = (patch: Partial<GraphicOverlay> = {}) => computeTextLayout({ ...text, ...patch }, 1280, 720, (t, size) => t.length * size * 0.5);

describe('texto libre', () => {
  it('coloca el ancla y las líneas base donde las dibuja overlays.py', () => {
    const l = layout();
    expect(l.anchorX).toBe(660);
    expect(l.lines.map((x) => Math.round(x.baseline))).toEqual([330, 426]);
    expect([Math.round(l.shadow.x), Math.round(l.shadow.y)]).toEqual([0, 200]);
    expect(l.box).toMatchObject({ x: 640, width: 160 });
  });

  it('alinea respecto al ancla y escala todas las medidas', () => {
    const style = { ...text.textStyle!, strokeWidth: 4 };
    expect(layout({ textStyle: { ...style, align: 'right' } }).box.x).toBe(660 - 120 - 20);
    const big = layout({ scale: 2, textStyle: style });
    expect([big.size, big.stroke, big.shadow.y]).toEqual([160, 8, 400]);
  });

  it('una fuente sin negrita ni cursiva no las finge', () => {
    const { style } = layout({ textStyle: { ...text.textStyle!, font: 'Determination Mono', bold: true, italic: true } });
    expect([style.bold, style.italic]).toEqual([false, false]);
  });
});
