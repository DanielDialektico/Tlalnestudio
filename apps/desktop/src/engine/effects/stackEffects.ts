import { effectDefaults, STATIC_EFFECTS } from '../effectOps';
import { AUDIO_EFFECTS, SHADER_EFFECTS } from '../shaders';

/** Un control de un efecto de la pila. `unit` es el factor entre el valor guardado y el que se muestra. */
export type StackParam =
  | { kind: 'number'; key: string; label: string; min: number; max: number; step: number; unit?: number; decimals?: number; suffix?: string }
  | { kind: 'color'; key: string; label: string }
  | { kind: 'toggle'; key: string; label: string }
  /** Una pista de imagen distinta de la del clip. */
  | { kind: 'track'; key: string; label: string }
  | { kind: 'select'; key: string; label: string; options: [string, string][] };

export interface StackEffectDef {
  /** Identificador en el panel Efectos. */
  id: string;
  type: string;
  name: string;
  folder: string;
  description: string;
  keywords?: string;
  /** Valores con los que se nota al soltarlo; los demás son los de `effectDefaults`. */
  apply?: Record<string, number | string | boolean>;
  params: StackParam[];
}

const num = (key: string, label: string, min: number, max: number, step: number, more: { unit?: number; decimals?: number; suffix?: string } = {}): StackParam => ({
  kind: 'number', key, label, min, max, step, ...more,
});
/** Fracción guardada de 0 a 1 que se muestra en %. */
const pct = (key: string, label: string, min = 0, max = 1): StackParam => num(key, label, min, max, 0.005, { unit: 100, decimals: 1, suffix: '%' });
const signed = (key: string, label: string): StackParam => num(key, label, -1, 1, 0.01, { decimals: 2 });
const color = (key: string, label: string): StackParam => ({ kind: 'color', key, label });
const toggle = (key: string, label: string): StackParam => ({ kind: 'toggle', key, label });

const FOCUS = 'Desenfocar y enfocar';
const COLOR = 'Corrección de color';
const IMAGE = 'Control de imagen';
const STYLE = 'Estilizar';
const LIGHT = 'Luces y resplandores';
const KEYING = 'Clave de croma';
const TRANSFORM = 'Transformar';
const DISTORT = 'Distorsionar';

