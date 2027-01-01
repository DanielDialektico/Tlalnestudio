import type { AnimationPresetId, AudioFadeCurve, ClipTransform, TimelineClip, VideoTransitionType } from '../../types/project';
import { transitionDuration } from '../../types/project';
import { fillScale, mediaSizeInFrame, type Size } from '../monitorTransform';
import { SHADER_TRANSITIONS } from '../shaders';
import type { ClipPatch } from './clipEffects';
import { addEffect, type At, type MakeId } from './stack';
import { frameAtPlayhead } from '../autoFrame';
import { AUDIO_STACK_EFFECTS, STACK_EFFECTS, defaultParams, type StackEffectDef } from './stackEffects';

/** Lo que se puede arrastrar desde el panel Efectos hasta un clip. */
export interface CatalogItem {
  id: string;
  name: string;
  root: 'Ajustes preestablecidos' | 'Efectos de vídeo' | 'Transiciones de vídeo' | 'Efectos de audio' | 'Transiciones de audio';
  folder: string;
  description: string;
  keywords?: string;
  media: 'video' | 'audio';
  action:
    | { type: 'effect'; def: StackEffectDef }
    | { type: 'crop' }
    | { type: 'text' }
    | { type: 'meter'; radar: boolean }
    | { type: 'frame'; reframe: boolean }
    | { type: 'transition'; transition: VideoTransitionType }
    | { type: 'fade'; curve: AudioFadeCurve }
    | { type: 'animation'; preset: AnimationPresetId }
    | { type: 'transform'; transform: (asset: { width?: number | null; height?: number | null } | undefined, frame: Size) => Partial<ClipTransform> };
}

/** Transiciones de versiones anteriores: los proyectos que las usan se ven igual, pero ya no se ofrecen. */
export const LEGACY_TRANSITIONS: Record<string, string> = {
  'wipe-left': 'Barrido hacia la izquierda', 'wipe-right': 'Barrido hacia la derecha', 'slide-left': 'Deslizar hacia la izquierda',
  'zoom-in': 'Zoom', pixelize: 'Pixelizar', glitch: 'Glitch',
};

const transition = (id: VideoTransitionType, name: string, folder: string, description: string, keywords?: string): CatalogItem => ({
  id: `vt-${id}`, name, folder, description, keywords, root: 'Transiciones de vídeo', media: 'video', action: { type: 'transition', transition: id },
});
const fade = (curve: AudioFadeCurve, name: string, description: string): CatalogItem => ({
  id: `at-${curve}`, name, description, folder: 'Fundido', root: 'Transiciones de audio', media: 'audio', action: { type: 'fade', curve },
});
const animation = (preset: AnimationPresetId, name: string, description: string): CatalogItem => ({
  id: `pr-${preset}`, name, description, folder: 'Animación', root: 'Ajustes preestablecidos', media: 'video', action: { type: 'animation', preset },
});
/** Imagen en imagen al 25 % del encuadre, con un margen de 4 %. */
const pip = (id: string, name: string, h: -1 | 1, v: -1 | 1): CatalogItem => ({
  id: `pip-${id}`, name, folder: 'PIP', root: 'Ajustes preestablecidos', media: 'video', keywords: 'imagen en imagen cámara',
  description: 'Reduce el clip al 25 % y lo coloca en esa esquina.',
  action: {
    type: 'transform',
    transform: (asset, frame) => {
      const media = mediaSizeInFrame(asset, frame);
      const margin = Math.min(frame.width, frame.height) * 0.04;
      return {
        scale: 0.25,
        rotation: 0,
        x: Math.round(h * (frame.width / 2 - media.width / 8 - margin)),
        y: Math.round(v * (frame.height / 2 - media.height / 8 - margin)),
      };
    },
  },
});

// Ajustes de color propios. Se añaden como instancias editables, sin sustituir el etalonaje del clip.
const colorPreset = (id: string, family: string, name: string, apply: Record<string, number>): CatalogItem => {
  const grade = STACK_EFFECTS.find(d => d.type === 'grade')!;
  return {
    id: 'look-' + id, name, root: 'Ajustes preestablecidos', folder: 'Lumetri · ' + family,
    description: 'Ajuste de color editable en Controles de efectos.', media: 'video',
    action: { type: 'effect', def: { ...grade, apply } },
  };
};

