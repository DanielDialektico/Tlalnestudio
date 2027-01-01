// Forma de la máscara, igual a `mask_shape.py`.
uniform float shape, angle, feather, expansion, corner, amount, invert, count; uniform vec2 center, extent; uniform vec2 pts[32];
float maskAt(vec2 at) {
  vec2 p = at / px - center;
  p = vec2(p.x * cos(angle) + p.y * sin(angle), p.y * cos(angle) - p.x * sin(angle));
  float d;
  if (shape < 0.5) {
    float k0 = length(p / extent), k1 = length(p / (extent * extent));
    d = k1 < 1e-9 ? -min(extent.x, extent.y) : k0 * (k0 - 1.0) / k1;
  } else if (shape < 1.5) {
    vec2 q = abs(p) - extent + corner;
    d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
  } else {
    int n = int(count); float s = 1.0; d = 1e18;
    for (int i = 0, j = n - 1; i < n; j = i, i++) {
      vec2 e = pts[j] - pts[i], w = p - pts[i];
      vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-9), 0.0, 1.0);
      d = min(d, dot(b, b));
      bvec3 c = bvec3(p.y >= pts[i].y, p.y < pts[j].y, e.x * w.y > e.y * w.x);
      if (all(c) || all(not(c))) s = -s;
    }
    d = s * sqrt(d);
  }
  float a = clamp(0.5 - (d - expansion) / feather, 0.0, 1.0);
  return (invert > 0.5 ? 1.0 - a : a) * amount;
}
