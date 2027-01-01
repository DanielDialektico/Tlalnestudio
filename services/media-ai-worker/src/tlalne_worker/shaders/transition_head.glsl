// Lo que ve una transición: los dos encuadres, con la opacidad ya multiplicada. `progress` va de 0 (sale A) a 1 (entra B).
uniform sampler2D imageA, imageB;
uniform float progress;
// Con límites: fuera del encuadre es transparente. Sin ellos se repite el borde.
vec4 getA(vec2 p) { return texture(imageA, p); }
vec4 getB(vec2 p) { return texture(imageB, p); }
vec4 cutA(vec2 p) { return inside(p) ? texture(imageA, p) : vec4(0.0); }
vec4 cutB(vec2 p) { return inside(p) ? texture(imageB, p) : vec4(0.0); }
vec4 both(vec2 p, float k) { return k <= 0.0 ? getA(p) : k >= 1.0 ? getB(p) : mix(getA(p), getB(p), k); }
// Mezcla por el filo de una forma: `d` crece hacia lo que aún es A. `w` es lo ancho del filo.
vec4 wipe(vec2 p, float d, float w) { return mix(getB(p), getA(p), clamp(d / max(w, 1e-4) + 0.5, 0.0, 1.0)); }
// Umbral normalizado de aparición, incluidos los extremos con bordes suaves.
vec4 reveal(vec2 p, float threshold, float width) {
  if (progress <= 0.0 || progress >= 1.0) return both(p, progress);
  return wipe(p, threshold - mix(-width * 0.5, 1.0 + width * 0.5, progress), width);
}
float ease(float t) { return t * t * (3.0 - 2.0 * t); }
float hump(float t) { return sin(clamp(t, 0.0, 1.0) * PI); }
float bounce(float t) { return t >= 1.0 ? 1.0 : 1.0 - exp(-3.5 * t) * cos(t * 7.5) * (1.0 - t); }
vec2 heading(float side) { return side < 0.5 ? vec2(1, 0) : side < 1.5 ? vec2(-1, 0) : side < 2.5 ? vec2(0, 1) : vec2(0, -1); }
vec2 wide(vec2 p) { return (p - 0.5) / px * px.y; }
float aspect() { return px.y / px.x; }
vec4 light(vec4 c, vec3 l) { l = max(l, 0.0); return vec4(1.0 - (1.0 - clamp(c.rgb, 0.0, 1.0)) * (1.0 - min(l, vec3(1.0))), max(c.a, min(1.0, max(l.r, max(l.g, l.b))))); }
vec4 blurred(vec2 p, float k, float radius) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 64; i++) { float a = float(i) * 2.39996323; sum += both(p + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 64.0) * radius * px, k); }
  return sum / 64.0;
}
// Los dos encuadres sobre planos en 3D. `q.z` dice si el plano se ve de frente (1) o de espaldas (-1).
vec4 plane(bool second, vec2 p, vec3 angles, float depth) { vec3 q = tilt(p, angles, depth); return q.z == 0.0 || !inside(q.xy) ? vec4(0.0) : second ? getB(q.xy) : getA(q.xy); }
