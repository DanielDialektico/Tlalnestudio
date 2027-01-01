import { curveTable } from './toneCurve';
import type { CubeLutData } from './cubeLut';
import type { EffectOp } from './effectOps';
import { maskUniforms } from './maskShape';
import { MASK_GLSL, SHADER_EFFECTS, SHADER_TRANSITIONS, effectCode, shaderUniforms, transitionCode } from './shaders';

/**
 * Procesa la imagen de un clip en la GPU, una pasada por efecto.
 * Los sombreadores de este archivo hacen la misma cuenta que el filtro FFmpeg de `tlalne_worker/effect_ops.py`;
 * los de `shaders.ts` son los mismos que usa la exportación.
 */

const VERTEX = `#version 300 es
in vec2 pos; out vec2 uv; uniform float flip_y, grow_uv;
void main() { uv = pos * 0.5 * grow_uv + 0.5; gl_Position = vec4(pos.x, pos.y * flip_y, 0.0, 1.0); }`;

const PRECISION = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
`;
const HEAD = `${PRECISION}in vec2 uv; out vec4 color;
uniform sampler2D image; uniform vec2 px;
`;

const FRAGMENTS = {
  copy: `void main() { color = texture(image, uv); }`,
  /** Centra la imagen en un lienzo más grande; el margen queda transparente. */
  enlarge: `void main() { color = texture(image, uv); if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) color.a = 0.0; }`,
  matte: `uniform sampler2D mask; uniform vec2 turn;
    void main() { color = texture(image, uv); color.a *= texture(mask, mix(uv, 1.0 - uv, turn)).g; }`,
  chromaKey: `uniform vec3 key; uniform float similarity, blend;
    vec2 chroma(vec3 c) { return vec2(dot(c, vec3(-0.148223, -0.290993, 0.439216)), dot(c, vec3(0.439216, -0.367788, -0.071427))); }
    void main() {
      color = texture(image, uv);
      vec2 k = chroma(key); float d = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 e = chroma(texture(image, uv + vec2(x, y) * px).rgb) - k;
        d += sqrt(dot(e, e) * 0.5);
      }
      d /= 9.0;
      color.a *= blend > 0.0001 ? clamp((d - similarity) / blend, 0.0, 1.0) : step(similarity, d);
    }`,
  sharpen: `uniform float amount;
    const float W[3] = float[3](6.0, 4.0, 1.0);
    void main() {
      color = texture(image, uv);
      vec3 blur = vec3(0.0);
      for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++)
        blur += texture(image, uv + vec2(x, y) * px).rgb * W[abs(x)] * W[abs(y)] / 256.0;
      color.rgb = clamp(color.rgb + amount * dot(color.rgb - blur, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
    }`,
  lut: `uniform sampler3D lut; uniform float size, intensity;
    void main() {
      color = texture(image, uv);
      color.rgb = mix(color.rgb, texture(lut, (color.rgb * (size - 1.0) + 0.5) / size).rgb, intensity);
    }`,
  grade: `uniform vec3 gain; uniform float contrast, highlights, shadows, saturation, whites, blacks, vibrance;
    void main() {
      color = texture(image, uv);
      vec3 c = clamp((clamp(color.rgb * gain, 0.0, 1.0) - 0.5) * contrast + 0.5, 0.0, 1.0);
      float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = clamp(c + 1.6875 * (shadows * y * (1.0 - y) * (1.0 - y) + highlights * y * y * (1.0 - y))
        + 0.25 * (whites * y * y * y * y + blacks * (1.0 - y) * (1.0 - y) * (1.0 - y) * (1.0 - y)), 0.0, 1.0);
      float spread = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c = clamp(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.0 + vibrance * (1.0 - spread)), 0.0, 1.0);
      color.rgb = clamp(mix(vec3(dot(c, vec3(0.213, 0.715, 0.072))), c, saturation), 0.0, 1.0);
    }`,
  colorWheels: `uniform vec3 low, mid, high;
    void main() {
      color = texture(image, uv);
      float y = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb = clamp(color.rgb + low * (1.0 - y) * (1.0 - y) + mid * 2.0 * y * (1.0 - y) + high * y * y, 0.0, 1.0);
    }`,
  curves: `uniform sampler2D table;
    void main() {
      color = texture(image, uv);
      ivec3 at = ivec3(color.rgb * 255.0 + 0.5);
      color.rgb = vec3(texelFetch(table, ivec2(at.r, 0), 0).r, texelFetch(table, ivec2(at.g, 0), 0).g, texelFetch(table, ivec2(at.b, 0), 0).b);
    }`,
  aberration: `uniform float shift;
    void main() {
      color = texture(image, uv);
      color.r = texture(image, uv - vec2(shift * px.x, 0.0)).r;
      color.b = texture(image, uv + vec2(shift * px.x, 0.0)).b;
    }`,
  pixelArt: `uniform vec2 cells; uniform float levels;
    void main() {
      color = texture(image, (floor(uv * cells) + 0.5) / cells);
      color.rgb = floor(color.rgb * (levels - 1.0) + 0.5) / (levels - 1.0);
    }`,
  vignette: `uniform float angle;
    void main() {
      color = texture(image, uv);
      vec2 d = (uv - 0.5) / px;
      float c = cos(angle * length(d) / length(0.5 / px));
      color.rgb *= c * c * c * c;
    }`,
  gaussianBlur: `uniform vec2 axis; uniform float sigma;
    void main() {
      float reach = ceil(sigma * 3.0), stride = max(1.0, reach / 40.0), total = 0.0;
      vec4 sum = vec4(0.0);
      for (float i = -reach; i <= reach + 0.01; i += stride) {
        float w = exp(-i * i / (2.0 * sigma * sigma));
        sum += texture(image, uv + axis * i * px) * w;
        total += w;
      }
      color = sum / total;
    }`,
  mosaic: `uniform vec2 cells;
    void main() {
      vec2 cell = floor(uv / px / cells) * cells * px, span = min(cells * px, 1.0 - cell);
      vec4 sum = vec4(0.0);
      for (int y = 0; y < 12; y++) for (int x = 0; x < 12; x++) sum += texture(image, cell + span * (vec2(x, y) + 0.5) / 12.0);
      color = sum / 144.0;
    }`,
  posterize: `uniform float levels;
    void main() { color = texture(image, uv); color.rgb = floor(color.rgb * (levels - 1.0) + 0.5) / (levels - 1.0); }`,
  invert: `uniform float amount;
    void main() { color = texture(image, uv); color.rgb = mix(color.rgb, 1.0 - color.rgb, amount); }`,
  linear: `uniform vec3 gain, offset;
    void main() { color = texture(image, uv); color.rgb = clamp(color.rgb * gain + offset, 0.0, 1.0); }`,
  levels: `uniform float inBlack, inWhite, gamma, outBlack, outWhite;
    void main() {
      color = texture(image, uv);
      vec3 c = clamp((color.rgb - inBlack) / max(inWhite - inBlack, 0.001), 0.0, 1.0);
      color.rgb = clamp(outBlack + pow(c, vec3(1.0 / gamma)) * (outWhite - outBlack), 0.0, 1.0);
    }`,
  hue: `uniform float angle, saturation, lightness;
    void main() {
      color = texture(image, uv);
      vec3 w = vec3(0.213, 0.715, 0.072); vec3 c = color.rgb;
      float cs = cos(angle), sn = sin(angle);
      c = clamp(dot(c, w) + cs * (c - dot(c, w)) + sn * vec3(
        dot(c, vec3(-0.213, -0.715, 0.928)), dot(c, vec3(0.143, 0.140, -0.283)), dot(c, vec3(-0.787, 0.715, 0.072))), 0.0, 1.0);
      c = clamp(mix(vec3(dot(c, w)), c, saturation), 0.0, 1.0);
      color.rgb = clamp(c + lightness, 0.0, 1.0);
    }`,
  tint: `uniform vec3 black, white; uniform float amount;
    void main() { color = texture(image, uv); color.rgb = mix(color.rgb, mix(black, white, dot(color.rgb, vec3(0.2126, 0.7152, 0.0722))), amount); }`,
  leaveColor: `uniform vec3 key; uniform float tolerance, softness, amount;
    vec2 chroma(vec3 c) { return vec2(dot(c, vec3(-0.148223, -0.290993, 0.439216)), dot(c, vec3(0.439216, -0.367788, -0.071427))); }
    void main() {
      color = texture(image, uv);
      vec2 e = chroma(color.rgb) - chroma(key);
      float away = clamp((sqrt(dot(e, e) * 0.5) - tolerance) / max(softness, 0.02), 0.0, 1.0);
      color.rgb = mix(color.rgb, vec3(dot(color.rgb, vec3(0.2126, 0.7152, 0.0722))), away * amount);
    }`,
  threshold: `uniform float level;
    void main() { color = texture(image, uv); color.rgb = vec3(step(level, dot(color.rgb, vec3(0.2126, 0.7152, 0.0722)))); }`,
  solarize: `uniform float threshold;
    void main() { color = texture(image, uv); color.rgb = mix(color.rgb, 1.0 - color.rgb, step(threshold + 0.001, color.rgb)); }`,
  remap: `uniform vec2 dir; uniform float fold;
    void main() {
      vec2 at = uv;
      if (fold > 0.5) at = mix(at, 1.0 - at, step(0.5, dir * (uv - 0.5) + 0.5 - 1e-6) * abs(dir));
      else at = mix(at, 1.0 - at, dir);
      color = texture(image, at);
    }`,
  lens: `uniform float k1;
    void main() {
      // FFmpeg mide desde el píxel central, sin el medio píxel de las texturas.
      vec2 size = 1.0 / px, mid = floor(size * 0.5), d = uv * size - 0.5 - mid;
      vec2 at = (mid + d * (1.0 + k1 * dot(d, d) * 4.0 / dot(size, size)) + 1.0) * px;
      color = texture(image, at);
      if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, vec2(1.0)))) color = vec4(0.0, 0.0, 0.0, color.a);
    }`,
  noise: `uniform float amount, tinted, seed;
    float rnd(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
    void main() {
      color = texture(image, uv);
      vec3 at = vec3(floor(uv / px), seed);
      float n = rnd(at);
      vec3 grain = tinted > 0.5 ? vec3(n, rnd(at + 19.0), rnd(at + 47.0)) : vec3(n);
      color.rgb = clamp(color.rgb + (grain - 0.5) * amount * 100.0 / 255.0, 0.0, 1.0);
    }`,
  bright: `uniform float threshold, intensity;
    void main() { color = texture(image, uv); color.rgb = clamp((color.rgb - threshold) / (1.0 - threshold), 0.0, 1.0) * intensity; }`,
  screen: `uniform sampler2D before;
    void main() { color = texture(before, uv); color.rgb = 1.0 - (1.0 - color.rgb) * (1.0 - texture(image, uv).rgb); }`,
  findEdges: `uniform float invert;
    vec3 at(float x, float y) { return texture(image, uv + vec2(x, y) * px).rgb; }
    void main() {
      color = texture(image, uv);
      vec3 gx = at(1., -1.) + 2. * at(1., 0.) + at(1., 1.) - at(-1., -1.) - 2. * at(-1., 0.) - at(-1., 1.);
      vec3 gy = at(-1., 1.) + 2. * at(0., 1.) + at(1., 1.) - at(-1., -1.) - 2. * at(0., -1.) - at(1., -1.);
      vec3 e = clamp(sqrt(gx * gx + gy * gy), 0.0, 1.0);
      color.rgb = invert > 0.5 ? 1.0 - e : e;
    }`,
  lumaKey: `uniform float threshold, softness, invert;
    void main() {
      color = texture(image, uv);
      float a = clamp((dot(color.rgb, vec3(0.2126, 0.7152, 0.0722)) - threshold) / softness + 0.5, 0.0, 1.0);
      color.a *= invert > 0.5 ? 1.0 - a : a;
    }`,
  maskAlpha: `${MASK_GLSL}
    void main() { color = texture(image, uv); color.a *= maskAt(uv); }`,
  maskMix: `uniform sampler2D before;
  ${MASK_GLSL}
    uniform float grow;
    void main() { vec2 p = (uv - 0.5) / grow + 0.5; color = mix(texture(before, p), texture(image, p), maskAt(uv)); }`,
};

type PassName = keyof typeof FRAGMENTS;

export interface ClipRenderRequest {
  source: TexImageSource;
  sourceSize: [number, number];
  /** Máscara de recorte IA: su canal verde es la opacidad. */
  mask?: TexImageSource | null;
  /** Tamaño del resultado en píxeles. */
  size: [number, number];
  /** Tamaño de la imagen del clip en píxeles del proyecto: fija la escala de los efectos. */
  projectSize: [number, number];
  ops: EffectOp[];
  /** Cuánto más grande que el clip es la imagen; `size` ya lo incluye. */
  grow?: number;
  /** La fuente ya viene agrandada por una pasada anterior. */
  grown?: boolean;
  luts: Map<string, CubeLutData | null>;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#?[0-9a-f]{6}$/i.test(hex) ? hex.replace('#', '') : '00FF00';
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export function pixelArtSize(targetWidth: number, width: number, height: number): [number, number] {
  const w = Math.max(180, Math.min(720, Math.floor(targetWidth)));
  return [w, Math.max(2, Math.floor((w * height) / width + 0.5))];
}

/** Tamaño de cada bloque del mosaico, en píxeles del proyecto. */
export function mosaicBlock(columns: number, rows: number, size: [number, number]): [number, number] {
  return [Math.max(1, Math.round(size[0] / Math.max(1, columns))), Math.max(1, Math.round(size[1] / Math.max(1, rows)))];
}

/** Color de una rueda: el ángulo da el tono (rojo a la derecha) y la distancia, cuánto tiñe. */
export function wheelOffset(x: number, y: number, light: number): number[] {
  const h = 0.8660254;
  return [x, -0.5 * x + h * y, -0.5 * x - h * y].map((v) => 0.35 * v + 0.35 * light);
}

class ClipRenderer {
  readonly canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext;
  private programs = new Map<string, WebGLProgram>();
  private targets: { texture: WebGLTexture; frame: WebGLFramebuffer }[] = [];
  private targetSize = '';
  private inputs: WebGLTexture[];
  private luts = new WeakMap<CubeLutData, WebGLTexture>();

  constructor() {
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 no está disponible');
    this.gl = gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.inputs = [this.texture(gl.TEXTURE_2D), this.texture(gl.TEXTURE_2D)];
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  private curve: { key: string; texture: WebGLTexture } | null = null;

  private texture(kind: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(kind, tex);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(kind, name, value);
    }
    return tex;
  }

  private program(name: string, source?: string): WebGLProgram {
    const cached = this.programs.get(name);
    if (cached) return cached;
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [kind, code] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, source ? PRECISION + source : HEAD + FRAGMENTS[name as PassName]],
    ] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'pos');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Efecto ${name}: ${gl.getProgramInfoLog(program)}`);
    }
    this.programs.set(name, program);
    return program;
  }

  private resize(width: number, height: number): void {
    const key = `${width}x${height}`;
    if (key === this.targetSize) return;
    const gl = this.gl;
    this.targetSize = key;
    this.canvas.width = width;
    this.canvas.height = height;
    for (const t of this.targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.frame);
    }
    this.targets = [0, 1, 2, 3].map(() => {
      const texture = this.texture(gl.TEXTURE_2D);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const frame = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, frame };
    });
  }

  private upload(slot: number, source: TexImageSource, minify: boolean): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.inputs[slot]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (minify) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minify ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  }

  private curveTexture(op: Parameters<typeof curveTable>[0]): WebGLTexture {
    const gl = this.gl;
    const key = [op.master, op.red, op.green, op.blue].join('|');
    this.curve ??= { key: '', texture: this.texture(gl.TEXTURE_2D) };
    if (this.curve.key !== key) {
      gl.bindTexture(gl.TEXTURE_2D, this.curve.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveTable(op));
      this.curve.key = key;
    }
    return this.curve.texture;
  }

  private lutTexture(lut: CubeLutData): WebGLTexture {
    const cached = this.luts.get(lut);
    if (cached) return cached;
    const gl = this.gl;
    const tex = this.texture(gl.TEXTURE_3D);
    const rgba = new Float32Array(lut.size ** 3 * 4);
    for (let i = 0; i < lut.size ** 3; i++) rgba.set(lut.data.subarray(i * 3, i * 3 + 3), i * 4);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.FLOAT, rgba);
    this.luts.set(lut, tex);
    return tex;
  }

  /** Devuelve un lienzo compartido: hay que copiarlo antes de la siguiente llamada. */
  render(req: ClipRenderRequest): HTMLCanvasElement {
    const gl = this.gl;
    const [width, height] = req.size;
    const grow = req.grow ?? 1;
    const full: [number, number] = [req.projectSize[0] * grow, req.projectSize[1] * grow];
    this.resize(width, height);
    this.upload(0, req.source, req.sourceSize[0] > width * 1.5);
    if (req.mask) this.upload(1, req.mask, false);
    gl.viewport(0, 0, width, height);

    let input = this.inputs[0];
    /** Resultados que una pasada posterior todavía necesita. */
    const held = new Set<WebGLTexture>();
    const pass = (name: PassName | `fx:${string}`, uniforms: Record<string, number | number[]> = {}, extra?: [number, WebGLTexture, string], source?: string) => {
      const program = this.program(name, source);
      const target = this.targets.find((t) => t.texture !== input && !held.has(t.texture))!;
      gl.useProgram(program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      if (extra) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(extra[0], extra[1]);
        gl.uniform1i(gl.getUniformLocation(program, extra[2]), 1);
        gl.activeTexture(gl.TEXTURE0);
      }
      this.setUniforms(program, { flip_y: 1, grow_uv: 1, grow: 1, px: [1 / full[0], 1 / full[1]], ...uniforms });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      input = target.texture;
    };

    const blur = (sigma: number, direction = 'both') => {
      if (sigma < 0.1) return;
      if (direction !== 'vertical') pass('gaussianBlur', { sigma, axis: [1, 0] });
      if (direction !== 'horizontal') pass('gaussianBlur', { sigma, axis: [0, 1] });
    };

    /** Los sombreadores compartidos miden sobre el clip, no sobre la imagen agrandada. */
    const clipSpace = { px: [1 / req.projectSize[0], 1 / req.projectSize[1]], grow, grow_uv: grow };
    const shifted = (center: number[]) => center.map((v, i) => v + ((grow - 1) / 2) * req.projectSize[i]);
    if (grow > 1 && !req.grown) pass('enlarge', { grow_uv: grow });
    else pass('copy');
    for (const op of req.ops) {
      const before = input;
      const mask = maskUniforms(op, req.projectSize);
      held.clear();
      held.add(before);
      switch (op.type) {
        case 'shader': {
          const def = SHADER_EFFECTS.get(op.shader);
          if (!def) break;
          const values = { ...clipSpace, ...shaderUniforms(def, op.params), time: op.time, duration: Math.max(op.duration, 1e-3) };
          for (let stage = 0; stage < def.passes; stage++) pass(`fx:${def.id}`, { ...values, stage }, [gl.TEXTURE_2D, before, 'original'], effectCode(def));
          break;
        }
        case 'chromaKey':
          pass('chromaKey', { key: hexToRgb(op.color), similarity: op.similarity, blend: op.blend });
          break;
        case 'sharpen':
          pass('sharpen', { amount: op.amount });
          break;
        case 'lut': {
          const lut = req.luts.get(op.lutId);
          if (lut) pass('lut', { size: lut.size, intensity: op.intensity }, [gl.TEXTURE_3D, this.lutTexture(lut), 'lut']);
          break;
        }
        case 'grade': {
          const e = 1 + op.exposure;
          pass('grade', {
            gain: [(1 + 0.25 * op.temperature) * e, (1 - 0.25 * op.tint) * e, (1 - 0.25 * op.temperature) * e],
            contrast: op.contrast,
            highlights: op.highlights,
            shadows: op.shadows,
            saturation: op.saturation,
            whites: op.whites,
            blacks: op.blacks,
            vibrance: op.vibrance,
          });
          break;
        }
        case 'colorWheels':
          pass('colorWheels', { low: wheelOffset(op.shadowX, op.shadowY, op.shadowL), mid: wheelOffset(op.midX, op.midY, op.midL), high: wheelOffset(op.lightX, op.lightY, op.lightL) });
          break;
        case 'curves':
          pass('curves', {}, [gl.TEXTURE_2D, this.curveTexture(op), 'table']);
          break;
        case 'aberration':
          pass('aberration', { shift: Math.round(op.shift) });
          break;
        case 'pixelArt':
          pass('pixelArt', {
            cells: pixelArtSize(op.width, full[0], full[1]),
            levels: Math.max(4, Math.min(32, Math.floor(op.levels))),
          });
          break;
        case 'vignette':
          pass('vignette', { angle: Math.max(0, Math.min(1.4, op.amount * 1.1)) });
          break;
        case 'gaussianBlur':
          blur(op.radius, op.direction);
          break;
        case 'mosaic':
          pass('mosaic', { cells: mosaicBlock(op.columns, op.rows, full) });
          break;
        case 'posterize':
          pass('posterize', { levels: Math.max(2, Math.round(op.levels)) });
          break;
        case 'invert':
          pass('invert', { amount: op.amount });
          break;
        case 'brightnessContrast': {
          const gain = 1 + op.contrast;
          const offset = 0.5 - 0.5 * gain + 0.5 * op.brightness;
          pass('linear', { gain: [gain, gain, gain], offset: [offset, offset, offset] });
          break;
        }
        case 'rgbBalance':
          pass('linear', { gain: [op.red, op.green, op.blue], offset: [0, 0, 0] });
          break;
        case 'levels':
          pass('levels', { inBlack: op.inBlack, inWhite: op.inWhite, gamma: Math.max(0.1, op.gamma), outBlack: op.outBlack, outWhite: op.outWhite });
          break;
        case 'hue':
          pass('hue', { angle: (op.hue * Math.PI) / 180, saturation: op.saturation, lightness: op.lightness });
          break;
        case 'tint':
          pass('tint', { black: hexToRgb(op.black), white: hexToRgb(op.white), amount: op.amount });
          break;
        case 'blackWhite':
          pass('tint', { black: [0, 0, 0], white: [1, 1, 1], amount: op.amount });
          break;
        case 'leaveColor':
          pass('leaveColor', { key: hexToRgb(op.color), tolerance: op.tolerance, softness: op.softness, amount: op.amount });
          break;
        case 'threshold':
          pass('threshold', { level: op.level });
          break;
        case 'solarize':
          pass('solarize', { threshold: op.threshold });
          break;
        case 'flipH':
          pass('remap', { dir: [1, 0], fold: 0 });
          break;
        case 'flipV':
          pass('remap', { dir: [0, 1], fold: 0 });
          break;
        case 'mirror':
          pass('remap', { dir: { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[op.side] ?? [1, 0], fold: 1 });
          break;
        case 'lens':
          pass('lens', { k1: -op.curvature });
          break;
        case 'noise':
          pass('noise', { amount: op.amount, tinted: op.color ? 1 : 0, seed: Math.floor(Math.random() * 1000) });
          break;
        case 'glow':
          pass('bright', { threshold: Math.min(0.99, op.threshold), intensity: op.intensity });
          blur(op.radius);
          pass('screen', {}, [gl.TEXTURE_2D, before, 'before']);
          break;
        case 'findEdges':
          pass('findEdges', { invert: op.invert ? 1 : 0 });
          break;
        case 'lumaKey':
          pass('lumaKey', { threshold: op.threshold, softness: Math.max(0.004, op.softness), invert: op.invert ? 1 : 0 });
          break;
        case 'mask':
          if (mask) pass('maskAlpha', { ...clipSpace, grow_uv: 1, px: [1 / full[0], 1 / full[1]], ...mask, center: shifted(mask.center as number[]) });
          break;
      }
      if (mask && op.type !== 'mask' && input !== before) pass('maskMix', { ...clipSpace, ...mask }, [gl.TEXTURE_2D, before, 'before']);
    }
    // El recorte se hizo sobre el original: si un efecto voltea la imagen, también lo voltea a él.
    const turned = (type: EffectOp['type']) => req.ops.filter((op) => op.type === type && !op.maskShape).length % 2;
    if (req.mask) pass('matte', { turn: [turned('flipH'), turned('flipV')] }, [gl.TEXTURE_2D, this.inputs[1], 'mask']);

    return this.show(input);
  }

  /** Mezcla dos encuadres con una transición. Sin uno de ellos, ese lado es transparente. */
  transition(type: string, params: Record<string, unknown>, progress: number, a: TexImageSource | null, b: TexImageSource | null, size: [number, number], projectSize: [number, number], durationSec: number): HTMLCanvasElement {
    const gl = this.gl;
    const def = SHADER_TRANSITIONS.get(type)!;
    this.resize(...size);
    gl.viewport(0, 0, ...size);
    // Los sombreadores de transición trabajan con el color ya multiplicado por la opacidad.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const [slot, source] of [a, b].entries()) {
      if (source) this.upload(slot, source, false);
      else {
        gl.bindTexture(gl.TEXTURE_2D, this.inputs[slot]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const program = this.program(`tr:${type}`, transitionCode(def));
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[0].frame);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.inputs[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.inputs[0]);
    gl.uniform1i(gl.getUniformLocation(program, 'imageA'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'imageB'), 1);
    const duration = Math.max(durationSec, 1e-3);
    this.setUniforms(program, { flip_y: 1, grow_uv: 1, px: [1 / projectSize[0], 1 / projectSize[1]], ...shaderUniforms(def, params), progress, time: progress * duration, duration });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.show(this.targets[0].texture);
  }

  private setUniforms(program: WebGLProgram, values: Record<string, number | number[]>): void {
    const gl = this.gl;
    for (const [key, value] of Object.entries(values)) {
      const at = gl.getUniformLocation(program, key);
      if (typeof value === 'number') gl.uniform1f(at, value);
      else if (value.length === 3) gl.uniform3fv(at, value);
      else gl.uniform2fv(at, value);
    }
  }

  /** Última copia al lienzo, que tiene el eje vertical invertido respecto a las texturas. */
  private show(texture: WebGLTexture): HTMLCanvasElement {
    const gl = this.gl;
    const program = this.program('copy');
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    this.setUniforms(program, { flip_y: -1, grow_uv: 1 });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.canvas;
  }
}

let shared: ClipRenderer | null = null;

export function getClipRenderer(): ClipRenderer {
  if (!shared || shared.lost) shared = new ClipRenderer();
  return shared;
}