/** Efectos de vídeo de la pila, con los nombres y carpetas de Premiere. */
export const STACK_EFFECTS: StackEffectDef[] = [
  { id: 'gaussian-blur', type: 'gaussianBlur', name: 'Desenfoque gaussiano', folder: FOCUS, keywords: 'blur difuminar', description: 'Suaviza la imagen en una o dos direcciones.',
    params: [num('radius', 'Desenfoque', 0, 100, 0.2, { decimals: 1, suffix: 'px' }),
      { kind: 'select', key: 'direction', label: 'Dimensiones', options: [['both', 'Horizontal y vertical'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical']] }] },
  { id: 'unsharp-mask', type: 'sharpen', name: 'Máscara de enfoque', folder: FOCUS, keywords: 'sharpen nitidez enfocar', description: 'Aumenta la nitidez de los bordes.', apply: { amount: 0.8 },
    params: [pct('amount', 'Cantidad', 0, 2)] },
  { id: 'lumetri', type: 'grade', name: 'Color de Lumetri', folder: COLOR, keywords: 'exposición contraste brillo temperatura', description: 'Exposición, contraste, saturación y temperatura. Los mismos controles que la pestaña Color.', apply: { contrast: 1.1, saturation: 1.1 },
    params: [signed('exposure', 'Exposición'), pct('contrast', 'Contraste', 0, 2), pct('saturation', 'Saturación', 0, 2), signed('temperature', 'Temperatura'), signed('tint', 'Tinción'), signed('highlights', 'Iluminaciones'), signed('shadows', 'Sombras'), signed('whites', 'Blancos'), signed('blacks', 'Negros'), signed('vibrance', 'Intensidad')] },
  { id: 'color-wheels', type: 'colorWheels', name: 'Ruedas de color', folder: COLOR, keywords: 'lumetri sombras medios iluminaciones tono gradación three way', description: 'Tiñe y aclara por separado sombras, medios tonos e iluminaciones. Sus ruedas están en la pestaña Color.', apply: { shadowX: -0.2, shadowY: -0.15, lightX: 0.2, lightY: 0.1 },
    params: [signed('shadowX', 'Sombras X'), signed('shadowY', 'Sombras Y'), signed('shadowL', 'Sombras, luz'), signed('midX', 'Medios X'), signed('midY', 'Medios Y'), signed('midL', 'Medios, luz'), signed('lightX', 'Iluminaciones X'), signed('lightY', 'Iluminaciones Y'), signed('lightL', 'Iluminaciones, luz')] },
  { id: 'rgb-curves', type: 'curves', name: 'Curvas RGB', folder: COLOR, keywords: 'lumetri curva tonos canales', description: 'Curva general y una por canal. Se dibujan en la pestaña Color.', apply: { master: '0,0;0.25,0.2;0.75,0.8;1,1' }, params: [] },
  { id: 'lut', type: 'lut', name: 'LUT', folder: COLOR, keywords: 'cube look', description: 'Aplica la tabla de color elegida en la pestaña Color.', params: [pct('intensity', 'Intensidad')] },
  { id: 'brightness-contrast', type: 'brightnessContrast', name: 'Brightness & Contrast', folder: COLOR, keywords: 'brillo y contraste luz', description: 'Ajuste rápido de brillo y contraste.', apply: { brightness: 0.1, contrast: 0.15 },
    params: [pct('brightness', 'Brillo', -1, 1), pct('contrast', 'Contraste', -1, 1)] },
  { id: 'levels', type: 'levels', name: 'Niveles', folder: COLOR, keywords: 'negros blancos gamma', description: 'Define el negro, el blanco y los medios de la imagen.', apply: { inBlack: 0.05, inWhite: 0.95 },
    params: [pct('inBlack', 'Negro de entrada'), pct('inWhite', 'Blanco de entrada'), num('gamma', 'Gamma', 0.1, 4, 0.01, { decimals: 2 }), pct('outBlack', 'Negro de salida'), pct('outWhite', 'Blanco de salida')] },
  { id: 'hue', type: 'hue', name: 'Tono/Saturación', folder: COLOR, keywords: 'equilibrio de color hls tono matiz saturación hue', description: 'Gira el tono y ajusta luminosidad y saturación.', apply: { hue: 30 },
    params: [num('hue', 'Tono', -180, 180, 0.5, { decimals: 1, suffix: '°' }), pct('lightness', 'Luminosidad', -1, 1), pct('saturation', 'Saturación', 0, 2)] },
  { id: 'rgb-balance', type: 'rgbBalance', name: 'Equilibrio de color (RGB)', folder: IMAGE, keywords: 'rojo verde azul canales', description: 'Sube o baja cada canal por separado.', apply: { red: 1.15, blue: 0.9 },
    params: [pct('red', 'Rojo', 0, 2), pct('green', 'Verde', 0, 2), pct('blue', 'Azul', 0, 2)] },
  { id: 'black-white', type: 'blackWhite', name: 'Blanco y negro', folder: COLOR, keywords: 'gris monocromo', description: 'Quita el color.', params: [pct('amount', 'Cantidad')] },
  { id: 'tint', type: 'tint', name: 'Tinción', folder: COLOR, keywords: 'tinta duotono sepia colorear', description: 'Cambia el negro y el blanco por dos colores.', apply: { black: '#1B1220', white: '#E9D3B0' },
    params: [color('black', 'Asignar negro a'), color('white', 'Asignar blanco a'), pct('amount', 'Cantidad de tinta')] },
  { id: 'leave-color', type: 'leaveColor', name: 'Dejar color', folder: COLOR, keywords: 'color selectivo sin city', description: 'Conserva un solo color y deja lo demás en gris.',
    params: [color('color', 'Color que se conserva'), pct('amount', 'Cantidad para decolorar'), pct('tolerance', 'Tolerancia', 0, 0.5), pct('softness', 'Suavidad de borde', 0.02, 0.5)] },
  { id: 'invert', type: 'invert', name: 'Invertir', folder: COLOR, keywords: 'negativo', description: 'Convierte la imagen en su negativo.', params: [pct('amount', 'Cantidad')] },
  { id: 'ultra-key', type: 'chromaKey', name: 'Incrustación ultra', folder: KEYING, keywords: 'chroma key pantalla verde croma', description: 'Vuelve transparente un color de fondo, como una pantalla verde.',
    params: [color('color', 'Color clave'), pct('similarity', 'Similitud', 0.01, 0.6), pct('blend', 'Suavidad', 0, 0.5)] },
  { id: 'luma-key', type: 'lumaKey', name: 'Incrustación por luminancia', folder: KEYING, keywords: 'clave de luminancia luma key fondo negro transparente', description: 'Vuelve transparente lo oscuro, o lo claro si se invierte.',
    params: [pct('threshold', 'Umbral'), pct('softness', 'Suavidad'), toggle('invert', 'Quitar lo claro')] },
  { id: 'track-matte', type: 'trackMatte', name: 'Incrustación por pista mate', folder: KEYING, keywords: 'track matte key texto relleno de video alfa luminancia recorte', description: 'El clip se ve solo donde lo permite otra pista: un título, una forma o un video. Elige la pista en Controles de efectos.',
    params: [{ kind: 'track', key: 'matteTrack', label: 'Mate' }, { kind: 'select', key: 'channel', label: 'Componer mediante', options: [['alpha', 'Mate alfa'], ['luma', 'Mate de luminancia']] }, toggle('invert', 'Invertir')] },
  { id: 'opacity-mask', type: 'mask', name: 'Máscara de opacidad', folder: KEYING, keywords: 'recorte forma elipse rectángulo pluma bordes redondeados', description: 'Muestra solo lo que queda dentro de una forma.', params: [] },
  { id: 'mosaic', type: 'mosaic', name: 'Mosaico', folder: STYLE, keywords: 'pixelar censura bloques', description: 'Convierte la imagen en bloques. Con una máscara sirve para tapar una cara o una placa.',
    params: [num('columns', 'Bloques horizontales', 2, 200, 0.5), num('rows', 'Bloques verticales', 2, 200, 0.5)] },
  { id: 'posterize', type: 'posterize', name: 'Posterización', folder: STYLE, keywords: 'niveles color plano', description: 'Reduce la cantidad de tonos.', params: [num('levels', 'Nivel', 2, 32, 0.2)] },
  { id: 'threshold', type: 'threshold', name: 'Umbral', folder: STYLE, keywords: 'blanco negro puro', description: 'Deja solo blanco y negro puros.', params: [pct('level', 'Nivel')] },
  { id: 'solarize', type: 'solarize', name: 'Solarizar', folder: STYLE, keywords: 'negativo parcial', description: 'Invierte solo los tonos claros.', params: [pct('threshold', 'Umbral')] },
  { id: 'find-edges', type: 'findEdges', name: 'Encontrar bordes', folder: STYLE, keywords: 'buscar bordes contorno dibujo líneas', description: 'Dibuja los contornos de la imagen.', params: [toggle('invert', 'Fondo claro')] },
  { id: 'noise', type: 'noise', name: 'Ruido', folder: 'Ruido', keywords: 'grano película noise', description: 'Agrega grano a la imagen.', params: [pct('amount', 'Cantidad de ruido'), toggle('color', 'Usar ruido de color')] },
  { id: 'pixel-art', type: 'pixelArt', name: 'Pixel Art Dialéktico', folder: STYLE, keywords: 'mosaico posterización retro', description: 'Reduce la imagen a pocos píxeles y colores.',
    params: [num('width', 'Ancho', 180, 720, 2, { suffix: 'px' }), num('levels', 'Niveles', 4, 32, 0.2)] },
  { id: 'vignette', type: 'vignette', name: 'Viñeta', folder: COLOR, keywords: 'oscurecer bordes', description: 'Oscurece las orillas del cuadro.', apply: { amount: 0.5 }, params: [pct('amount', 'Cantidad')] },
  { id: 'rgb-split', type: 'aberration', name: 'División RGB', folder: LIGHT, keywords: 'aberración cromática rgb shift glitch', description: 'Separa los canales rojo y azul hacia los lados.', apply: { shift: 6 },
    params: [num('shift', 'Separación', 0, 40, 0.1, { suffix: 'px' })] },
  { id: 'glow', type: 'glow', name: 'Resplandor', folder: LIGHT, keywords: 'glow brillo luz', description: 'Las zonas claras irradian luz.',
    params: [pct('threshold', 'Umbral de resplandor', 0, 0.99), num('radius', 'Radio de resplandor', 0, 100, 0.2, { suffix: 'px' }), pct('intensity', 'Intensidad', 0, 2)] },
  { id: 'flip-h', type: 'flipH', name: 'Volteado horizontal', folder: TRANSFORM, keywords: 'espejo invertir', description: 'Voltea la imagen de izquierda a derecha.', params: [] },
  { id: 'flip-v', type: 'flipV', name: 'Volteado vertical', folder: TRANSFORM, keywords: 'invertir cabeza', description: 'Voltea la imagen de arriba abajo.', params: [] },
  { id: 'mirror', type: 'mirror', name: 'Espejo', folder: DISTORT, keywords: 'simetría reflejo', description: 'Refleja una mitad de la imagen sobre la otra.',
    params: [{ kind: 'select', key: 'side', label: 'Mitad que se refleja', options: [['left', 'Izquierda'], ['right', 'Derecha'], ['top', 'Arriba'], ['bottom', 'Abajo']] }] },
  { id: 'lens', type: 'lens', name: 'Distorsión de lente', folder: DISTORT, keywords: 'ojo de pez barril gopro', description: 'Curva o endereza la imagen como un objetivo.', params: [pct('curvature', 'Curvatura', -1, 1)] },
  ...[...SHADER_EFFECTS.values()].map(({ id, name, folder, keywords, description, params }): StackEffectDef => ({ id: `gl-${id}`, type: id, name, folder, keywords, description, params })),
];

/** Controles de la forma de una máscara. */
export const MASK_PARAMS: StackParam[] = [
  num('maskFeather', 'Desvanecido de máscara', 0, 400, 0.5, { suffix: 'px' }),
  num('maskExpansion', 'Expansión de máscara', -1000, 1000, 0.5, { decimals: 1, suffix: 'px' }),
  pct('maskOpacity', 'Opacidad de máscara'),
  num('maskX', 'Máscara X', -100, 200, 0.1, { decimals: 1, suffix: '%' }),
  num('maskY', 'Máscara Y', -100, 200, 0.1, { decimals: 1, suffix: '%' }),
  num('maskW', 'Ancho de máscara', 0.1, 400, 0.1, { decimals: 1, suffix: '%' }),
  num('maskH', 'Alto de máscara', 0.1, 400, 0.1, { decimals: 1, suffix: '%' }),
  num('maskRotation', 'Rotación de máscara', -3600, 3600, 0.5, { decimals: 1, suffix: '°' }),
  num('maskRadius', 'Radio de esquina', 0, 1000, 0.5, { suffix: 'px' }),
  toggle('maskInvert', 'Invertida'),
];

/** Efectos de audio, que van en la misma pila en los clips de audio. */
export const AUDIO_STACK_EFFECTS: StackEffectDef[] = [...AUDIO_EFFECTS.values()].map(({ id, name, folder, keywords, description, params }) => ({ id: `au-${id}`, type: id, name, folder, keywords, description, params }));

export const stackEffect = (type: string): StackEffectDef | undefined => STACK_EFFECTS.find((d) => d.type === type) ?? AUDIO_STACK_EFFECTS.find((d) => d.type === type);

export function isAnimatable(type: string, param: StackParam): boolean {
  return param.kind === 'number' && (param.key.startsWith('mask') || !(STATIC_EFFECTS.has(type) || AUDIO_EFFECTS.has(type)));
}

export const defaultParams = (def: StackEffectDef): Record<string, number | string | boolean> => ({ ...effectDefaults(def.type), ...def.apply });