export const EFFECT_CATALOG: CatalogItem[] = [
  colorPreset('dusk', 'Cinematográfico', 'Crepúsculo', { contrast: 1.18, shadows: -0.08, temperature: -0.15, saturation: 0.84 }),
  colorPreset('amber', 'Filmstocks', 'Negativo ámbar', { temperature: 0.18, highlights: -0.12, blacks: 0.08, saturation: 0.92 }),
  colorPreset('silver', 'Monocromo', 'Plata de alto contraste', { contrast: 1.22, saturation: 0, shadows: 0.08 }),
  colorPreset('pop', 'SpeedLooks', 'Color intenso', { saturation: 1.24, vibrance: 0.22, contrast: 1.09 }),
  colorPreset('shadow', 'Técnico', 'Recuperar sombras', { shadows: 0.24, highlights: -0.16, whites: -0.04 }),
  {
    id: 'simple-text', name: 'Texto sencillo', folder: 'Utilidad', media: 'video', root: 'Efectos de vídeo',
    keywords: 'simple text título', description: 'Añade texto editable en una pista gráfica sobre el clip o en el cabezal.',
    action: { type: 'text' },
  },
  {
    id: 'loudness-radar', name: 'Loudness Radar', folder: 'Especial', media: 'audio', root: 'Efectos de audio',
    keywords: 'sonoridad lufs ebu', description: 'Representa la sonoridad del tramo de audio en un radar temporal.',
    action: { type: 'meter', radar: true },
  },
  {
    id: 'loudness-meter', name: 'Medidor de volumen', folder: 'Especial', media: 'audio', root: 'Efectos de audio',
    keywords: 'sonoridad loudness meter lufs true peak', description: 'Mide sonoridad integrada, rango y pico real del tramo con efectos.',
    action: { type: 'meter', radar: false },
  },
  animation('fade-in-out', 'Aparecer y desaparecer', 'Opacidad que entra y sale con keyframes.'),
  animation('zoom-in-smooth', 'Acercamiento suave', 'Escala lenta de 100 a 118 %.'),
  animation('slide-up-in', 'Entrada desde abajo', 'Sube mientras aparece.'),
  animation('pop-in', 'Aparición con rebote', 'Crece y rebota al entrar.'),
  animation('camera-shake', 'Sacudida de cámara', 'Temblor corto al inicio.'),
  {
    id: 'fill-frame', name: 'Rellenar marco', folder: 'Encuadre', root: 'Ajustes preestablecidos', media: 'video',
    description: 'Cubre todo el encuadre, sin franjas.',
    action: { type: 'transform', transform: (asset, frame) => ({ x: 0, y: 0, scale: fillScale(mediaSizeInFrame(asset, frame), frame) }) },
  },
  {
    id: 'fit-frame', name: 'Ajustar a fotograma', folder: 'Encuadre', root: 'Ajustes preestablecidos', media: 'video',
    description: 'Muestra la imagen completa.', action: { type: 'transform', transform: () => ({ x: 0, y: 0, scale: 1 }) },
  },
  pip('tl', 'PIP 25 % superior izquierda', -1, -1),
  pip('tr', 'PIP 25 % superior derecha', 1, -1),
  pip('bl', 'PIP 25 % inferior izquierda', -1, 1),
  pip('br', 'PIP 25 % inferior derecha', 1, 1),
  ...AUDIO_STACK_EFFECTS.map((def): CatalogItem => ({
    id: def.id, name: def.name, folder: def.folder, description: def.description, keywords: def.keywords, media: 'audio',
    root: 'Efectos de audio', action: { type: 'effect', def },
  })),
  ...STACK_EFFECTS.map((def): CatalogItem => ({
    id: def.id, name: def.name, folder: def.folder, description: def.description, keywords: def.keywords, media: 'video',
    root: 'Efectos de vídeo', action: { type: 'effect', def },
  })),
  {
    id: 'crop', name: 'Recortar', folder: 'Transformar', root: 'Efectos de vídeo', media: 'video', keywords: 'crop recorte lados',
    description: 'Quita una parte de la imagen por cada lado.', action: { type: 'crop' },
  },
  {
    id: 'auto-align', name: 'Alinear automáticamente', root: 'Efectos de vídeo', folder: 'Utilidad', media: 'video',
    description: 'Centra la parte visible del clip en el fotograma actual. Útil para logotipos y recortes transparentes.',
    action: { type: 'frame', reframe: false },
  },
  {
    id: 'auto-reframe', name: 'Encuadre automático por fotograma', root: 'Efectos de vídeo', folder: 'Transformar', media: 'video',
    description: 'Rellena el marco y prioriza la zona de mayor contraste del fotograma actual. Activa los cronómetros de posición para animarlo.',
    action: { type: 'frame', reframe: true },
  },
  transition('cross-dissolve', 'Disolución cruzada', 'Disolver', 'El clip aparece o desaparece poco a poco.', 'cross dissolve fundido cruzado'),
  transition('dip-to-black', 'Fundido a negro', 'Disolver', 'Pasa por negro.', 'dip to black'),
  ...[...SHADER_TRANSITIONS.values()].filter((t) => !t.flags.has('hidden')).map((t) => transition(t.id, t.name, t.folder, t.description, t.keywords)),
  fade('qsin', 'Potencia constante', 'El fundido predeterminado: suena parejo.'),
  fade('tri', 'Ganancia constante', 'Cambia el volumen en línea recta.'),
  fade('exp', 'Fundido exponencial', 'Empieza despacio y termina rápido.'),
];

