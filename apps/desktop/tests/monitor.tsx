import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MaskBox } from '../src/components/MaskBox';
import { EffectControlsPanel } from '../src/components/EffectControlsPanel';
import { ProgramMonitor } from '../src/components/ProgramMonitor';
import { EffectsPanel } from '../src/components/EffectsPanel';
import { getClipRenderer } from '../src/engine/clipRenderer';
import { registerLayer } from '../src/engine/programFrame';
import { clipOps } from '../src/engine/effectOps';
import { EFFECT_CATALOG } from '../src/engine/effects/catalog';
import { MASK_DEFAULTS, type MaskParams } from '../src/engine/maskShape';
import { SHADER_TRANSITIONS } from '../src/engine/shaders';
import { useEditorStore } from '../src/store/editorStore';

function check(ok: unknown, label: string) {
  if (!ok) throw new Error(label);
}

async function run() {
  const size: [number, number] = [160, 90];
  const media = { width: size[0], height: size[1] };
  const solid = (fill: string) => {
    const c = Object.assign(document.createElement('canvas'), media);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, ...size);
    return c;
  };
  const red = solid('red'), blue = solid('blue');
  const renderer = getClipRenderer(), gl = renderer.canvas.getContext('webgl2')!;
  const pixel = (x: number, y: number) => {
    const rgba = new Uint8Array(4);
    gl.readPixels(x, size[1]-1-y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    return rgba;
  };
  const store = useEditorStore.getState;
  store().newProject('Prueba WebGL');
  store().importAsset({ id:'src', name:'src', kind:'video', durationSec:5, ...media, sourcePath:'src', hasVideo:true, hasAudio:false });
  store().insertClipRange('src', { startSec:0 });
  const clip = () => store().project.clips[0];
  const request = { source:red, sourceSize:size, size, projectSize:size, luts:new Map() };
  for (const item of EFFECT_CATALOG) {
    const a = item.action;
    if (item.media !== 'video') continue;
    if (a.type === 'effect') {
      store().applyCatalogEffect(item.id);
      const ops = clipOps(clip(), 0.4);
      renderer.render({ ...request, ops });
      store().undo();
    }
    if (a.type === 'transition' && SHADER_TRANSITIONS.has(a.transition)) {
      for (const t of [0, 0.45, 1]) {
        renderer.transition(a.transition, {}, t, red, blue, size, size, 1);
        if (t !== 0.45) check(pixel(80,45)[t*2] >= 250, item.id + ' extremo ' + t);
      }
    }
    check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), 'WebGL: ' + item.id);
  }

  const logo = solid('transparent');
  const logoCtx = logo.getContext('2d')!;
  logoCtx.fillStyle = 'white';
  logoCtx.fillRect(0,0,80,90);
  const unregister = registerLayer(clip().id, { element: logo, size: () => size });
  store().applyCatalogEffect('auto-align');
  check(Math.abs(clip().transform.x - store().project.settings.width / 4) <= 1, 'Centrar logotipo');
  store().undo();
  store().applyCatalogEffect('auto-reframe');
  check(clip().transform.x === 0, 'Limitar al encuadre');
  store().undo();
  unregister();
  const root = createRoot(document.getElementById('root')!);
  let mask: MaskParams = { ...MASK_DEFAULTS, maskShape:'path', maskW:100, maskH:100, maskFeather:0 };
  let cancelled = false;
  const draw = () => flushSync(() => root.render(
    <MaskBox mask={mask} pose={clip().transform} media={media} frame={media} toStage={p => p}
      fromClient={e => ({x:e.clientX,y:e.clientY})} onChange={p => Object.assign(mask,p)} onCancel={() => {cancelled = true;}} />
  ));
  draw();
  const point = (x: number,y: number) => {
    document.querySelector('[data-mask-canvas]')!.dispatchEvent(new PointerEvent('pointerdown',{ bubbles:true, clientX:x, clientY:y }));
    draw();
  };
  const key = (key: string) => { window.dispatchEvent(new KeyboardEvent('keydown',{key})); draw(); };
  point(20,10); point(80,10); point(80,50); point(20,50);
  key('Backspace');
  check(document.querySelectorAll('[data-mask-point]').length === 3,'Borrar un vértice');
  point(20,50);
  const render = () => renderer.render({ ...request, ops:[{type:'mask',...mask}] });
  render();
  check(pixel(130,60)[3] === 255, 'Trazado abierto');
  key('Enter');
  render();
  check(pixel(28,15)[3] === 255 && pixel(28,68)[3] === 0 && pixel(86,30)[3] === 0, 'Cerrar trazado y orientación Y');
  mask.maskExpansion = 10;
  render();
  check(pixel(86,30)[3] === 255, 'Expansión');
  mask.maskInvert = true;
  render();
  check(pixel(86,30)[3] === 0 && pixel(120,30)[3] === 255, 'Invertir');
  mask.maskPoints = '';
  draw(); key('Escape'); check(cancelled, 'Cancelar');
  flushSync(() => {
    store().setSelectedClipId(clip().id);
    root.render(<><ProgramMonitor /><EffectControlsPanel /><EffectsPanel /></>);
  });
  const find = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw Error('Falta el control ' + selector);
    return element;
  };
  const click = (selector: string) => flushSync(() => find(selector).click());
  click('[aria-label="Crear máscara de pluma en Opacidad"]');
  find('[data-mask-canvas]');
  flushSync(() => window.dispatchEvent(new KeyboardEvent('keydown',{ key:'Escape' })));
  check(!clip().effectStack?.length && !store().activeMask, 'Cancelar desde el monitor');
  click('[aria-label="Crear máscara de rectángulo en Opacidad"]');
  find('[data-mask-body]');
  const input = find('[aria-label="Buscar en Efectos"]');
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'iris diamond');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const row = find('.tl-fx-item');
  row.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
  await new Promise(resolve => setTimeout(resolve, 550));
  const preview = find('.tl-fx-preview canvas') as HTMLCanvasElement;
  check(preview.getContext('2d')!.getImageData(100,50,1,1).data[3] > 0, 'Miniatura de transición');
  const favorite = find('.tl-fx-star');
  favorite.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true }));
  check(clip().transitionIn.type === 'none', 'Favorito no aplica efecto');
  flushSync(() => input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  check(clip().transitionIn.type === 'irisDiamond', 'Aplicar resultado único');
  root.unmount();
  return Object.fromEntries([...new Set(EFFECT_CATALOG.map(i => i.root))].map(root => [root,EFFECT_CATALOG.filter(i=>i.root === root).length]));
}
Object.assign(window, { monitorResult:run() });
