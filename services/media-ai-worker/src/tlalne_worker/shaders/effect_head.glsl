// Lo que ve un efecto. `grow` es cuánto más grande que el clip es la imagen: las sombras y los giros salen del cuadro.
uniform sampler2D image, original;
uniform float grow;
vec2 at(vec2 p) { return (p - 0.5) / grow + 0.5; }
vec4 src(vec2 p) { return texture(image, at(p)); }
// Lo de afuera es transparente, con el borde suavizado un píxel.
vec4 soft(vec2 p) {
  vec2 q = at(p), w = max(fwidth(q), px * 0.5 / grow), e = clamp(min(q, 1.0 - q) / w + 0.5, 0.0, 1.0);
  vec4 c = texture(image, q); c.a *= e.x * e.y; return c;
}
vec4 vrBlur(vec2 p, float radius) {
  vec3 d = sphere(p), u = normalize(cross(d, abs(d.y) > 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0))), v = cross(d, u); vec4 sum = vec4(0.0);
  for (int i = 0; i < 80; i++) { float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 80.0) * radius; sum += pre(src(unsphere(normalize(d + (u * cos(a) + v * sin(a)) * tan(r))))); }
  return un(sum / 80.0);
}
vec4 glitchAt(vec2 p, float amount, float split, float n) {
  float row = floor(p.y * (8.0 + 24.0 * hash(vec2(n, 5)))), k = hash(vec2(row, n)); vec2 cell = floor(p * vec2(16, 9)); vec2 q = p;
  if (k < amount * 0.6) q.x += (hash(vec2(row, n + 7.0)) - 0.5) * amount * 0.5;
  if (hash(cell + n * 3.0) < amount * 0.15) q += (vec2(hash(cell + n), hash(cell - n)) - 0.5) * 0.3 * amount;
  float s = split * amount * 0.04 * (hash(vec2(n, 11)) * 2.0 - 1.0); vec4 c = src(fract(q));
  return vec4(src(fract(q + vec2(s, 0))).r, c.g, src(fract(q - vec2(s, 0))).b, c.a);
}