export const CATALOG_ROOTS = ['Ajustes preestablecidos', 'Efectos de audio', 'Transiciones de audio', 'Efectos de vídeo', 'Transiciones de vídeo'] as const;

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-_]/g, ' ');

const aliases: Record<string, string> = {
  'vt-vrChromaLoss': 'chroma leaks', 'vt-vrLightLoss': 'light leaks', 'vt-vrIris': 'wipe',
  'vt-vrMobius': 'zoom', 'vt-vrBlocks': 'random', 'vt-vrSphereBlur': 'spherical',
  'vt-blinds': 'venetian blinds persianas venecianas louver', 'vt-nonAdditive': 'dissolve',
  'vt-foldIn': 'fold motion', 'vt-pullIn': 'pull motion', 'vt-blockIn': 'block motion', 'vt-slideIn': 'travel motion',
  'vt-elasticIn': 'spring motion', 'vt-popIn': 'pop motion', 'vt-flipIn': 'flip motion', 'vt-spinIn': 'spin motion',
  'vt-filmReel': 'film roll', 'vt-reel': 'roll', 'vt-reel3d': '3d roll', 'vt-spinBack3d': '3d spinback',
  'vt-glintCut': 'flare', 'vt-liquid': 'liquid distortion', 'vt-chromaLeak': 'chroma leaks',
  'vt-vrGradientWipe': 'vr gradient wipe', 'vt-cameraMove': 'motion camera',
  'vt-directionalCut': 'directional blur', 'vt-radialCut': 'radial blur',
  'vt-linearWipe': 'barrido', 'vt-centerSplit': 'división del centro', 'vt-splitSlide': 'división',
  'vt-irisBox': 'cuadro de iris', 'vt-irisDiamond': 'diamante de iris', 'vt-irisRound': 'redondo de iris',
  'vt-irisCross': 'cruz de iris', 'vt-inset': 'encarte', 'vt-dip-to-black': 'pasar a negro',
  'vt-dipToWhite': 'pasar a blanco', 'vt-additiveDissolve': 'disolver aditivo',
  'gl-grade': 'lumetri', 'gl-channelMixer': 'color mixer', 'leave-color': 'color pass', 'gl-focalBlur': 'focus blur',
  'gl-antiFlicker': 'reduce interlace flicker', 'gl-stabilize': 'warp stabilizer', 'gl-magicGlow': 'wonder glow',
  'gl-godRays': 'volumetric rays', 'gl-fourColor': '4-color gradient', 'gl-rotate3d': '3d rotate',
  'gl-timecodeBurn': 'metadata & timecode burn-in', 'gl-vrAberration': 'vr chromatic aberrations',
  'gl-vrPlane': 'vr plane to sphere', 'gl-vrNoise': 'vr fractal noise', 'gl-vrRotate': 'vr rotate sphere',
  'gl-vrGlitch': 'vr digital glitch', 'gl-vrGradient': 'vr color gradients', 'gl-vrDenoise': 'vr de-noise',
  'gl-logoKey': 'logo cutout', 'lens': 'lens distortion', 'gl-invert': 'invert',
  'brightness-contrast': 'brightness & contrast', 'hue': 'hue/saturation', 'black-white': 'black & white',
  'vt-zigZag': 'zigzag blocks', 'vt-checkerBoard': 'checkerboard',
  'at-tri': 'constant gain', 'at-exp': 'exponential fade', 'at-qsin': 'constant power',
  'gl-scaleUp': 'scale up grow', 'gl-scaleDown': 'scale down shrink', 'gl-magnify': 'lupa',
  'flip-h': 'horizontal flip', 'flip-v': 'vertical flip', 'lumetri': 'lumetri color',
};

