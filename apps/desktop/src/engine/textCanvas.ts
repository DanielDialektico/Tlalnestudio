import type { GraphicOverlay, TextStyle } from '../types/project';
import { computeTextLayout, cssFamily } from './textLayout';

let ruler: CanvasRenderingContext2D | null = null;

function canvasFont(size: number, style: TextStyle): string {
  const pixelFont = getComputedStyle(document.documentElement).getPropertyValue('--font-pixel');
  return `${style.italic ? 'italic ' : ''}${style.bold ? 700 : 400} ${size}px ${cssFamily(style.font).replace('var(--font-pixel)', pixelFont)}`;
}

export function measureTextLine(text: string, size: number, style: TextStyle): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * size * 0.55;
  ruler.font = canvasFont(size, style);
  return ruler.measureText(text).width;
}

/** Dibuja un texto libre en un lienzo medido en píxeles del proyecto. */
export function drawTextOverlay(ctx: CanvasRenderingContext2D, overlay: GraphicOverlay, frameW: number, frameH: number): void {
  const { style, size, stroke, anchorX, lines, shadow, box } = computeTextLayout(overlay, frameW, frameH, measureTextLine);
  ctx.save();
  ctx.font = canvasFont(size, style);
  ctx.fontKerning = 'auto';
  ctx.textAlign = style.align;
  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke * 2;
  if (style.backgroundOpacity > 0) {
    ctx.globalAlpha = style.backgroundOpacity;
    ctx.fillStyle = style.backgroundColor;
    ctx.fillRect(box.x, box.y, box.width, box.height);
  }
  const glyphs = (target: CanvasRenderingContext2D, dx: number, dy: number, fill: string, line: string) => {
    target.fillStyle = fill;
    target.strokeStyle = line;
    if (stroke > 0) lines.forEach((l) => target.strokeText(l.text, anchorX + dx, l.baseline + dy));
    lines.forEach((l) => target.fillText(l.text, anchorX + dx, l.baseline + dy));
  };
  if (style.shadowOpacity > 0) {
    // Trazo y relleno se juntan antes de aplicar la opacidad, para que no se sumen.
    const layer = document.createElement('canvas');
    layer.width = ctx.canvas.width;
    layer.height = ctx.canvas.height;
    const lctx = layer.getContext('2d');
    if (lctx) {
      lctx.setTransform(ctx.getTransform());
      Object.assign(lctx, { font: ctx.font, textAlign: ctx.textAlign, lineJoin: ctx.lineJoin, lineWidth: ctx.lineWidth });
      glyphs(lctx, shadow.x, shadow.y, style.shadowColor, style.shadowColor);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = style.shadowOpacity;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  glyphs(ctx, 0, 0, style.color, style.strokeColor);
  ctx.restore();
}
