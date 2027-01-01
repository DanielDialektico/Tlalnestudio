import { describe, expect, it } from 'vitest';
import { angleBetween, fillScale, mediaSizeInFrame, moveAnchor, movePose, poseContains, posePoint, scaleByHandle } from './monitorTransform';

const frame = { width: 1920, height: 1080 };
const portrait = mediaSizeInFrame({ width: 1080, height: 1920 }, frame);
const pose = { x: 0, y: 0, scale: 1, rotation: 0 };

describe('tiradores del monitor', () => {
  it('mide el medio dentro del encuadre y calcula Rellenar', () => {
    expect(portrait).toEqual({ width: 607.5, height: 1080 });
    expect(portrait.width * fillScale(portrait, frame)).toBeCloseTo(1920, 0);
    expect(mediaSizeInFrame({}, frame)).toEqual(frame);
  });

  it('el clic solo toma la imagen, no las franjas vacías, también con giro', () => {
    expect(poseContains(pose, portrait, frame, { x: 960, y: 540 })).toBe(true);
    expect(poseContains(pose, portrait, frame, { x: 300, y: 540 })).toBe(false);
    expect(poseContains({ ...pose, rotation: 90 }, portrait, frame, { x: 500, y: 540 })).toBe(true);
    expect(poseContains({ ...pose, rotation: 90 }, portrait, frame, { x: 960, y: 60 })).toBe(false);
  });

  it('la esquina queda bajo el puntero al escalar un clip girado y desplazado', () => {
    const p = { x: 120, y: -40, scale: 0.5, rotation: 30 };
    const from = posePoint(p, frame, frame, 1, 1);
    const to = posePoint({ ...p, scale: 0.8 }, frame, frame, 1, 1);
    expect(scaleByHandle(p, frame, from, to).scale).toBeCloseTo(0.8, 3);
  });

  it('no invierte la imagen al cruzar el centro', () => {
    const from = posePoint(pose, frame, frame, 1, 1);
    expect(scaleByHandle(pose, frame, from, posePoint(pose, frame, frame, -1, -1)).scale).toBe(0.01);
  });

  it('gira por el camino corto al cruzar los 180 grados', () => {
    const at = (deg: number) => ({ x: 960 + Math.cos((deg * Math.PI) / 180) * 100, y: 540 + Math.sin((deg * Math.PI) / 180) * 100 });
    expect(angleBetween(pose, frame, at(170), at(-170))).toBeCloseTo(20);
  });

  it('con escala libre, un tirador de lado cambia solo su eje y el ancla no se mueve', () => {
    const p = { x: 100, y: 40, scale: 0.5, scaleY: 0.8, rotation: 25, anchorX: -300, anchorY: 120 };
    const from = posePoint(p, frame, frame, 1, 0);
    const to = posePoint({ ...p, scale: 0.9 }, frame, frame, 1, 0);
    const next = scaleByHandle(p, frame, from, to, 'x');
    expect(next.scale).toBeCloseTo(0.9, 3);
    expect(next.scaleY).toBe(0.8);
  });

  it('mover el ancla no mueve la imagen', () => {
    const p = { x: 100, y: 40, scale: 0.5, scaleY: 0.8, rotation: 25, anchorX: 0, anchorY: 0 };
    const moved = { ...p, ...moveAnchor(p, frame, { x: 700, y: 300 }) };
    expect(moved.anchorX).not.toBe(0);
    for (const [u, v] of [[-1, -1], [1, 0.3]]) {
      expect(posePoint(moved, frame, frame, u, v).x).toBeCloseTo(posePoint(p, frame, frame, u, v).x, 0);
      expect(posePoint(moved, frame, frame, u, v).y).toBeCloseTo(posePoint(p, frame, frame, u, v).y, 0);
    }
  });

  it('se pega al centro y a los bordes, y Mayús fija el eje', () => {
    const half = { ...pose, scale: 0.5 };
    expect(movePose(half, frame, frame, { x: 6, y: 200 }, { snapPx: 10 })).toEqual({ x: 0, y: 200, guideX: 960, guideY: null });
    expect(movePose(half, frame, frame, { x: -475, y: 0 }, { snapPx: 10 })).toMatchObject({ x: -480, guideX: 0 });
    expect(movePose(half, frame, frame, { x: 6, y: 200 })).toMatchObject({ x: 6, guideX: null });
    expect(movePose(half, frame, frame, { x: 90, y: 30 }, { axisLock: true })).toMatchObject({ x: 90, y: 0 });
  });
});
