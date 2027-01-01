import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../../store/editorStore';
import type { MediaAsset } from '../../types/project';
import { EFFECT_DEFAULTS, effectDefaults } from '../effectOps';
import { AUDIO_EFFECTS, SHADER_EFFECTS } from '../shaders';
import { AUDIO_STACK_EFFECTS, STACK_EFFECTS } from './stackEffects';
import { EFFECT_CATALOG, searchCatalog } from './catalog';
import { CLIP_EFFECTS } from './clipEffects';

const S = () => useEditorStore.getState();
const asset: MediaAsset = {
  id: 'vid', name: 'toma.mp4', kind: 'video', sourcePath: 'C:/toma.mp4', durationSec: 10, width: 1080, height: 1920, hasVideo: true, hasAudio: true,
};
const find = (kind: string) => S().project.clips.find((c) => c.kind === kind)!;

beforeEach(() => {
  S().newProject('Prueba');
  S().importAsset(asset);
  S().insertClipRange('vid', { startSec: 0 });
});

describe('panel Efectos', () => {
  it.each([23.976, 24, 25, 29.97, 30, 50, 60])('aplica 25 fotogramas de vídeo y un segundo de audio a %s fps', fps => {
    const project = S().project;
    useEditorStore.setState({ project: { ...project, settings: { ...project.settings, fps } } });
    const id = find('video').id;
    S().applyCatalogEffect('vt-cross-dissolve', [id], 'in');
    expect(find('video').transitionIn.durationSec * fps).toBeCloseTo(25);
    S().updateClipTransition(id, 'out', { type: 'dip-to-black' });
    expect(find('video').transitionOut.durationSec * fps).toBeCloseTo(25);
    S().insertClipRange('vid', { startSec: 10 });
    S().applyCatalogEffect('vt-cross-dissolve', [id], 'out');
    S().applyCatalogEffect('at-qsin', [id], 'out');
    expect(find('video').cutOut!.durationSec * fps).toBeCloseTo(25);
    expect(find('audio').cutOut!.durationSec).toBe(1);
    S().setCut(id, { durationSec: 12 / fps, align: 'end' });
    S().applyCatalogEffect('vt-irisRound', [id], 'out');
    expect(find('video').cutOut).toMatchObject({ durationSec: 12 / fps, align: 'end' });
  });

  it('busca sin acentos y por sinónimos', () => {
    expect(searchCatalog('mascara').map((i) => i.id)).toEqual(['unsharp-mask', 'opacity-mask', 'gl-extract']);
    expect(searchCatalog('pantalla verde').map((i) => i.id)).toEqual(['ultra-key', 'gl-colorKey']);
    expect(new Set(EFFECT_CATALOG.map((i) => i.id)).size).toBe(EFFECT_CATALOG.length);
  });

  it('los efectos de audio van a la pila del audio, no a la del video, y una secuencia anidada los rechaza', () => {
    expect(AUDIO_EFFECTS.size).toBe(52);
    AUDIO_STACK_EFFECTS.forEach((def) => S().applyCatalogEffect(def.id, [find('video').id]));
    expect(find('audio').effectStack!.map((e) => e.type)).toEqual([...AUDIO_EFFECTS.keys()]);
    expect(find('video').effectStack).toBeUndefined();
    const all = [...Object.keys(EFFECT_DEFAULTS), ...SHADER_EFFECTS.keys(), ...AUDIO_EFFECTS.keys()];
    expect(new Set(all).size).toBe(all.length);
    const seq = S().project.assets.map((a) => ({ ...a, sequenceId: 'otra' }));
    useEditorStore.setState({ project: { ...S().project, assets: seq } });
    const before = S().project.clips;
    S().applyCatalogEffect('au-volume', [find('audio').id]);
    expect(S().project.clips).toBe(before);
  });

  it('los medidores no modifican el audio y el texto se puede editar por separado', () => {
    const project = S().project;
    S().applyCatalogEffect('loudness-radar', [find('video').id]);
    expect(S().meter).toEqual({ clipId: find('audio').id, radar: true });
    expect(S().project).toBe(project);
    S().applyCatalogEffect('loudness-meter', [find('audio').id]);
    expect(S().meter?.radar).toBe(false);
    S().applyCatalogEffect('simple-text', [find('video').id]);
    expect(S().project.overlays?.at(-1)?.kind).toBe('text');
  });

  it('cada ajuste rápido de audio se nota al aplicarlo y quitarlo deja el clip como estaba', () => {
    for (const def of CLIP_EFFECTS) {
      const before = JSON.stringify(S().project.clips);
      S().patchClipEffects(find('audio').id, def.apply);
      expect(def.isActive(find('audio')), def.id).toBe(true);
      S().patchClipEffects(find('audio').id, def.remove);
      expect(JSON.stringify(S().project.clips), def.id).toBe(before);
    }
  });

  it('cada efecto de vídeo entra a la pila y todos sus controles existen en el motor', () => {
    STACK_EFFECTS.forEach((def, i) => {
      S().applyCatalogEffect(def.id);
      const stack = find('video').effectStack!;
      expect(stack).toHaveLength(i + 1);
      expect(stack[i].type).toBe(def.type);
      for (const p of def.params) expect(effectDefaults(def.type)!, `${def.id}.${p.key}`).toHaveProperty(p.key);
      for (const key of Object.keys(def.apply ?? {})) expect(effectDefaults(def.type)!).toHaveProperty(key);
    });
    expect(new Set(find('video').effectStack!.map((e) => e.id)).size).toBe(STACK_EFFECTS.length);
    expect([...Object.keys(EFFECT_DEFAULTS), ...SHADER_EFFECTS.keys()].sort()).toEqual(STACK_EFFECTS.map((d) => d.type).sort());
    expect(find('audio').effectStack).toBeUndefined();
  });

  it('la transición va al extremo donde se suelta, y sin borde al más cercano al cabezal', () => {
    S().applyCatalogEffect('vt-glitchCut', [find('video').id], 'out');
    expect([find('video').transitionIn.type, find('video').transitionOut.type]).toEqual(['none', 'glitchCut']);
    S().setPlayheadSec(1);
    S().applyCatalogEffect('at-tri');
    expect(find('audio').audio).toMatchObject({ fadeCurve: 'tri', fadeInSec: 1, fadeOutSec: 0 });
  });

  it('encuentra transiciones por sus nombres en inglés y distingue las familias clásicas', () => {
    for (const [query, id] of [['VR ChromA Leaks', 'vt-vrChromaLoss'], ['Non-Additive Dissolve', 'vt-nonAdditive'],
      ['Band Slide', 'vt-bandSlide'], ['Iris Round', 'vt-irisRound'], ['Morph Cut', 'vt-motionBlend'], ['Constant Power', 'at-qsin']]) {
      expect(searchCatalog(query).map(i => i.id), query).toContain(id);
    }
    const classic = [
      'additiveDissolve', 'cross-dissolve', 'dip-to-black', 'dipToWhite', 'filmDissolve', 'motionBlend', 'nonAdditive',
      'vrChromaLoss', 'vrGradientWipe', 'vrIris', 'vrLightLoss', 'vrLightRays', 'vrMobius', 'vrBlocks', 'vrSphereBlur',
      'irisBox', 'irisCross', 'irisDiamond', 'irisRound', 'pagePeel', 'pageTurn',
      'bandSlide', 'centerSplit', 'push', 'slideOver', 'splitSlide', 'whip',
      'bandWipe', 'barnDoors', 'checkerWipe', 'checkerBoard', 'clockWipe', 'inset', 'splatter', 'pinwheel',
      'radialWipe', 'randomBlocks', 'randomWipe', 'spiralBoxes', 'blinds', 'wedgeWipe', 'linearWipe', 'zigZag', 'crossZoom',
    ];
    const ids = EFFECT_CATALOG.filter(i => i.action.type === 'transition').map(i => i.id);
    expect(new Set(classic).size).toBe(44);
    expect(ids).toEqual(expect.arrayContaining(classic.map(id => 'vt-' + id)));
  });

  it('cubre las familias modernas del inventario de Premiere y sus herramientas de audio', () => {
    const transitions = [
      'popIn slideIn foldIn pullIn flipIn elasticIn blockIn spinIn',
      'stretchWipe starWipe plateauWipe neonWipe panelWipe clockWipe linearWipe radialWipe softWipe',
      'reel reel3d filmReel slideOver splitSlide push stretchSlide whip',
      'motionBlend additiveDissolve blurDissolve cross-dissolve filmDissolve dipToWhite dipToColor dip-to-black mosaicDissolve burnAlpha lumaFade',
      'kaleidoscope chaos glassBreak vhsDamage liquid tvPower glitchCut grunge flicker earthquake',
      'shapeDissolve shapeFlow motionTween cameraMove',
      'lightSweep lensBlur zoomBlurCut directionalCut radialCut glintCut flash chromaLeak lightLeak phosphor chromaBurn stripeCut rayCut glowCut solarizeCut crossZoom',
      'textAnimator typewriter pagePeel mirrorCut spin3d spinBack3d frameCut waveCut blinds sliceCut',
      'vrGradientWipe vrIris vrBlocks vrSphereBlur vrChromaLoss vrLightLoss vrLightRays vrMobius',
    ].join(' ').split(' ');
    expect(new Set(transitions).size).toBe(84);
    const video = [
      'auto-align auto-reframe simple-text lumetri lens brightness-contrast hue black-white invert levels leave-color tint vignette',
      'gaussian-blur unsharp-mask ultra-key luma-key track-matte rgb-split noise mosaic find-edges posterize flip-h flip-v mirror',
    ].join(' ').split(' ');
    const shaders = [
      'extract colorKey logoKey ascCdl alphaAdjust gammaCorrection colorFilter videoLimiter channelMixer procAmp colorReplace gradientTint',
      'bokehBlur compoundBlur zoomBlur channelBlur directionalBlur focalBlur radialBlur simpleSharpen antiFlicker',
      'magnify waveWarp turbulentDisplace spherize twirl cornerPin stabilize bevelEmboss emboss roughEdges strobe brushStrokes',
      'gradientFill fourColor colorFill glint lensFlare lightingEffects lightLeaks godRays echoGlow edgeGlow magicGlow',
      'basic3d bevelAlpha longShadow dropShadow posterizeTime scaleUp scaleDown moveFx spinFx offsetFx spacer motionTile',
      'rotate3d cameraShake wiggle transformFx cineon timecodeBurn roundedCrop strokeFx',
      'vrAberration vrGradient vrBlur vrDenoise vrSharpen vrGlitch vrPlane vrProjection vrGlow vrRotate vrNoise',
    ].join(' ').split(' ');
    const required = [...transitions.map(id => 'vt-' + id), ...video, ...shaders.map(id => 'gl-' + id),
      'at-exp', 'at-tri', 'at-qsin', 'au-ambiBinaural', 'au-ambiPanner', 'loudness-meter', 'loudness-radar'];
    const available = new Set(EFFECT_CATALOG.map(i => i.id));
    expect(required.filter(id => !available.has(id))).toEqual([]);
    for (const family of ['Cinematográfico', 'Filmstocks', 'Monocromo', 'SpeedLooks', 'Técnico']) {
      expect(searchCatalog('Lumetri ' + family)).toHaveLength(1);
    }
  });

  it('el PIP de un video vertical queda dentro del encuadre', () => {
    S().applyCatalogEffect('pip-br');
    const t = find('video').transform;
    const { width, height } = S().project.settings;
    const mediaW = height * (1080 / 1920);
    expect(width / 2 + t.x + (mediaW * t.scale) / 2).toBeCloseTo(width - height * 0.04, -1);
    expect(height / 2 + t.y + (height * t.scale) / 2).toBeCloseTo(height - height * 0.04, -1);
  });

  it('al editar la máscara desde el audio vinculado selecciona el video y lo coloca en el monitor', () => {
    const v = find('video');
    S().setSelectedClipId(find('audio').id);
    S().setPlayheadSec(12);
    S().setIsPlaying(true);
    S().applyCatalogEffect('opacity-mask');
    expect(S().activeMask).toEqual({ clipId: v.id, effectId: find('video').effectStack![0].id });
    expect(S().selectedClipId).toBe(v.id);
    expect(S().playheadSec).toBe(v.startSec);
    expect(S().isPlaying).toBe(false);
    S().setTool('object-mask');
    expect(S().activeMask).toBeNull();
    S().toggleTrackFlag(v.trackId, 'locked');
    S().updateClipMatting(v.id, { enabled: true });
    expect(find('video').matting.enabled).toBe(false);
  });

  it('respeta las pistas bloqueadas', () => {
    S().toggleTrackFlag('v1', 'locked');
    const before = S().project.clips;
    S().applyCatalogEffect('gaussian-blur');
    expect(S().project.clips).toBe(before);
  });
});

