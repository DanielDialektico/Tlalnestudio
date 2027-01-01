import type { CSSProperties } from 'react';
import type { AudioFadeCurve, ClipAudio, TimelineClip } from '../types/project';
import { evaluateClipStateAtTime } from './keyframes';
import type { Size } from './monitorTransform';
import { SHADER_TRANSITIONS } from './shaders';

/** Las amplitudes de glitch y pixelize se definen sobre un encuadre de 640 px de ancho. */
const TRANSITION_BASE_WIDTH = 640;

/** Curvas de `afade` en FFmpeg. */
export function fadeGain(curve: AudioFadeCurve, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (curve === 'qsin') return Math.sin((p * Math.PI) / 2);
  if (curve === 'exp') return Math.exp(-11.512925464970227 * (1 - p));
  return p;
}

export function computeFadeMultiplier(audio: ClipAudio, localSec: number, durationSec: number): number {
  let gain = 1;
  if (audio.fadeInSec > 0.02) {
    gain *= fadeGain(audio.fadeCurve, localSec / Math.min(audio.fadeInSec, durationSec * 0.5));
  }
  if (audio.fadeOutSec > 0.02) {
    gain *= fadeGain(audio.fadeCurve, (durationSec - localSec) / Math.min(audio.fadeOutSec, durationSec * 0.5));
  }
  return gain;
}

/**
 * Estilo CSS de un clip dentro del lienzo del monitor, que mide lo mismo que el proyecto:
 * todos los px son píxeles del proyecto. Es el espejo de `evaluate_clip_state` en
 * `tlalne_worker/animation.py`: si cambias una, cambia la otra.
 *
 * `content` es la fracción del encuadre que ocupa la imagen del clip: el recorte se mide sobre
 * la imagen, no sobre las franjas vacías de un video vertical en un encuadre horizontal.
 */
export function computeClipPresentation(
  clip: TimelineClip,
  playheadSec: number,
  projectWidth: number,
  content: Size = { width: 1, height: 1 }
) {
  const unit = projectWidth / TRANSITION_BASE_WIDTH;
  const localTime = Math.max(0, playheadSec - clip.startSec);
  const state = evaluateClipStateAtTime(clip, localTime);
  const fx = clip.effects;

  let tx = state.x;
  let ty = state.y;
  let zoom = 1;
  let opacity = state.opacity;
  let light = 1;
  let hideLeft = 0;
  let hideRight = 0;
  let extraBlur = 0;

  const tin = clip.transitionIn;
  if (tin && tin.type !== 'none' && state.inProgress < 1) {
    const p = state.inProgress;
    // Una capa de ajuste no tiene imagen propia que barrer o girar: sus efectos aparecen poco a poco.
    if (tin.type === 'cross-dissolve' || (clip.adjustment && SHADER_TRANSITIONS.has(tin.type))) opacity *= p;
    else if (tin.type === 'dip-to-black') light *= p;
    else if (tin.type === 'slide-left') tx += (1 - p) * projectWidth;
    else if (tin.type === 'wipe-left') hideRight = Math.max(hideRight, 1 - p);
    else if (tin.type === 'wipe-right') hideLeft = Math.max(hideLeft, 1 - p);
    else if (tin.type === 'zoom-in') {
      zoom *= 0.65 + 0.35 * p;
      opacity *= p;
    } else if (tin.type === 'pixelize') {
      extraBlur += (1 - p) * 8 * unit;
      opacity *= Math.min(1, p * 1.4);
    } else if (tin.type === 'glitch') {
      tx += Math.sin(p * 40) * (1 - p) * 28 * unit;
      opacity *= Math.min(1, p * 1.6);
    }
  }

  const tout = clip.transitionOut;
  if (tout && tout.type !== 'none' && state.outProgress < 1) {
    const p = state.outProgress;
    if (tout.type === 'cross-dissolve' || (clip.adjustment && SHADER_TRANSITIONS.has(tout.type))) opacity *= p;
    else if (tout.type === 'dip-to-black') light *= p;
    else if (tout.type === 'slide-left') tx -= (1 - p) * projectWidth;
    else if (tout.type === 'wipe-left') hideLeft = Math.max(hideLeft, 1 - p);
    else if (tout.type === 'wipe-right') hideRight = Math.max(hideRight, 1 - p);
    else if (tout.type === 'zoom-in') {
      zoom *= 1 + (1 - p) * 0.25;
      opacity *= p;
    } else if (tout.type === 'pixelize') {
      extraBlur += (1 - p) * 8 * unit;
      opacity *= Math.min(1, p * 1.4);
    } else if (tout.type === 'glitch') {
      tx -= Math.sin(p * 40) * (1 - p) * 28 * unit;
      opacity *= Math.min(1, p * 1.6);
    }
  }

  const inset = (side: number, fraction: number) =>
    side ? Math.round(((1 - fraction) * 50 + side * fraction) * 1000) / 1000 : 0;
  const left = Math.max(inset(state.cropLeft, content.width), hideLeft * 100);
  const right = Math.max(inset(state.cropRight, content.width), hideRight * 100);
  const top = inset(state.cropTop, content.height);
  const bottom = inset(state.cropBottom, content.height);
  const clipPath =
    left > 0 || right > 0 || top > 0 || bottom > 0 ? `inset(${top}% ${right}% ${bottom}% ${left}%)` : undefined;

  // El color y los demás efectos de imagen se aplican antes, en clipRenderer.
  const blur = (fx?.blurPx ?? 0) + extraBlur;
  const filterParts: string[] = [];
  if (blur > 0.2) filterParts.push(`blur(${blur.toFixed(1)}px)`);
  if (light < 1) filterParts.push(`brightness(${light.toFixed(4)})`);

  const scale = state.scale * zoom;
  const scaleY = state.scaleY * zoom;
  const anchored = state.anchorX || state.anchorY ? ` translate(${-state.anchorX}px, ${-state.anchorY}px)` : '';
  const style: CSSProperties = {
    opacity,
    filter: filterParts.join(' ') || undefined,
    transform: `translate(${tx}px, ${ty}px) rotate(${state.rotation}deg) scale(${scale}, ${scaleY})${anchored}`,
    mixBlendMode: (fx?.blendMode ?? 'normal') as CSSProperties['mixBlendMode'],
    clipPath,
  };

  const visual = {
    x: tx,
    y: ty,
    scale,
    scaleY,
    anchorX: state.anchorX,
    anchorY: state.anchorY,
    rotation: state.rotation,
    opacity,
    light,
    blur,
    blendMode: fx?.blendMode ?? 'normal',
    inset: { top, right, bottom, left },
  };
  return { style, state, visual };
}