/** Busca sin acentos en el nombre, la carpeta y los sinónimos. */
export function searchCatalog(query: string, items = EFFECT_CATALOG): CatalogItem[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    const wordsFromId = i.id.replace(/^(vt|gl|au|at)-/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ');
    const text = plain(`${i.name} ${i.folder} ${i.keywords ?? ''} ${wordsFromId} ${i.root} ${aliases[i.id] ?? ''}`);
    return words.every((w) => text.includes(w));
  });
}

/** Aplica el elemento a un clip y devuelve el clip nuevo; `null` si no corresponde a ese tipo de clip. */
export function applyCatalogItem(
  clip: TimelineClip,
  item: CatalogItem,
  edge: 'in' | 'out',
  context: { asset?: { width?: number | null; height?: number | null }; frame: Size & { fps: number }; at: At; makeId: MakeId; animate: (clip: TimelineClip, preset: AnimationPresetId) => TimelineClip }
): TimelineClip | null {
  if ((clip.kind === 'audio') !== (item.media === 'audio')) return null;
  const { action } = item;
  const seconds = transitionDuration(clip.kind, context.frame.fps, clip.durationSec);
  switch (action.type) {
    case 'text':
    case 'meter':
      return null; // El editor crea un gráfico o abre un medidor sin modificar la pila.
    case 'frame':
      return frameAtPlayhead(clip, mediaSizeInFrame(context.asset, context.frame), context.frame, context.at, context.makeId, action.reframe);
    case 'effect':
      return addEffect(clip, action.def.type, defaultParams(action.def), context.makeId);
    case 'crop':
      return { ...clip, effects: { ...clip.effects, crop: { top: 0, right: 10, bottom: 0, left: 10 } }, keyframes: { ...clip.keyframes, cropLeft: [], cropTop: [], cropRight: [], cropBottom: [] } };
    case 'transition': {
      const next = { type: action.transition, durationSec: seconds };
      return edge === 'in' ? { ...clip, transitionIn: next } : { ...clip, transitionOut: next };
    }
    case 'fade':
      return patchClip(clip, { audio: { fadeCurve: action.curve, [edge === 'in' ? 'fadeInSec' : 'fadeOutSec']: seconds } });
    case 'animation':
      return context.animate(clip, action.preset);
    case 'transform':
      return { ...clip, transform: { ...clip.transform, scaleY: null, anchorX: 0, anchorY: 0, ...action.transform(context.asset, context.frame) }, keyframes: { ...clip.keyframes, x: [], y: [], scale: [], scaleY: [], anchorX: [], anchorY: [] } };
  }
}

export function patchClip(clip: TimelineClip, patch: ClipPatch): TimelineClip {
  return {
    ...clip,
    effects: { ...clip.effects, ...patch.effects },
    color: { ...clip.color, ...patch.color },
    audio: { ...clip.audio, ...patch.audio },
  };
}
