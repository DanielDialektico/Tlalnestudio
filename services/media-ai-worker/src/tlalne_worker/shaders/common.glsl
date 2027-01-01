// Funciones para todos los sombreadores. `uv` va de 0 a 1 con el cero arriba a la izquierda.
// `px` es lo que mide un píxel del proyecto en `uv`.
in vec2 uv;
out vec4 color;
uniform vec2 px;
uniform float time, duration, stage;
const float PI = 3.14159265;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float rad(float degrees) { return degrees * PI / 180.0; }
float luma(vec3 c) { return dot(c, LUMA); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
// Azar con enteros: da lo mismo en cualquier tarjeta gráfica.
float hash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 40000);
  uint h = q.x * 1597334677u ^ q.y * 3812015801u;
  h = (h ^ (h >> 16)) * 2246822519u; h = (h ^ (h >> 13)) * 3266489917u; h ^= h >> 16;
  return float(h >> 8) / 16777216.0;
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float sum = 0.0, k = 0.5;
  for (int i = 0; i < 5; i++) { sum += k * noise(p); p = p * 2.03 + 17.3; k *= 0.5; }
  return sum / 0.96875;
}
vec3 hsv(vec3 c) { return c.z * mix(vec3(1.0), clamp(abs(fract(c.x + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0), c.y); }
vec3 toHsv(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), d = hi - min(c.r, min(c.g, c.b));
  float h = d < 1e-5 ? 0.0 : hi == c.r ? mod((c.g - c.b) / d, 6.0) : hi == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, hi < 1e-5 ? 0.0 : d / hi, hi);
}
vec3 screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - clamp(b, 0.0, 1.0)); }
bool inside(vec2 p) { return p.x >= 0.0 && p.y >= 0.0 && p.x <= 1.0 && p.y <= 1.0; }
// Color con la opacidad ya multiplicada, y al revés.
vec4 pre(vec4 c) { return vec4(c.rgb * c.a, c.a); }
vec4 un(vec4 c) { return c.a > 0.0005 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }
vec2 mirrored(vec2 p) { return 1.0 - abs(1.0 - mod(p, 2.0)); }
float box(vec2 p, vec2 half_, float r) { vec2 q = abs(p) - half_ + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// Plano inclinado en 3D visto de frente: devuelve el punto de la imagen que se ve en `p` y, en z, si está delante.
vec3 tilt(vec2 p, vec3 angles, float depth) {
  vec3 a = angles; vec2 size = 1.0 / px; float far = max(size.x, size.y) * 1.2;
  vec3 ray = vec3((p - 0.5) * size, far);
  mat3 rx = mat3(1, 0, 0, 0, cos(a.x), sin(a.x), 0, -sin(a.x), cos(a.x));
  mat3 ry = mat3(cos(a.y), 0, -sin(a.y), 0, 1, 0, sin(a.y), 0, cos(a.y));
  mat3 rz = mat3(cos(a.z), sin(a.z), 0, -sin(a.z), cos(a.z), 0, 0, 0, 1);
  mat3 m = ry * rx * rz; vec3 n = m[2], at = vec3(0, 0, far + depth * far);
  float t = dot(at, n) / dot(ray, n);
  vec3 hit = ray * t - at;
  return vec3(vec2(dot(hit, m[0]), dot(hit, m[1])) / size + 0.5, t > 0.0 ? sign(n.z) : 0.0);
}
// Esfera de 360 grados: dirección que se ve en cada punto de una imagen equirrectangular, y al revés.
vec3 sphere(vec2 p) { float a = (p.x - 0.5) * 2.0 * PI, b = (p.y - 0.5) * PI; return vec3(sin(a) * cos(b), sin(b), cos(a) * cos(b)); }
vec2 unsphere(vec3 d) { return vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5); }
vec3 turn(float pan, float tilt_, float roll, vec3 d) { d.xz = rot(-pan) * d.xz; d.yz = rot(tilt_) * d.yz; d.xy = rot(roll) * d.xy; return d; }
vec3 unturn(float pan, float tilt_, float roll, vec3 d) { d.xy = rot(-roll) * d.xy; d.yz = rot(-tilt_) * d.yz; d.xz = rot(pan) * d.xz; return d; }