describe('keyframes en Controles de efectos', () => {
  it('el cronómetro crea un keyframe, y al apagarlo conserva el valor visible', () => {
    const id = find('video').id;
    S().setTransformAtPlayhead(id, { scale: 1 });
    S().toggleAnimation(id, 'scale');
    S().setPlayheadSec(2);
    S().setTransformAtPlayhead(id, { scale: 2 });
    expect(find('video').keyframes.scale).toHaveLength(2);
    S().setPlayheadSec(1);
    S().toggleAnimation(id, 'scale');
    expect(find('video').keyframes.scale).toEqual([]);
    expect(find('video').transform.scale).toBeCloseTo(1.5);
  });

  it('mover un keyframe lo mantiene en el clip y no lo encima con otro', () => {
    const id = find('audio').id;
    S().toggleAnimation(id, 'volumeDb');
    S().setPlayheadSec(4);
    S().setTransformAtPlayhead(id, { volumeDb: -6 });
    const second = find('audio').keyframes.volumeDb![1];
    S().updateKeyframe(id, 'volumeDb', second.id, { timeSec: 99 });
    expect(find('audio').keyframes.volumeDb![1].timeSec).toBe(10);
    S().updateKeyframe(id, 'volumeDb', second.id, { timeSec: 0 });
    expect(find('audio').keyframes.volumeDb!.map((k) => k.timeSec)).toEqual([0, 10]);
  });
});
