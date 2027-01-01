import type { TimelineClip } from '../types/project';
import { evaluateClipStateAtTime, setKeyframeValue } from './keyframes';
import type { At, MakeId } from './effects/stack';
import { fillScale, posePoint, type Size } from './monitorTransform';
import { currentLayer } from './programFrame';
import { clipGrow } from './shaders';

/** Centro del contenido visible o, al reencuadrar, centro ponderado por el contraste de los bordes. */
export function focusPoint(data: Uint8ClampedArray, width: number, height: number, contrast: boolean) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1, sx = 0, sy = 0, sum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (data[i+3] < 32) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (!contrast || !x || !y) continue;
      let energy = 0;
      for (let c = i; c < i+3; c++) {
        energy += Math.abs(data[c] - data[c-4]) + Math.abs(data[c] - data[c-4*width]);
      }
      const weight = Math.max(0, energy - 36);
      sum += weight; sx += x * weight; sy += y * weight;
    }
  }
  if (x1 < 0) return null;
  return {
    x: ((sum ? sx/sum : (x0 + x1)/2) + 0.5) / width,
    y: ((sum ? sy/sum : (y0 + y1)/2) + 0.5) / height,
  };
}

export function frameAtPlayhead(clip: TimelineClip, media: Size, frame: Size, at: At, makeId: MakeId, reframe: boolean) {
  const source = currentLayer(clip.id);
  if (!source || (source instanceof HTMLVideoElement && source.readyState < 2)) return null;
  const canvas = document.createElement('canvas');
  const k = 192 / Math.max(media.width, media.height);
  canvas.width = Math.max(1, Math.round(media.width * k));
  canvas.height = Math.max(1, Math.round(media.height * k));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const {width, height} = canvas;
  let point;
  try {
    ctx.drawImage(source, 0, 0, width, height);
    point = focusPoint(ctx.getImageData(0,0,width,height).data, width, height, reframe);
  } catch { return null; }
  if (!point) return null;
  const pose = evaluateClipStateAtTime(clip, at.sec);
  const transform = { ...clip.transform }, keyframes = { ...clip.keyframes };
  const set = (key: 'x' | 'y' | 'scale' | 'scaleY', value: number) => {
    const track = keyframes[key];
    if (track?.length) keyframes[key] = setKeyframeValue(track, at.sec, value, at.tolerance, makeId);
    else transform[key] = value;
  };
  if (reframe) {
    pose.scale = pose.scaleY = fillScale(media, frame);
    set('scale', pose.scale);
    if (transform.scaleY != null || keyframes.scaleY?.length) set('scaleY', pose.scale);
  }
  const grow = clipGrow(clip);
  const offset = (v: number, span: number, target: number) => {
    const max = reframe ? Math.max(0, 1 - target / (span * pose.scale)) : 1;
    return Math.min(max, Math.max(-max, (v * 2 - 1) * grow));
  };
  const p = posePoint(pose, media, frame, offset(point.x, media.width, frame.width), offset(point.y, media.height, frame.height));
  set('x', Math.round(pose.x + frame.width/2 - p.x));
  set('y', Math.round(pose.y + frame.height/2 - p.y));
  return { ...clip, transform, keyframes };
}
