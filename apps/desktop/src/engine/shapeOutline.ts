import type { GraphicOverlay, ShapeStyle } from '../types/project';
import type { Point } from './monitorTransform';

/** Contorno de una forma en píxeles del encuadre. Espejo de `shape_outline.py`: si cambias uno, cambia el otro. */
export function shapeOutline(overlay: Pick<GraphicOverlay, 'x' | 'y'>, shape: ShapeStyle, frameW: number, frameH: number): Point[] {
  const w = shape.width / 2;
  const h = shape.height / 2;
  const local: Point[] = [];
  if (shape.type === 'ellipse') {
    for (let i = 0; i < 120; i += 1) local.push({ x: w * Math.cos((i * Math.PI) / 60), y: h * Math.sin((i * Math.PI) / 60) });
  } else if (shape.type === 'polygon') {
    const sides = Math.min(12, Math.max(3, Math.round(shape.sides)));
    for (let i = 0; i < sides; i += 1) local.push({ x: w * Math.sin((i * 2 * Math.PI) / sides), y: -h * Math.cos((i * 2 * Math.PI) / sides) });
  } else {
    const r = Math.min(Math.max(0, shape.radius), w, h);
    [[w - r, h - r, 0], [r - w, h - r, 90], [r - w, r - h, 180], [w - r, r - h, 270]].forEach(([cx, cy, from]) => {
      for (let i = 0; i <= (r > 0 ? 16 : 0); i += 1) {
        const a = ((from + (i * 90) / 16) * Math.PI) / 180;
        local.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
      }
    });
  }
  const a = (shape.rotation * Math.PI) / 180;
  return local.map((p) => ({
    x: frameW / 2 + overlay.x + p.x * Math.cos(a) - p.y * Math.sin(a),
    y: frameH / 2 + overlay.y + p.x * Math.sin(a) + p.y * Math.cos(a),
  }));
}

export function drawShapeOverlay(ctx: CanvasRenderingContext2D, overlay: GraphicOverlay, frameW: number, frameH: number): void {
  const s = overlay.shape;
  if (!s) return;
  ctx.save();
  ctx.beginPath();
  shapeOutline(overlay, s, frameW, frameH).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.globalAlpha = s.fillOpacity;
  ctx.fillStyle = s.fill;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineJoin = 'round';
  ctx.lineWidth = s.strokeWidth;
  ctx.strokeStyle = s.strokeColor;
  if (s.strokeWidth > 0) ctx.stroke();
  ctx.restore();
}
