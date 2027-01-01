import type { GraphicOverlay } from '../types/project';

export interface OverlayLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  barWidth: number;
  barHeight: number;
  notchWidth: number;
  notchHeight: number;
  character: { x: number; y: number; height: number } | null;
  textX: number;
  titleY: number;
  titleSize: number;
  subtitleY: number;
  subtitleSize: number;
}

/**
 * Geometría de una plantilla G1 en píxeles del proyecto.
 * Es el espejo de `render_overlay_png` en `tlalne_worker/overlays.py`: si cambias una, cambia la otra.
 * `characterAspect` es ancho / alto del personaje.
 */
export function computeOverlayLayout(
  ov: GraphicOverlay,
  frameW: number,
  frameH: number,
  characterAspect: number | null
): OverlayLayout {
  const sc = Math.max(0.4, frameW / 1280) * Math.max(0.5, ov.scale);
  const px = (v: number) => Math.round(v * sc);
  const size = (w: number, h: number): [number, number] => [
    Math.max(120, Math.min(frameW - 40, px(w))),
    Math.max(48, Math.min(frameH - 40, px(h))),
  ];

  let width: number;
  let height: number;
  let x: number;
  let y: number;
  if (ov.kind === 'title-card' || ov.kind === 'outro-dialektico') {
    [width, height] = ov.kind === 'title-card' ? size(760, 190) : size(640, 160);
    x = (frameW - width) / 2;
    y = (frameH - height) / 2;
  } else if (ov.kind === 'chapter-badge') {
    [width, height] = size(360, 76);
    x = 48 * sc;
    y = 44 * sc;
  } else if (ov.kind === 'rpg-dialog') {
    [width, height] = size(820, 148);
    x = (frameW - width) / 2;
    y = frameH - height - 52 * sc;
  } else {
    [width, height] = size(520, 108);
    x = 52 * sc;
    y = frameH - height - 68 * sc;
  }

  const barWidth = Math.max(4, px(8));
  const barHeight = Math.max(4, px(6));
  let textX = barWidth + px(22);
  let character: OverlayLayout['character'] = null;
  if (characterAspect) {
    const charH = Math.max(32, height - px(24));
    const charW = Math.max(24, Math.round(charH * characterAspect));
    character = { x: barWidth + px(10), y: Math.floor((height - charH) / 2), height: charH };
    textX = barWidth + charW + px(26);
  }

  const big = ov.kind === 'title-card' || ov.kind === 'outro-dialektico';
  const titleY = Math.round(height * (ov.subtitle ? 0.46 : 0.58));
  return {
    x: Math.round(x + ov.x),
    y: Math.round(y + ov.y),
    width,
    height,
    barWidth,
    barHeight,
    notchWidth: Math.min(Math.max(12, px(18)), Math.floor(width / 6)),
    notchHeight: Math.min(Math.max(6, px(9)), Math.floor(height / 4)),
    character,
    textX,
    titleY,
    titleSize: (big ? 30 : 23) * sc,
    subtitleY: Math.min(height - barHeight - 8, titleY + px(34)),
    subtitleSize: 15 * sc,
  };
}
