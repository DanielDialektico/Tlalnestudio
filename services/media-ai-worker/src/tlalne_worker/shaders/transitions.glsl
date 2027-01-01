// Transiciones de video, con las mismas reglas de encabezado que `effects.glsl`.
// Cada una escribe `vec4 tx(vec2 p)` con el color multiplicado por la opacidad.

//@ popIn | Aparición | Animación | pop aparecer escala rebote | El clip que entra aparece creciendo con un rebote.
uniform float overshoot; //# Rebote | toggle | 1
vec4 tx(vec2 p) { float s = overshoot > 0.5 ? bounce(progress) : ease(progress); return over(cutB((p - 0.5) / max(s, 0.001) + 0.5), getA(p)); }

//@ slideIn | Desplazamiento | Animación | entrar mover suave | El clip que entra llega desde un lado y frena con suavidad.
uniform float side; //# Desde | Izquierda, Derecha, Arriba, Abajo | 1
vec4 tx(vec2 p) { float t = 1.0 - pow(1.0 - progress, 3.0); return over(cutB(p + heading(side) * (1.0 - t)), getA(p)); }

//@ foldIn | Pliegue | Animación | doblar papel acordeón | El encuadre se dobla como papel y al abrirse muestra el otro clip.
uniform float folds; //# Pliegues | 2 | 12 | 1 | 4
vec4 tx(vec2 p) {
  float t = hump(progress), w = 1.0 - 0.85 * t, x = (p.x - 0.5) / w + 0.5; if (x < 0.0 || x > 1.0) return vec4(0.0);
  float f = fract(x * folds), s = mod(floor(x * folds), 2.0) < 0.5 ? f : 1.0 - f, y = (p.y - 0.5) * (1.0 + 0.25 * t * s) + 0.5;
  vec4 c = both(vec2(x, y), step(0.5, progress)); return inside(vec2(x, y)) ? vec4(c.rgb * (1.0 - 0.5 * t * s), c.a) : vec4(0.0);
}

//@ pullIn | Tracción | Animación | jalar arrastrar tirar | El clip que entra jala al anterior, que se estira antes de irse.
uniform float side; //# Dirección | Izquierda, Derecha, Arriba, Abajo | 0
vec4 tx(vec2 p) {
  vec2 d = heading(side); float t = ease(progress), s = dot(p - 0.5, d) + 0.5, edge = 1.0 - t;
  return s > edge ? getB(p - d * edge) : getA(p + d * (s / max(edge, 1e-3) * pow(max(s, 0.0) / max(edge, 1e-3), t) - s));
}

//@ flipIn | Volteo | Animación | voltear tarjeta girar | El encuadre se voltea como una tarjeta y del otro lado está el nuevo clip.
uniform float axis; //# Eje | Vertical, Horizontal | 0
vec4 tx(vec2 p) {
  float a = PI * ease(progress); bool back = a > PI / 2.0; float b = back ? a - PI : a;
  return plane(back, p, axis < 0.5 ? vec3(0, b, 0) : vec3(b, 0, 0), 0.35 * hump(progress));
}

//@ elasticIn | Elástico | Animación | goma rebote estirar | El clip entra estirado como goma y rebota hasta quedar en su lugar.
uniform float side; //# Desde | Izquierda, Derecha, Arriba, Abajo | 1
vec4 tx(vec2 p) {
  vec2 d = heading(side); float t = bounce(progress), s = 1.0 + 0.6 * (1.0 - progress) * abs(1.0 - t); vec2 q = p + d * (1.0 - t) * 1.4;
  q = mix(q, (q - 0.5) / s + 0.5, abs(d)); return over(getB(clamp(q, 0.0, 1.0)) * (inside(q) || t > 1.0 ? 1.0 : 0.0), getA(p));
}

//@ blockIn | En bloque | Animación | bloques piezas cuadros | El nuevo clip se arma con bloques que caen uno tras otro.
uniform float columns; //# Columnas | 2 | 20 | 1 | 8
uniform float rows; //# Filas | 2 | 12 | 1 | 5
vec4 tx(vec2 p) {
  vec2 n = vec2(columns, rows); vec4 c = getA(p);
  for (float i = 0.0; i < rows; i++) { vec2 cell = vec2(floor(p.x * n.x), i); float t = ease(clamp(progress * 2.0 - hash(cell) * 0.6 - (1.0 - i / rows) * 0.4, 0.0, 1.0)); vec2 q = vec2(p.x, p.y + 1.2 * (1.0 - t)); if (floor(q.y * n.y) == i && t > 0.0) c = over(getB(q), c); }
  return c;
}

//@ spinIn | Giratorio | Animación | girar rotar crecer | El clip entra girando mientras crece.
uniform float turns; //# Vueltas | -4 | 4 | 0.25 | 1
vec4 tx(vec2 p) { float t = ease(progress); vec2 q = rot(-(1.0 - t) * turns * 2.0 * PI) * ((p - 0.5) / px) * px / max(t, 0.001) + 0.5; return over(cutB(q), getA(p)); }

//@ stretchWipe | Barrido con estiramiento | Barrido | estirar lado | El nuevo clip se despliega estirándose desde un lado.
uniform float side; //# Desde | Izquierda, Derecha, Arriba, Abajo | 0
vec4 tx(vec2 p) { float t = ease(progress), s = dot(p - 0.5, heading(side)) + 0.5; vec2 d = abs(heading(side)); vec2 q = mix(p, side == 0.0 || side == 2.0 ? p / max(t, 0.001) : 1.0 - (1.0 - p) / max(t, 0.001), d); return s < t ? getB(q) : getA(p); }

//@ starWipe | Barrido de estrella | Barrido | estrella forma iris | Una estrella crece desde el centro y descubre el nuevo clip.
uniform float points; //# Puntas | 3 | 12 | 1 | 5
uniform float turn_; //# Giro | -360 | 360 | 1 | 45 | °
uniform float feather; //# Desvanecido | 0 | 0.5 | 0.005 | 0.01 | %
vec4 tx(vec2 p) {
  vec2 q = rot(-rad(turn_) * progress) * wide(p); float a = atan(q.x, -q.y), b = PI / points; a = abs(mod(a, 2.0 * b) - b);
  float far = pow(progress, 1.3) * length(vec2(aspect(), 1.0)) * 1.2, near = far * 0.43, r = far * near * sin(b) / max(cos(a) * near * sin(b) - sin(a) * (near * cos(b) - far), 1e-5); return wipe(p, length(q) - r, max(feather, px.y * 1.5));
}

//@ plateauWipe | Barrido de meseta | Barrido | escalones niveles meseta | El filo avanza en escalones.
uniform float steps_; //# Escalones | 2 | 24 | 1 | 7
uniform float angle; //# Ángulo | -180 | 180 | 1 | 0 | °
vec4 tx(vec2 p) { vec2 q = rot(-rad(angle)) * (p - 0.5) + 0.5; float k = floor(q.y * steps_) / steps_; return wipe(p, q.x - (progress * 1.5 - abs(k + 0.5 / steps_ - 0.5)), px.x * 1.5); }

//@ neonWipe | Barrido de neón | Barrido | línea luz brillo neón | Una línea de luz cruza el encuadre y cambia el clip a su paso.
uniform vec3 tint; //# Color | #3FE0D0
uniform float angle; //# Ángulo | -180 | 180 | 1 | 20 | °
uniform float glow; //# Brillo | 0 | 3 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float e = dot(p - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5 - mix(-0.15, 1.15, progress), a = abs(e);
  return light(wipe(p, e, px.x * 1.5), (tint * (exp(-a * 30.0) + 0.5 * exp(-a * 9.0)) + exp(-a * 220.0)) * glow * smoothstep(0.0, 0.06, progress) * smoothstep(1.0, 0.94, progress));
}

//@ panelWipe | Barrido de panel | Barrido | paneles franjas color | Unas franjas de color tapan el encuadre y al irse dejan el nuevo clip.
uniform float panels; //# Paneles | 1 | 12 | 1 | 4
uniform vec3 first; //# Color 1 | #730303
uniform vec3 last; //# Color 2 | #E8B04B
vec4 tx(vec2 p) {
  float n = floor(p.y * panels), lag = n / panels * 0.3, head = ease(clamp(progress * 1.6 - lag, 0.0, 1.0)), tail = ease(clamp(progress * 1.6 - lag - 0.3, 0.0, 1.0));
  return p.x < tail ? getB(p) : p.x < head ? vec4(mix(first, last, panels > 1.0 ? n / (panels - 1.0) : 0.0), 1.0) : getA(p);
}

//@ clockWipe | Barrido de reloj | Barrido | manecilla radial clock | Una manecilla da la vuelta y descubre el nuevo clip.
uniform float feather; //# Desvanecido | 0 | 0.5 | 0.005 | 0 | %
uniform float back; //# Al revés | toggle | 0
vec4 tx(vec2 p) { vec2 q = wide(p); float a = fract(atan(q.x, -q.y) / (2.0 * PI) + 1.0); if (back > 0.5) a = 1.0 - a; float w = max(feather, 0.002); return progress <= 0.0 ? getA(p) : wipe(p, a - mix(-w, 1.0 + w, progress), w); }

//@ linearWipe | Barrido lineal | Barrido | línea wipe ángulo borde | Un filo recto cruza el encuadre, con ángulo, suavidad y borde.
uniform float angle; //# Ángulo | -180 | 180 | 1 | 0 | °
uniform float feather; //# Desvanecido | 0 | 1 | 0.005 | 0 | %
uniform float border; //# Ancho del borde | 0 | 0.2 | 0.001 | 0 | %
uniform vec3 tint; //# Color del borde | #FFFFFF
vec4 tx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float w = max(feather, px.x * 1.5), m = w * 0.5 + border;
  float e = dot(p - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5 - mix(-m, 1.0 + m, progress);
  vec4 c = wipe(p, e, w); return border > 0.0 ? mix(c, vec4(tint, 1.0), clamp((border * 0.5 - abs(e)) / (px.x * 1.5) + 0.5, 0.0, 1.0)) : c;
}

//@ radialWipe | Barrido radial | Barrido | círculo iris esquina | Un círculo crece o una manecilla gira desde la esquina.
uniform float shape; //# Forma | Círculo, Desde la esquina | 0
uniform float feather; //# Desvanecido | 0 | 0.5 | 0.005 | 0.02 | %
uniform float flip; //# Cerrar en vez de abrir | toggle | 0
vec4 tx(vec2 p) {
  float w = max(feather, px.y * 1.5); if (shape > 0.5) { float a = atan(p.y * px.x / px.y * aspect() * aspect(), p.x * aspect()) / (PI / 2.0); return wipe(p, a - mix(-w, 1.0 + w, progress), w); }
  float r = length(wide(p)), full = length(vec2(aspect(), 1.0)) * 0.5 + w; return flip > 0.5 ? wipe(p, full * (1.0 - progress) - r, w) : wipe(p, r - mix(-w, full, progress), w);
}

//@ softWipe | Barrido suave | Barrido | suave difuso degradado | Un filo muy difuso cruza el encuadre.
uniform float angle; //# Ángulo | -180 | 180 | 1 | 0 | °
uniform float feather; //# Suavidad | 0.05 | 2 | 0.01 | 0.5 | %
vec4 tx(vec2 p) { vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float e = dot(p - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5; return mix(getA(p), getB(p), ease(clamp((mix(-feather, 1.0, progress) + feather - e) / feather, 0.0, 1.0))); }

//@ reel | Carrete | Deslizar | tira rodar varios slot | El encuadre corre como un carrete y pasa varias veces antes de parar.
uniform float laps; //# Vueltas | 1 | 8 | 1 | 3
uniform float side; //# Dirección | Izquierda, Derecha, Arriba, Abajo | 3
vec4 tx(vec2 p) {
  float t = ease(progress) * laps, speed = hump(progress) * laps * 0.06; vec2 d = heading(side); vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) { vec2 q = p - d * (t + speed * (float(i) / 15.0 - 0.5)); float n = -dot(floor(q), d); sum += n < 0.5 ? getA(fract(q)) : n > laps - 0.5 ? getB(fract(q)) : both(fract(q), mod(n, 2.0)); }
  return sum / 16.0;
}

//@ reel3d | Carrete 3D | Deslizar | rodillo cilindro cubo 3d | Los clips giran sobre un cilindro.
uniform float axis; //# Giro | Horizontal, Vertical | 0
vec4 tx(vec2 p) {
  float t = ease(progress), away = 0.45 * hump(progress); vec2 q = (p - 0.5) * (1.0 + away); float u = axis < 0.5 ? q.x : q.y, v = axis < 0.5 ? q.y : q.x;
  float k = sin(clamp(abs(u), 0.0, 1.0) * PI / 2.0), bend = mix(u, sign(u) * asin(min(1.0, abs(u) * 1.25)) / 1.6 * 1.25, hump(progress)), at = bend + t + 0.5; v *= 1.0 + 0.35 * k * k * hump(progress);
  if (abs(v) > 0.5 || at < 0.0 || at > 2.0) return vec4(0.0);
  vec2 s = axis < 0.5 ? vec2(fract(at), v + 0.5) : vec2(v + 0.5, fract(at)); vec4 c = at < 1.0 ? getA(s) : getB(s); return vec4(c.rgb * (1.0 - 0.6 * k * hump(progress)), c.a);
}

//@ filmReel | Carrete de película | Deslizar | cinta perforaciones cine rollo | Una cinta de película corre hacia arriba con sus perforaciones.
uniform float laps; //# Fotogramas que pasan | 1 | 8 | 1 | 2
vec4 tx(vec2 p) {
  float k = smoothstep(0.0, 0.15, progress) * smoothstep(1.0, 0.85, progress), t = ease(progress) * laps, shake = (hash(vec2(floor(progress * 40.0), 3)) - 0.5) * 0.006 * k;
  vec2 q = vec2((p.x - 0.5) * (1.0 + 0.24 * k) + 0.5 + shake, p.y + t); float y = (fract(q.y) - 0.5) * (1.0 + 0.08 * k) + 0.5, n = floor(q.y);
  vec4 film = vec4(0.03, 0.025, 0.02, 1.0);
  if (q.x < 0.0 || q.x > 1.0) { float e = (q.x < 0.0 ? -q.x : q.x - 1.0) / 0.12; vec2 h = vec2(e - 0.5, fract(q.y * 8.0) - 0.5); return box(h, vec2(0.22, 0.25), 0.08) < 0.0 ? vec4(0.9, 0.88, 0.82, 1.0) : film; }
  if (y < 0.0 || y > 1.0) return film;
  return n < 0.5 ? getA(vec2(q.x, y)) : n > laps - 0.5 ? getB(vec2(q.x, y)) : both(vec2(q.x, y), mod(n, 2.0));
}

//@ slideOver | Deslizar | Deslizar | slide cubrir encima | El nuevo clip se desliza encima del anterior, que se queda quieto.
uniform float side; //# Desde | Izquierda, Derecha, Arriba, Abajo | 0
vec4 tx(vec2 p) { return over(cutB(p + heading(side) * (1.0 - ease(progress))), getA(p)); }

//@ splitSlide | Dividir | Deslizar | split puertas mitades abrir | El clip que sale se parte en dos y las mitades se apartan.
uniform float axis; //# Corte | Vertical, Horizontal | 0
uniform float border; //# Ancho del borde | 0 | 0.1 | 0.001 | 0 | %
uniform vec3 tint; //# Color del borde | #000000
vec4 tx(vec2 p) { vec2 d = axis < 0.5 ? vec2(1, 0) : vec2(0, 1); float s = dot(p - 0.5, d), t = ease(progress) * (0.5 + border); return abs(s) < t - border ? getB(p) : abs(s) < t ? vec4(tint, 1.0) : getA(p - d * sign(s) * t); }

//@ push | Empujar | Deslizar | push lado | El nuevo clip empuja al anterior fuera del encuadre.
uniform float side; //# Hacia | Derecha, Izquierda, Abajo, Arriba | 1
vec4 tx(vec2 p) { vec2 q = p - heading(side) * ease(progress) ; return inside(q) ? getA(q) : getB(q + heading(side)); }

//@ stretchSlide | Estiramiento | Deslizar | estirar aplastar cubo | El nuevo clip se estira mientras el anterior se aplasta hacia el otro lado.
uniform float side; //# Desde | Izquierda, Derecha, Arriba, Abajo | 0
vec4 tx(vec2 p) {
  float t = clamp(ease(progress), 0.0, 1.0); bool x = side < 1.5, first = side == 0.0 || side == 2.0; float s = x ? p.x : p.y; if (!first) s = 1.0 - s;
  bool b = s < t; float u = b ? s / max(t, 1e-4) : (s - t) / max(1.0 - t, 1e-4); if (!first) u = 1.0 - u; vec2 q = x ? vec2(u, p.y) : vec2(p.x, u); return b ? getB(q) : getA(q);
}

//@ whip | Latigazo | Deslizar | whip pan barrido rápido cámara | Un giro de cámara muy rápido, con desenfoque de movimiento.
uniform float side; //# Dirección | Derecha, Izquierda, Abajo, Arriba | 1
uniform float blur; //# Desenfoque | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float t = ease(ease(progress)), speed = 0.5 * hump(ease(progress)) * blur; vec2 d = heading(side); vec4 sum = vec4(0.0); float j = hash(p / px) - 0.5;
  for (int i = 0; i < 40; i++) { vec2 q = p - d * (2.0 * t + speed * ((float(i) + 0.5 + j) / 40.0 - 0.5)); float n = -dot(q - 0.5, d); sum += n < 1.0 ? getA(mirrored(q + 4.0)) : getB(mirrored(q + 2.0 * d + 4.0)); }
  return sum / 40.0;
}

//@ additiveDissolve | Disolución aditiva | Disolver | sumar luz | Suma los dos clips mientras se cruzan, y la imagen se aclara.
vec4 tx(vec2 p) { float a = min(1.0, 2.0 - 2.0 * progress), b = min(1.0, 2.0 * progress); vec4 s = getA(p) * a + getB(p) * b; return vec4(min(s.rgb, vec3(1.0)), min(1.0, s.a)); }

//@ blurDissolve | Disolución con desenfoque | Disolver | blur suave difuminar | Los dos clips se desenfocan mientras se cruzan.
uniform float radius; //# Desenfoque | 0 | 150 | 1 | 50 | px
vec4 tx(vec2 p) { return blurred(p, ease(progress), radius * hump(progress)); }

//@ filmDissolve | Disolución de película | Disolver | lineal luz gamma cine | Disolución en luz lineal, como la película: las luces aguantan más que las sombras.
vec4 tx(vec2 p) { vec4 a = getA(p), b = getB(p); return vec4(pow(mix(pow(a.rgb, vec3(2.2)), pow(b.rgb, vec3(2.2)), progress), vec3(1.0 / 2.2)), mix(a.a, b.a, progress)); }

//@ dipToWhite | Fundido a blanco | Disolver | dip white destello | Pasa por blanco.
vec4 tx(vec2 p) { vec4 w = vec4(1.0); return progress < 0.5 ? mix(getA(p), w, progress * 2.0) : mix(w, getB(p), progress * 2.0 - 1.0); }

//@ dipToColor | Fundido a color | Disolver | dip color | Pasa por un color a elegir.
uniform vec3 tint; //# Color | #730303
vec4 tx(vec2 p) { vec4 w = vec4(tint, 1.0); return progress < 0.5 ? mix(getA(p), w, progress * 2.0) : mix(w, getB(p), progress * 2.0 - 1.0); }

//@ mosaicDissolve | Mosaico | Disolver | pixelar bloques cuadros | La imagen se vuelve bloques cada vez más grandes y al aclararse es el otro clip.
uniform float size; //# Bloque más grande | 4 | 300 | 1 | 90 | px
vec4 tx(vec2 p) {
  float s = floor(size * hump(progress)); if (s < 2.0) return both(p, step(0.5, progress)); vec2 cell = (floor((p - 0.5) / px / s)) * s * px + 0.5; vec4 sum = vec4(0.0);
  for (int y = 0; y < 5; y++) for (int x = 0; x < 5; x++) sum += both(clamp(cell + (vec2(x, y) + 0.5) / 5.0 * s * px, 0.0, 1.0), smoothstep(0.35, 0.65, progress));
  return sum / 25.0;
}

//@ burnAlpha | Quemar alfa | Disolver | quemar papel fuego burn | El clip que sale se consume como papel quemado, con el filo encendido.
uniform vec3 tint; //# Color del fuego | #FF7A18
uniform float size; //# Tamaño | 20 | 800 | 1 | 220 | px
uniform float edge; //# Ancho del filo | 0 | 0.4 | 0.005 | 0.1 | %
vec4 tx(vec2 p) {
  float n = fbm(p / px / size) * 0.9 + 0.05, e = n - mix(-edge - 0.02, 1.02, progress); vec4 c = wipe(p, e, 0.01);
  float hot = e > 0.0 ? 1.0 - clamp(e / max(edge, 0.001), 0.0, 1.0) : 0.0; vec4 a = vec4(c.rgb * (1.0 - hot * 0.8), c.a); return light(a, (tint * hot * hot * 1.3 + vec3(1, 0.9, 0.6) * pow(hot, 8.0)));
}

//@ lumaFade | Transición de luminancia | Disolver | luma fade brillo | Primero cambian las zonas claras y después las oscuras, o al revés.
uniform float softness; //# Suavidad | 0.01 | 1 | 0.005 | 0.25 | %
uniform float flip; //# Empezar por lo oscuro | toggle | 0
vec4 tx(vec2 p) { float y = luma(un(getA(p)).rgb); if (flip < 0.5) y = 1.0 - y; return mix(getA(p), getB(p), clamp((mix(-softness, 1.0, progress) + softness - y) / softness, 0.0, 1.0)); }

//@ kaleidoscope | Caleidoscopio | Grunge y distorsión | espejos simetría | La imagen se multiplica en espejos que giran.
uniform float segments; //# Segmentos | 2 | 16 | 1 | 6
uniform float turn_; //# Giro | -360 | 360 | 1 | 90 | °
vec4 tx(vec2 p) {
  float k = smoothstep(0.0, 0.3, progress) * smoothstep(1.0, 0.7, progress); vec2 q = wide(p); float r = length(q), a = atan(q.y, q.x) + rad(turn_) * progress, s = 2.0 * PI / segments; a = abs(mod(a, s) - s * 0.5);
  vec2 v = mirrored(vec2(cos(a), sin(a)) * r * px.x / px.y + 2.5); return mix(both(p, ease(progress)), both(v, ease(progress)), k);
}

//@ chaos | Caos | Grunge y distorsión | desorden temblar caótico | La imagen salta, gira y cambia de tamaño sin orden.
uniform float amount; //# Cantidad | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float n = floor(progress * 18.0), k = hump(progress) * amount; vec2 d = vec2(hash(vec2(n, 1)), hash(vec2(n, 2))) - 0.5;
  vec2 q = rot((hash(vec2(n, 3)) - 0.5) * 1.2 * k) * ((p - 0.5) / px) * px / (1.0 + hash(vec2(n, 4)) * k) + 0.5 + d * 0.5 * k; float s = 0.02 * k, b = step(hash(vec2(n, 5)), progress) ; if (n < 1.0) b = 0.0; if (n > 16.0) b = 1.0;
  q = q + 2.0; vec4 c = both(mirrored(q), b); return vec4(both(mirrored(q + vec2(s, 0)), b).r, c.g, both(mirrored(q - vec2(s, 0)), b).b, c.a);
}

//@ glassBreak | Cristal | Grunge y distorsión | vidrio refracción facetas | La imagen se ve a través de facetas de cristal que se mueven.
uniform float size; //# Tamaño de faceta | 20 | 500 | 1 | 130 | px
uniform float amount; //# Refracción | 0 | 1 | 0.005 | 0.35 | %
vec4 tx(vec2 p) {
  vec2 q = p / px / size, i = floor(q), best = vec2(0.0); float near = 9.0, second = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = i + vec2(x, y), o = c + vec2(hash(c), hash(c + 57.0)); float d = length(q - o); if (d < near) { second = near; near = d; best = c; } else second = min(second, d); }
  float k = hump(progress); vec2 v = (vec2(hash(best + 11.0), hash(best + 23.0)) - 0.5) * amount * k; float t = smoothstep(0.0, 1.0, clamp(progress * 1.6 - hash(best + 5.0) * 0.6, 0.0, 1.0));
  return light(both(mirrored(p + v + 2.0), t), vec3(0.5 * k * (1.0 - smoothstep(0.0, 0.05, second - near)) + 0.12 * k * hash(best + 3.0)));
}

//@ vhsDamage | Daños en VHS | Grunge y distorsión | cinta casete retro ruido | Cinta de video dañada: líneas corridas, nieve y colores sangrados.
uniform float amount; //# Daño | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float k = hump(progress) * amount, n = floor(progress * 24.0), y = p.y / px.y / 4.0; float bar = smoothstep(0.12, 0.0, abs(fract(p.y + progress * 1.7) - 0.5) - 0.02);
  float d = (hash(vec2(floor(y), n)) - 0.5) * 0.03 * k + bar * (noise(vec2(floor(y) * 0.3, n)) - 0.5) * 0.3 * k + sin(p.y * 9.0 + n) * 0.006 * k; vec2 q = vec2(p.x + d, p.y); float b = smoothstep(0.45, 0.55, progress + (hash(vec2(floor(y / 6.0), n)) - 0.5) * 0.3 * k), s = 0.012 * k;
  vec4 c = both(q, b); c = vec4(both(q + vec2(s, 0), b).r, c.g, both(q - vec2(s, 0), b).b, c.a); float snow = step(1.0 - 0.06 * k - 0.35 * bar * k, hash(vec2(floor(p.x / px.x / 5.0), floor(y)) + n * 7.0));
  return light(vec4(c.rgb * (1.0 - 0.15 * k * step(0.5, fract(p.y / px.y / 4.0))), c.a), vec3(snow * 0.7));
}

//@ liquid | Distorsión líquida | Grunge y distorsión | agua derretir fluido | Los clips se funden como líquido revuelto.
uniform float amount; //# Distorsión | 0 | 2 | 0.01 | 1 | %
uniform float size; //# Tamaño | 50 | 1000 | 1 | 320 | px
vec4 tx(vec2 p) { vec2 q = p / px / size, d = vec2(fbm(q + progress), fbm(q + 37.0 - progress)) - 0.5; float b = smoothstep(0.0, 0.3, progress * 1.3 - fbm(q * 1.5 + 9.0)); return mix(getA(mirrored(p + d * progress * amount + 2.0)), getB(mirrored(p - d * (1.0 - progress) * amount + 2.0)), progress >= 1.0 ? 1.0 : b); }

//@ tvPower | Encendido de TV | Grunge y distorsión | televisor apagar crt línea | El encuadre se cierra en una línea de luz como un televisor viejo y se enciende con el otro clip.
vec4 tx(vec2 p) {
  bool b = progress > 0.5; float t = b ? (1.0 - progress) * 2.0 : progress * 2.0, h = max(0.004, 1.0 - smoothstep(0.0, 0.6, t)), w = max(0.002, 1.0 - smoothstep(0.6, 1.0, t)); vec2 q = (p - 0.5) / vec2(w, h) + 0.5;
  vec4 c = inside(q) ? both(q, b ? 1.0 : 0.0) : vec4(0, 0, 0, 1); return light(c, inside(q) ? vec3(smoothstep(0.1, 0.6, t)) : vec3(0.8 * exp(-length((p - 0.5) / vec2(w * 0.8 + 0.02, 0.03)) * 3.0) * smoothstep(0.3, 0.7, t)));
}

//@ glitchCut | Glitch digital | Grunge y distorsión | error bloques rgb señal | Bloques y colores corridos como una señal digital dañada.
uniform float amount; //# Cantidad | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float n = floor(progress * 20.0), k = hump(progress) * amount, row = floor(p.y * (6.0 + 20.0 * hash(vec2(n, 5)))), r = hash(vec2(row, n)); vec2 cell = floor(p * vec2(16, 9)), q = p;
  if (r < 0.5 * k) q.x += (hash(vec2(row, n + 7.0)) - 0.5) * 0.4 * k; if (hash(cell + n * 3.0) < 0.15 * k) q += (vec2(hash(cell + n), hash(cell - n)) - 0.5) * 0.3;
  float b = step(hash(vec2(row, n + 31.0)) * 0.6 + 0.2, progress), s = 0.03 * k * (hash(vec2(n, 11)) * 2.0 - 1.0); q = fract(q); vec4 c = both(q, b); return vec4(both(fract(q + vec2(s, 0)), b).r, c.g, both(fract(q - vec2(s, 0)), b).b, c.a);
}

//@ grunge | Grunge | Grunge y distorsión | manchas textura sucio tinta | Manchas ásperas de tinta se extienden y descubren el nuevo clip.
uniform float size; //# Tamaño | 20 | 800 | 1 | 260 | px
uniform vec3 tint; //# Color de la mancha | #14100C
uniform float edge; //# Borde manchado | 0 | 0.4 | 0.005 | 0.12 | %
vec4 tx(vec2 p) {
  vec2 q = p / px / size; float n = fbm(q) * 0.65 + fbm(q * 6.0 + 5.0) * 0.25 + hash(p / px / 2.0) * 0.1, e = (n - 0.5) * 1.5 + 0.5 - mix(-0.25 - edge, 1.2, progress);
  return e < 0.0 ? getB(p) : mix(vec4(tint, 1.0), getA(p), smoothstep(edge * 0.6, edge + 0.001, e));
}

//@ flicker | Parpadeo | Grunge y distorsión | alternar flash estrobo | Los dos clips se alternan cada vez más rápido.
uniform float times; //# Cambios | 2 | 30 | 1 | 10
uniform float flash; //# Destello | 0 | 1 | 0.005 | 0.3 | %
vec4 tx(vec2 p) { float n = floor(progress * times), b = n < 0.5 ? 0.0 : n > times - 1.5 ? 1.0 : mod(n, 2.0); return light(both(p, b), vec3(flash * hump(progress) * (1.0 - fract(progress * times)))); }

//@ earthquake | Terremoto | Grunge y distorsión | temblor sacudir vibrar | La cámara se sacude con fuerza mientras cambia el clip.
uniform float amount; //# Fuerza | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float k = hump(progress) * amount, t = progress * 26.0; vec4 sum = vec4(0.0);
  for (int i = 0; i < 8; i++) { float u = t + float(i) * 0.06; vec2 d = vec2(noise(vec2(u, 1)), noise(vec2(u, 9))) - 0.5; sum += both(mirrored(rot((noise(vec2(u, 21)) - 0.5) * 0.25 * k) * ((p - 0.5) / px) * px / (1.0 + 0.1 * k) + 0.5 + d * 0.35 * k + 2.0), smoothstep(0.42, 0.58, progress)); }
  return sum / 8.0;
}

//@ shapeDissolve | Disolución de forma | Herramientas inteligentes | puntos círculos trama rombos | El nuevo clip aparece por una trama de formas que crecen.
uniform float shape; //# Forma | Círculos, Rombos, Cuadrados | 0
uniform float size; //# Tamaño | 10 | 400 | 1 | 90 | px
uniform float angle; //# Dirección | -180 | 180 | 1 | 0 | °
vec4 tx(vec2 p) {
  vec2 q = p / px / size, c = fract(q) - 0.5, at = (floor(q) + 0.5) * size * px; vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float e = clamp(dot(at - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5, 0.0, 1.0), t = clamp(progress * 2.0 - e, 0.0, 1.0);
  float r = shape < 0.5 ? length(c) / 0.7072 : shape < 1.5 ? abs(c.x) + abs(c.y) : max(abs(c.x), abs(c.y)) * 2.0; return t <= 0.0 ? getA(p) : wipe(p, r - t * 1.02, 1.5 / size);
}

//@ shapeFlow | Flujo de formas | Herramientas inteligentes | shape flow ola contorno | Un frente ondulado de formas conecta las dos imágenes.
uniform float waves; //# Ondas | 1 | 14 | 1 | 3
uniform float height; //# Amplitud | 0 | 0.45 | 0.005 | 0.12 | %
uniform float border; //# Banda de color | 0 | 0.3 | 0.005 | 0.055 | %
uniform vec3 tint; //# Color | #3FE0D0
uniform float side; //# Dirección | Derecha, Izquierda, Abajo, Arriba | 0
vec4 tx(vec2 p) {
  vec2 d = heading(side);
  float x = dot(p - 0.5, d) + 0.5, y = dot(p, vec2(-d.y,d.x));
  float a = (y * waves - progress) * 2.0 * PI;
  float front = x - mix(-border, 1.0 + border, progress) - height * hump(progress) * (sin(a) + 0.3*sin(2.0*a + progress*PI));
  float width = max(px.x, px.y) * 1.5;
  float line = clamp((border * 0.5 * hump(progress) - abs(front)) / width, 0.0, 1.0);
  return mix(wipe(p, front, width), vec4(tint,1.0), line);
}

//@ motionTween | Intercalación de movimiento | Herramientas inteligentes | motion tween posición escala giro | Interpola la posición, el giro y la escala entre las dos tomas.
uniform float travelX; //# Recorrido X | -1 | 1 | 0.01 | 0.25 | %
uniform float travelY; //# Recorrido Y | -1 | 1 | 0.01 | 0 | %
uniform float angle; //# Giro | -180 | 180 | 1 | 15 | °
uniform float zoom; //# Ampliación | 1 | 4 | 0.01 | 1.35 | %
uniform float softness; //# Suavidad | 0 | 1 | 0.01 | 1 | %
vec4 tx(vec2 p) {
  float t = mix(progress, ease(progress), softness);
  vec2 delta = vec2(travelX, travelY);
  vec2 a = rot(rad(-angle*t)) * ((p - 0.5 - t*delta)/px) * px / pow(zoom, t) + 0.5;
  vec2 b = rot(rad(angle*(1.0-t))) * ((p - 0.5 + (1.0-t)*delta)/px) * px / pow(zoom, 1.0-t) + 0.5;
  return mix(getA(mirrored(a)), getB(mirrored(b)), smoothstep(0.15,0.85,t));
}

//@ cameraMove | Movimiento de cámara | Herramientas inteligentes | travelling acercar entrar zoom | La cámara avanza a través del primer clip y llega al segundo.
uniform float amount; //# Recorrido | 0 | 2 | 0.01 | 0.8 | %
uniform float mode; //# Movimiento | Acercar, Alejar, Derecha, Izquierda | 0
vec4 tx(vec2 p) {
  float t = ease(progress), speed = hump(progress) * 0.12 * amount, b = smoothstep(0.35, 0.65, progress); vec4 sum = vec4(0.0);
  for (int i = 0; i < 24; i++) { float u = t + speed * (float(i) / 23.0 - 0.5); vec2 a, c; if (mode < 1.5) { float z = (mode < 0.5 ? 1.0 : -1.0) * 1.4 * amount; a = (p - 0.5) * exp(-z * u) + 0.5; c = (p - 0.5) * exp(z * (1.0 - u)) + 0.5; } else { float s = mode < 2.5 ? amount : -amount; a = p + vec2(s * u, 0); c = p - vec2(s * (1.0 - u), 0); } sum += mix(getA(mirrored(a + 4.0)), getB(mirrored(c + 4.0)), b); }
  return sum / 24.0;
}

//@ lightSweep | Barrido de luz | Luces y desenfoques | brillo cruzar destello | Una banda de luz cruza el encuadre y deja el nuevo clip.
uniform vec3 tint; //# Color | #FFE2B0
uniform float angle; //# Ángulo | -180 | 180 | 1 | 25 | °
uniform float width; //# Ancho | 0.02 | 1 | 0.005 | 0.3 | %
vec4 tx(vec2 p) { vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float e = dot(p - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5 - mix(-width, 1.0 + width, progress), a = abs(e) / width; return light(wipe(p, e, width * 0.5), tint * 1.5 * max(0.0, 1.0 - a) * max(0.0, 1.0 - a)); }

//@ lensBlur | Desenfoque de lente | Luces y desenfoques | bokeh foco cámara | La cámara pierde el foco y lo recupera en el otro clip.
uniform float radius; //# Radio | 0 | 200 | 1 | 70 | px
vec4 tx(vec2 p) {
  float r = radius * hump(progress), b = smoothstep(0.4, 0.6, progress), total = 0.0; vec4 sum = vec4(0.0);
  for (int i = 0; i < 120; i++) { float a = float(i) * 2.39996323; vec4 c = both(p + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 120.0) * r * px, b); float w = 1.0 + 10.0 * pow(luma(c.rgb), 5.0); sum += c * w; total += w; }
  return sum / total;
}

//@ zoomBlurCut | Desenfoque de zoom | Luces y desenfoques | acercar velocidad | Un acercamiento veloz con estela.
uniform float amount; //# Cantidad | 0 | 2 | 0.01 | 0.8 | %
vec4 tx(vec2 p) {
  float k = hump(progress) * amount, b = smoothstep(0.35, 0.65, progress), j = hash(p / px) - 0.5; vec2 q = (p - 0.5) / (1.0 + k * 0.6) + 0.5; vec4 sum = vec4(0.0);
  for (int i = 0; i < 48; i++) sum += both(mix(q, vec2(0.5), 0.5 * k * (float(i) + 0.5 + j) / 48.0), b);
  return sum / 48.0;
}

//@ directionalCut | Desenfoque direccional | Luces y desenfoques | movimiento barrido | Los clips se cruzan con un desenfoque en una dirección.
uniform float angle; //# Dirección | -180 | 180 | 1 | 0 | °
uniform float amount; //# Longitud | 0 | 1000 | 1 | 400 | px
vec4 tx(vec2 p) { vec2 d = vec2(cos(rad(angle)), sin(rad(angle))) * amount * hump(progress) * px; float b = ease(progress), j = hash(p / px) - 0.5; vec4 sum = vec4(0.0); for (int i = 0; i < 48; i++) sum += both(mirrored(p + d * ((float(i) + 0.5 + j) / 48.0 - 0.5) + 2.0), b); return sum / 48.0; }

//@ radialCut | Desenfoque radial | Luces y desenfoques | giro rotación spin | La imagen gira como una rueda mientras cambia el clip.
uniform float amount; //# Giro | 0 | 360 | 1 | 90 | °
vec4 tx(vec2 p) { float k = rad(amount) * hump(progress), b = smoothstep(0.3, 0.7, progress), j = hash(p / px) - 0.5; vec4 sum = vec4(0.0); for (int i = 0; i < 48; i++) sum += both(mirrored(rot(k * ((float(i) + 0.5 + j) / 48.0 - 0.5)) * ((p - 0.5) / px) * px + 2.5), b); return sum / 48.0; }

//@ glintCut | Destello | Luces y desenfoques | estrella brillo glint | Las luces del clip se encienden en estrella y abren paso al otro.
uniform float length_; //# Longitud de rayo | 10 | 600 | 1 | 220 | px
uniform vec3 tint; //# Color | #FFFFFF
vec4 tx(vec2 p) {
  float k = hump(progress), b = smoothstep(0.35, 0.65, progress); vec3 sum = vec3(0.0);
  for (int r = 0; r < 4; r++) { float a = float(r) * PI / 4.0 + PI / 8.0; vec2 d = vec2(cos(a), sin(a)) * length_ * k * px; for (int i = -10; i <= 10; i++) { float t = float(i) / 10.0; sum += max(both(p + d * t, b).rgb - 0.55, 0.0) * exp(-abs(t) * 3.0); } }
  return light(both(p, b), sum * tint * k * 0.25 + vec3(0.55 * pow(k, 6.0)) * tint);
}

//@ flash | Flash | Luces y desenfoques | cámara foto fogonazo | Un fogonazo de cámara tapa el corte.
uniform vec3 tint; //# Color | #FFFFFF
uniform float intensity; //# Intensidad | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) { float e = progress < 0.35 ? progress / 0.35 : 1.0 - (progress - 0.35) / 0.65; return light(both(p, step(0.35, progress)), tint * intensity * e * e * 1.2 * (1.0 - 0.25 * length(wide(p)))); }

//@ chromaLeak | Fuga cromática | Luces y desenfoques | rgb separación colores | Los canales rojo, verde y azul se separan y vuelven a juntarse en el otro clip.
uniform float amount; //# Separación | 0 | 1 | 0.005 | 0.25 | %
uniform float angle; //# Dirección | -180 | 180 | 1 | 0 | °
vec4 tx(vec2 p) { vec2 d = vec2(cos(rad(angle)), sin(rad(angle))) * amount * hump(progress); float r = ease(clamp(progress * 1.5, 0.0, 1.0)), g = ease(clamp(progress * 1.5 - 0.25, 0.0, 1.0)), b = ease(clamp(progress * 1.5 - 0.5, 0.0, 1.0)); vec4 m = both(p, g); return vec4(both(mirrored(p + d + 2.0), r).r, m.g, both(mirrored(p - d + 2.0), b).b, m.a); }

//@ lightLeak | Fuga de luz | Luces y desenfoques | película leak naranja vintage | La luz se cuela como en una cámara vieja y cubre el cambio.
uniform vec3 first; //# Color 1 | #FF4A12
uniform vec3 last; //# Color 2 | #FFC45A
uniform float intensity; //# Intensidad | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) { float k = hump(progress), a = fbm(p * vec2(1.4, 0.8) + vec2(-progress * 2.0, progress)), b = fbm(p * vec2(0.9, 1.6) + vec2(progress * 1.5 + 7.0, 3.0)); return light(both(p, smoothstep(0.35, 0.65, progress)), (first * smoothstep(0.75 - 0.6 * k, 1.1 - 0.5 * k, a) + last * smoothstep(0.8 - 0.55 * k, 1.1 - 0.45 * k, b)) * 1.1 * k * intensity); }

//@ phosphor | Fósforo | Luces y desenfoques | estela brillo verde crt | El clip que sale deja una estela brillante como una pantalla de fósforo.
uniform vec3 tint; //# Color | #6CFF9A
uniform float glow; //# Brillo | 0 | 3 | 0.01 | 1 | %
vec4 tx(vec2 p) { vec4 a = getA(p), b = getB(p); float y = luma(a.rgb), rest = 1.0 - progress, k = hump(progress); vec4 c = mix(a, b, smoothstep(0.1, 0.5, progress)); return light(c, tint * pow(y, 1.5) * glow * k * pow(rest, 0.7) * 1.4); }

//@ chromaBurn | Quemar croma | Luces y desenfoques | saturar color sobreexponer | Los colores se saturan hasta quemarse y se enfrían en el otro clip.
uniform float amount; //# Cantidad | 0 | 3 | 0.01 | 1 | %
vec4 tx(vec2 p) { float k = hump(progress) * amount; vec4 c = both(p, smoothstep(0.35, 0.65, progress)); vec3 o = mix(vec3(luma(c.rgb)), c.rgb, 1.0 + 3.0 * k); return vec4(clamp(o * (1.0 + 1.6 * k) - 0.15 * k, 0.0, 1.0) * max(c.a, 0.0), c.a); }

//@ streak | Raya anamórfica | Luces y desenfoques | anamórfico línea horizontal | Las luces se alargan en rayas horizontales, como un objetivo anamórfico.
uniform vec3 tint; //# Color | #5AA9FF
uniform float length_; //# Longitud | 10 | 1500 | 1 | 700 | px
vec4 tx(vec2 p) { float k = hump(progress), b = smoothstep(0.35, 0.65, progress), total = 0.0; vec3 sum = vec3(0.0); for (int i = -32; i <= 32; i++) { float t = float(i) / 32.0, w = exp(-abs(t) * 3.0); sum += max(both(p + vec2(t * length_ * px.x, 0), b).rgb - 0.45, 0.0) * w; total += w; } return light(both(p, b), tint * luma(sum / total) * 5.0 * k); }

//@ rayCut | Rayo | Luces y desenfoques | ray luz radial | Proyecta haces de luz desde las altas luces durante el cambio.
uniform vec3 tint; //# Color | #FFDE9A
uniform float intensity; //# Intensidad | 0 | 6 | 0.01 | 2.5 | %
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
vec4 tx(vec2 p) {
  if (progress <= 0.0 || progress >= 1.0) return both(p,progress);
  float b = ease(progress), glow = 0.0;
  for (int i=0;i<36;i++) {
    float t = float(i)/36.0;
    glow += smoothstep(0.3,0.85,luma(both(mix(p,vec2(cx,cy),t*0.87), b).rgb))*(1.0-t);
  }
  return light(both(p,b), tint*glow*intensity*hump(progress)/18.0);
}

//@ stripeCut | Raya | Luces y desenfoques | stripe franjas bandas luz | Un conjunto de bandas luminosas atraviesa el plano.
uniform float count_; //# Franjas | 1 | 14 | 1 | 5
uniform float angle; //# Ángulo | -180 | 180 | 1 | 25 | °
uniform vec3 tint; //# Color | #FFCB85
vec4 tx(vec2 p) {
  if (progress <= 0.0 || progress >= 1.0) return both(p,progress);
  vec2 d = vec2(cos(rad(angle)),sin(rad(angle)));
  float s = dot(p-0.5,d)/(abs(d.x)+abs(d.y))+0.5;
  float f = s-mix(-0.4,1.4,ease(progress));
  float glow = exp(-f*f*40.0)*pow(0.5+0.5*cos(PI*5.0*f*count_),4.0);
  return light(wipe(p,f,0.22),tint*glow*hump(progress));
}

//@ quickWipe | Barrido rápido | Heredado | quick wipe | Un barrido acelerado con borde de velocidad.
uniform float axis; //# Dirección | Derecha, Izquierda, Abajo, Arriba | 0
vec4 tx(vec2 p) { return reveal(p,dot(p-0.5,heading(axis))+0.5,0.16); }

//@ matteScreen | Pantalla opaca | Heredado | opaque screen matte | Cubre el cuadro con un color y descubre la nueva toma.
uniform vec3 tint; //# Color | #182A46
vec4 tx(vec2 p) {
  if (progress <= 0.0 || progress >= 1.0) return both(p,progress);
  float a = progress*2.1-p.x;
  return mix(mix(getA(p),vec4(tint,1.0),smoothstep(0.0,0.02,a)),getB(p),smoothstep(1.08,1.10,a));
}

//@ lightningCut | Relámpago | Luces y desenfoques | rayo electricidad | Un relámpago cruza el encuadre y descubre el nuevo clip.
uniform vec3 tint; //# Color | #8FB8FF
vec4 tx(vec2 p) {
  float n = floor(progress * 14.0), k = hump(progress), x = 0.5 + (fbm(vec2(p.y * 3.0 + n * 7.0, n)) - 0.5) * 0.9 + (noise(vec2(p.y * 40.0, n)) - 0.5) * 0.03, d = abs(p.x - x), open = ease(clamp(progress * 1.5 - 0.35, 0.0, 1.0)) * 1.3, on = step(0.25, hash(vec2(n, 77)));
  return light(wipe(p, d - open + (progress <= 0.25 ? 1.0 : 0.0), 0.02), (tint * (0.012 / (d + 0.006) * 0.6) + exp(-d * 260.0)) * k * on + vec3(0.35 * k * on * hash(vec2(n, 5))));
}

//@ glowCut | Resplandor | Luces y desenfoques | brillo glow luz | El brillo del clip crece hasta cubrirlo y se apaga en el otro.
uniform float radius; //# Radio | 1 | 300 | 1 | 120 | px
uniform float intensity; //# Intensidad | 0 | 3 | 0.01 | 1 | %
vec4 tx(vec2 p) { float k = hump(progress), b = ease(progress); vec4 g = blurred(p, b, radius * k); return light(both(p, b), g.rgb * g.rgb * 2.2 * k * intensity); }

//@ solarizeCut | Solarizar | Luces y desenfoques | invertir negativo foto | Los tonos se invierten como una foto solarizada y vuelven en el otro clip.
vec4 tx(vec2 p) { vec4 c = both(p, ease(progress)), s = un(c); float k = hump(progress); vec3 o = mix(s.rgb, 1.0 - abs(1.0 - 2.0 * s.rgb), smoothstep(0.0, 0.5, k)); return vec4(clamp(o * (1.0 + 0.4 * k), 0.0, 1.0) * c.a, c.a); }

//@ crossZoom | Zoom en cruz | Luces y desenfoques | cross zoom acercar alejar | Acerca el primer clip, corta y se aleja del segundo.
uniform float amount; //# Aumento | 1 | 10 | 0.05 | 4 | x
vec4 tx(vec2 p) { float t = progress < 0.5 ? progress * 2.0 : 2.0 - progress * 2.0, z = mix(1.0, amount, t * t); vec2 q = (p - 0.5) / z + 0.5; vec4 sum = vec4(0.0); for (int i = 0; i < 24; i++) sum += both(mix(q, vec2(0.5), 0.35 * t * t * float(i) / 24.0), step(0.5, progress)); return sum / 24.0; }

//@ textAnimator | Animador de texto | Texto | título líneas subir | Sube por líneas con desenfoque. Pensada para títulos y textos sobre fondo transparente.
uniform float lines_; //# Líneas | 1 | 20 | 1 | 6
uniform float away; //# Distancia | 0 | 300 | 1 | 80 | px
vec4 tx(vec2 p) {
  float n = floor(p.y * lines_) / lines_, a = ease(clamp(progress * 2.0 - n * 0.6, 0.0, 1.0)), b = ease(clamp(progress * 2.0 - 0.4 - n * 0.6, 0.0, 1.0)), up = away * px.y; vec4 x = vec4(0.0), y = vec4(0.0);
  for (int i = 0; i < 12; i++) { float s = (float(i) / 11.0 - 0.5) * 0.5; x += cutA(p + vec2(0, up * a * (1.0 + s * a))); y += cutB(p - vec2(0, up * (1.0 - b) * (1.0 + s * (1.0 - b)))); } return over(y / 12.0 * b, x / 12.0 * (1.0 - a));
}

//@ typewriter | Escritura a máquina | Texto | escribir teclear letras | Descubre la imagen de izquierda a derecha y línea por línea, como si se escribiera.
uniform float lines_; //# Líneas | 1 | 12 | 1 | 3
uniform float chars; //# Letras por línea | 4 | 80 | 1 | 28
uniform float cursor; //# Mostrar cursor | toggle | 1
uniform vec3 tint; //# Color del cursor | #FFFFFF
vec4 tx(vec2 p) {
  float total = lines_ * chars, n = floor(progress * total + 0.0001), at = floor(p.y * lines_) * chars + floor(p.x * chars); vec4 c = at < n ? getB(p) : getA(p); vec2 f = vec2(fract(p.x * chars), fract(p.y * lines_));
  return cursor > 0.5 && progress > 0.0 && progress < 1.0 && at == n && f.x < 0.35 && f.y > 0.15 && f.y < 0.85 ? vec4(tint, 1.0) : c;
}

//@ pagePeel | Despegar página | Transformadores | hoja libro page turn | La esquina se despega y la hoja se va enrollando.
uniform float radius; //# Radio del rollo | 0.02 | 0.4 | 0.005 | 0.12 | %
uniform float angle; //# Ángulo | -180 | 180 | 1 | -150 | °
vec4 tx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))), q = wide(p); float reach = (abs(d.x) * aspect() + abs(d.y)) * 0.5, line = mix(-reach - PI * radius - 0.01, reach, 1.0 - progress), s = -dot(q, d), e = s + line * 1.0;
  e = -(dot(q, -d)) ; float fold = mix(reach + radius * 0.02, -reach - radius * PI, progress), x = dot(q, -d) - fold;
  vec4 under = getB(p); if (x <= 0.0) { float h = radius; vec2 b = q - (-d) * 0.0; float l = PI * h - x; vec2 at = (q + (-d) * (l - x)) * px.y; vec2 uvb = at / px.y * px.y; vec2 r = (q + (-d) * (PI * h - 2.0 * x)) / px.y * px + 0.5; vec4 a = getA(p); return inside(r) && x > -2.0 * reach ? over(vec4(mix(vec3(0.92), cutA(r).rgb, 0.18), 1.0) * step(0.5, cutA(r).a), a) : a; }
  if (x < radius) { float t = asin(clamp(x / radius, 0.0, 1.0)); vec2 top = (q + (-d) * ((PI - t) * radius - x)) / px.y * px + 0.5, low = (q + (-d) * (t * radius - x)) / px.y * px + 0.5; float shade = 0.55 + 0.45 * cos(t); if (inside(top)) return vec4(mix(vec3(0.92), cutA(top).rgb, 0.18) * shade, 1.0) * cutA(top).a + under * (1.0 - cutA(top).a); if (inside(low)) return vec4(cutA(low).rgb * shade, cutA(low).a); }
  return vec4(under.rgb * (1.0 - 0.45 * exp(-max(x - radius, 0.0) / (radius * 0.6)) * (progress < 1.0 ? 1.0 : 0.0)), under.a);
}

//@ mirrorCut | Espejo | Transformadores | reflejo simetría | Las mitades se reflejan y se cruzan hacia el otro clip.
uniform float axis; //# Eje | Vertical, Horizontal | 0
vec4 tx(vec2 p) { float t = ease(progress), m = hump(progress); vec2 q = p; float u = axis < 0.5 ? p.x : p.y, r = u < 0.5 ? u : 1.0 - u; u = mix(u, r + 0.5 * t * 0.0, smoothstep(0.0, 0.35, m)); u = mirrored(vec2(u + t * 2.0)).x; if (axis < 0.5) q.x = u; else q.y = u; return both(q, smoothstep(0.35, 0.65, progress)); }

//@ spin3d | Giro 3D | Transformadores | girar cubo 3d | Los dos clips son las caras de un cubo que gira.
uniform float side; //# Dirección | Izquierda, Derecha | 0
vec4 tx(vec2 p) {
  float s = side < 0.5 ? 1.0 : -1.0, a = ease(progress) * PI / 2.0, k = hump(progress); vec2 size = 1.0 / px; float far = size.x * 1.4, h = size.x * 0.5; vec3 ray = vec3((p - 0.5) * size, far), mid = vec3(0, 0, far + h + 0.45 * size.x * k); vec4 best = vec4(0.0); float near = 1e9;
  for (int i = 0; i < 2; i++) { float b = s * (float(i) * PI / 2.0 - a); vec3 n = vec3(sin(b), 0, -cos(b)), u = vec3(cos(b), 0, sin(b)), c = mid + n * h; float dn = dot(ray, n); if (dn > -1e-3) continue; float t = dot(c, n) / dn; vec3 hit = ray * t - c; vec2 q = vec2(dot(hit, u), hit.y) / size + 0.5; if (t > 0.0 && t < near && inside(q)) { near = t; vec4 o = i == 0 ? getA(q) : getB(q); best = vec4(o.rgb * mix(1.0, abs(n.z), 0.7), o.a); } }
  return best;
}

//@ spinBack3d | Giro hacia atrás 3D | Transformadores | caer alejar 3d | El clip cae girando hacia atrás y detrás está el otro.
vec4 tx(vec2 p) { float t = progress * progress; vec4 a = plane(false, p, vec3(-1.45 * t, 0.5 * t, 0.35 * t), 2.5 * t); float b = mix(0.35, 1.0, ease(progress)); vec4 back = getB(p); return over(a * (1.0 - smoothstep(0.8, 1.0, progress)), vec4(back.rgb * b, back.a)); }

//@ frameCut | Marco | Transformadores | cuadro foto alejar | El clip se encoge dentro de un marco, pasa el otro y vuelve a llenar el encuadre.
uniform float size; //# Tamaño reducido | 0.2 | 0.95 | 0.005 | 0.7 | %
uniform vec3 tint; //# Color del fondo | #120C10
uniform float radius; //# Radio de esquina | 0 | 200 | 1 | 24 | px
vec4 tx(vec2 p) {
  float k = smoothstep(0.0, 0.3, progress) * smoothstep(1.0, 0.7, progress), z = mix(1.0, size, k), t = ease(clamp(progress * 2.5 - 0.75, 0.0, 1.0)) * 1.15; vec4 c = vec4(tint, 1.0) * k;
  for (int i = 0; i < 2; i++) { vec2 q = (p - 0.5) / z + 0.5; q.x += i == 0 ? t : t - 1.15; if (i == 1 && progress < 0.3) continue; if (i == 0 && progress > 0.7) continue; float d = box((q - 0.5) / px, 0.5 / px, max(radius * k, 0.01)); c = over((i == 0 ? getA(q) : getB(q)) * clamp(0.5 - d, 0.0, 1.0), c); }
  return progress <= 0.0 ? getA(p) : progress >= 1.0 ? getB(p) : c;
}

//@ waveCut | Onda | Transformadores | agua ondular | Una onda recorre la imagen y la cambia a su paso.
uniform float height; //# Altura | 0 | 200 | 1 | 50 | px
uniform float waves; //# Ondas | 1 | 20 | 0.5 | 5
vec4 tx(vec2 p) { float k = hump(progress); vec2 d = vec2(sin(p.y * waves * 2.0 * PI + progress * 12.0) * px.x, cos(p.x * waves * 2.0 * PI + progress * 12.0) * px.y) * height * k; return both(mirrored(p + d + 2.0), smoothstep(0.0, 1.0, clamp(progress * 1.6 - 0.3 + 0.3 * k * sin(p.y * waves * 2.0 * PI + progress * 12.0), 0.0, 1.0))); }

//@ blinds | Persiana | Transformadores | venetian tiras láminas | El nuevo clip aparece entre las láminas de una persiana.
uniform float count_; //# Láminas | 2 | 40 | 1 | 10
uniform float axis; //# Orientación | Horizontal, Vertical | 0
vec4 tx(vec2 p) { float u = axis < 0.5 ? p.y : p.x, w = axis < 0.5 ? px.y : px.x; return progress <= 0.0 ? getA(p) : progress >= 1.0 ? getB(p) : wipe(p, fract(u * count_) - ease(progress), w * count_ * 1.5); }

//@ sliceCut | Seccionar | Transformadores | tiras cortar rebanadas | El encuadre se corta en tiras que salen en sentidos opuestos.
uniform float count_; //# Secciones | 2 | 30 | 1 | 8
uniform float axis; //# Orientación | Horizontal, Vertical | 0
vec4 tx(vec2 p) { float n = floor((axis < 0.5 ? p.y : p.x) * count_), s = mod(n, 2.0) < 0.5 ? 1.0 : -1.0, t = ease(clamp(progress * 1.4 - 0.4 * hash(vec2(n, 2)), 0.0, 1.0)); vec2 d = axis < 0.5 ? vec2(s, 0) : vec2(0, s), q = p + d * t; return inside(q) ? getA(q) : getB(p); }

//@ vrGradientWipe | Barrido de degradado (VR) | Vídeo inmersivo | 360 esfera suave | Un degradado recorre la esfera y descubre el nuevo clip.
uniform float softness; //# Suavidad | 0.02 | 2 | 0.01 | 0.5 | %
uniform float pan; //# Dirección | -180 | 180 | 1 | 0 | °
uniform float tilt_; //# Inclinación | -90 | 90 | 1 | 0 | °
vec4 tx(vec2 p) { float e = acos(clamp(turn(rad(-pan), rad(-tilt_), 0.0, sphere(p)).z, -1.0, 1.0)) / PI; return mix(getA(p), getB(p), clamp((progress * (1.0 + softness) - e) / softness, 0.0, 1.0)); }

//@ vrIris | Barrido de iris (VR) | Vídeo inmersivo | 360 esfera círculo | Un círculo crece sobre la esfera desde el punto elegido.
uniform float pan; //# Centro X | -180 | 180 | 1 | 0 | °
uniform float tilt_; //# Centro Y | -90 | 90 | 1 | 0 | °
uniform float feather; //# Desvanecido | 0 | 0.5 | 0.005 | 0.02 | %
vec4 tx(vec2 p) { float e = acos(clamp(turn(rad(-pan), rad(-tilt_), 0.0, sphere(p)).z, -1.0, 1.0)) / PI, w = max(feather, 0.003); return wipe(p, e - mix(-w, 1.0 + w, progress), w); }

//@ vrBlocks | Bloques aleatorios (VR) | Vídeo inmersivo | 360 esfera cuadros azar | Bloques al azar sobre la esfera cambian uno por uno.
uniform float size; //# Tamaño de bloque | 2 | 60 | 0.5 | 15 | °
vec4 tx(vec2 p) { float row = floor(p.y * 180.0 / size), lat = ((row + 0.5) * size / 180.0 - 0.5) * PI, n = max(1.0, floor(360.0 * max(0.05, cos(lat)) / size)); return hash(vec2(floor(p.x * n), row)) < progress * 1.0001 ? getB(p) : getA(p); }

//@ vrSphereBlur | Desenfoque esférico (VR) | Vídeo inmersivo | 360 esfera girar | La esfera gira y se desenfoca mientras cambia el clip.
uniform float amount; //# Giro | 0 | 180 | 1 | 40 | °
vec4 tx(vec2 p) { float k = rad(amount) * hump(progress), b = smoothstep(0.3, 0.7, progress); vec3 d = sphere(p); vec4 sum = vec4(0.0); for (int i = 0; i < 40; i++) { float a = k * ((float(i) + 0.5) / 40.0 - 0.5); sum += both(unsphere(unturn(a, a * 0.3, 0.0, d)), b); } return sum / 40.0; }

//@ vrChromaLoss | Pérdidas de croma (VR) | Vídeo inmersivo | 360 esfera rgb fuga | Los colores se corren alrededor de la esfera.
uniform float amount; //# Separación | 0 | 90 | 0.5 | 25 | °
vec4 tx(vec2 p) { float s = amount / 360.0 * hump(progress), r = ease(clamp(progress * 1.5, 0.0, 1.0)), g = ease(clamp(progress * 1.5 - 0.25, 0.0, 1.0)), b = ease(clamp(progress * 1.5 - 0.5, 0.0, 1.0)); vec4 m = both(p, g); return vec4(both(vec2(fract(p.x + s), p.y), r).r, m.g, both(vec2(fract(p.x - s), p.y), b).b, m.a); }

//@ vrLightLoss | Pérdidas de luz (VR) | Vídeo inmersivo | 360 esfera fuga leak | Manchas de luz recorren la esfera y cubren el cambio.
uniform vec3 first; //# Color 1 | #FF4A12
uniform vec3 last; //# Color 2 | #FFC45A
uniform float intensity; //# Intensidad | 0 | 2 | 0.01 | 1 | %
vec4 tx(vec2 p) { float k = hump(progress); vec3 d = sphere(p) * 1.3 + progress; float a = (fbm(d.xy + 4.0) + fbm(d.yz + 9.0)) * 0.5, b = (fbm(d.zx + 21.0) + fbm(d.xy + 33.0)) * 0.5; return light(both(p, smoothstep(0.35, 0.65, progress)), (first * smoothstep(0.7 - 0.5 * k, 1.0 - 0.4 * k, a) + last * smoothstep(0.75 - 0.5 * k, 1.0 - 0.4 * k, b)) * 1.1 * k * intensity); }

//@ vrLightRays | Rayos de luz (VR) | Vídeo inmersivo | 360 esfera haces sol | Haces de luz salen de un punto de la esfera.
uniform vec3 tint; //# Color | #FFF0C8
uniform float pan; //# Origen X | -180 | 180 | 1 | 0 | °
uniform float tilt_; //# Origen Y | -90 | 90 | 1 | -20 | °
uniform float length_; //# Longitud | 0 | 1 | 0.005 | 0.5 | %
vec4 tx(vec2 p) { float k = hump(progress), b = smoothstep(0.35, 0.65, progress); vec3 d = sphere(p), o = unturn(rad(pan), rad(tilt_), 0.0, vec3(0, 0, 1)), sum = vec3(0.0); for (int i = 0; i < 40; i++) { float t = float(i) / 40.0; sum += max(both(unsphere(normalize(mix(d, o, t * length_) + 1e-4)), b).rgb - 0.45, 0.0) * (1.0 - t); } return light(both(p, b), sum * tint * k * 0.2); }

//@ vrMobius | Zoom Mobius (VR) | Vídeo inmersivo | 360 esfera acercar | La esfera se acerca por un punto y se aleja en el otro clip.
uniform float amount; //# Aumento | 1 | 20 | 0.1 | 6 | x
uniform float pan; //# Punto X | -180 | 180 | 1 | 0 | °
uniform float tilt_; //# Punto Y | -90 | 90 | 1 | 0 | °
vec4 tx(vec2 p) { float t = ease(progress), z = progress < 0.5 ? mix(1.0, amount, t * 2.0) : 1.0 / mix(1.0, amount, 2.0 - t * 2.0); vec3 d = turn(rad(-pan), rad(-tilt_), 0.0, sphere(p)); float a = acos(clamp(d.z, -1.0, 1.0)), b = 2.0 * atan(tan(a * 0.5) / z); vec2 u = length(d.xy) > 1e-5 ? normalize(d.xy) : vec2(0.0); return both(unsphere(unturn(rad(pan), rad(tilt_), 0.0, vec3(u * sin(b), cos(b)))), smoothstep(0.42, 0.58, progress)); }

//@ irisBox | Iris rectangular | Iris | iris box apertura | Descubre la segunda toma desde el centro con un iris rectangular.
uniform float softness; //# Suavidad | 0 | 0.5 | 0.01 | 0.02 | %
vec4 tx(vec2 p) {
  vec2 q = abs(2.0 * p - 1.0);
  return reveal(p, max(q.x, q.y), softness);
}

//@ irisRound | Iris circular | Iris | iris round apertura | Descubre la segunda toma desde el centro con un iris circular.
uniform float softness; //# Suavidad | 0 | 0.5 | 0.01 | 0.02 | %
vec4 tx(vec2 p) {
  vec2 q = abs(2.0 * p - 1.0);
  return reveal(p, length(q / px) / length(1.0 / px), softness);
}

//@ irisDiamond | Iris de diamante | Iris | iris diamond apertura | Descubre la segunda toma desde el centro con un iris de diamante.
uniform float softness; //# Suavidad | 0 | 0.5 | 0.01 | 0.02 | %
vec4 tx(vec2 p) {
  vec2 q = abs(2.0 * p - 1.0);
  return reveal(p, (q.x + q.y) * 0.5, softness);
}

//@ irisCross | Iris en cruz | Iris | iris cross apertura | Descubre la segunda toma desde el centro con un iris en cruz.
uniform float softness; //# Suavidad | 0 | 0.5 | 0.01 | 0.02 | %
vec4 tx(vec2 p) {
  vec2 q = abs(2.0 * p - 1.0);
  return reveal(p, min(q.x, q.y), softness);
}

//@ nonAdditive | Disolución no aditiva | Disolver | non additive dissolve | Mantiene la contribución más luminosa de los dos clips en el cruce.
vec4 tx(vec2 p) {
  vec4 a = getA(p), b = getB(p);
  return max(a * min(1.0, 2.0 - progress * 2.0), b * min(1.0, progress * 2.0));
}

//@ motionBlend | Corte por interpolación | Disolver | morph cut corte de transformación flujo óptico | Estima el movimiento local entre tomas similares. Para desplazamientos pequeños, sin detección de rostros.
uniform float reach; //# Alcance | 0 | 24 | 1 | 8 | px
vec4 tx(vec2 p) {
  // Flujo local regularizado a dos escalas. Acumula las derivadas sobre una ventana de 3x3.
  float t = ease(progress);
  if (t <= 0.0 || t >= 1.0) return both(p, t);
  vec2 flow = vec2(0.0);
  for (int level = 0; level < 2; level++) {
    float scale = level == 0 ? max(1.0, reach * 0.5) : max(1.0, reach * 0.125);
    vec2 stepPx = scale * px;
    float xx = 0.012, xy = 0.0, yy = 0.012;
    vec2 rhs = vec2(0.0);
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 q = p + vec2(i,j) * stepPx * 2.0;
      vec2 a = q - flow * px * t, b = q + flow * px * (1.0 - t);
      vec2 g = 0.5 * vec2(luma(getA(a + vec2(stepPx.x,0.0)).rgb - getA(a - vec2(stepPx.x,0.0)).rgb),
                           luma(getA(a + vec2(0.0,stepPx.y)).rgb - getA(a - vec2(0.0,stepPx.y)).rgb));
      xx += g.x * g.x; xy += g.x * g.y; yy += g.y * g.y;
      rhs += g * luma(getA(a).rgb - getB(b).rgb);
    }
    flow += scale * (mat2(yy,-xy,-xy,xx) * rhs) / (xx * yy - xy * xy);
    flow = clamp(flow, vec2(-reach), vec2(reach));
  }
  return mix(getA(p - t * flow * px), getB(p + (1.0 - t) * flow * px), t);
}

//@ pageTurn | Pasar página | Pasar página | page turn libro | Gira la hoja alrededor del lomo con perspectiva y sombra.
uniform float reverseSide; //# Desde la izquierda | toggle | 0
vec4 tx(vec2 p) {
  float x = reverseSide > 0.5 ? 1.0 - p.x : p.x;
  float a = progress * PI * 0.5;
  float u = x / max(1e-5, cos(a) - 0.35 * x * sin(a));
  vec4 b = getB(p);
  float edge = cos(a) / (1.0 + 0.35 * sin(a));
  b.rgb *= 1.0 - 0.4 * hump(progress) * exp(-max(0.0,x-edge)*12.0);
  if (u > 1.0) return b;
  vec4 leaf = cutA(vec2(reverseSide > 0.5 ? 1.0 - u : u, (p.y - 0.5) * (1.0 + 0.35 * u * sin(a)) + 0.5));
  leaf.rgb *= 1.0 - 0.35 * sin(a);
  return over(leaf, b);
}

//@ bandSlide | Deslizamiento por bandas | Deslizar | band slide franjas | Las franjas pares e impares entran desde lados opuestos.
uniform float bands; //# Bandas | 2 | 64 | 1 | 8
vec4 tx(vec2 p) {
  float side = mod(floor(p.y * bands), 2.0) * 2.0 - 1.0;
  vec2 q = p - vec2(side * ease(progress), 0.0);
  return inside(q) ? getA(q) : getB(q + vec2(side, 0.0));
}

//@ centerSplit | División central | Deslizar | center split cortina | Las dos mitades de la toma entrante se deslizan desde el centro.
uniform float vertical; //# Vertical | toggle | 0
vec4 tx(vec2 p) {
  vec2 axis = vertical > 0.5 ? vec2(0,1) : vec2(1,0);
  float d = dot(p - 0.5, axis), t = ease(progress);
  return abs(d) * 2.0 < t ? getB(p + axis * sign(d) * 0.5 * (1.0 - t)) : getA(p);
}

//@ bandWipe | Barrido de bandas | Barrido | band wipe franjas | Cada banda descubre una parte de la toma desde lados alternos.
uniform float bands; //# Bandas | 2 | 64 | 1 | 8
vec4 tx(vec2 p) { return reveal(p, mod(floor(p.y * bands), 2.0) > 0.5 ? p.x : 1.0 - p.x, 0.002); }

//@ barnDoors | Puertas de granero | Barrido | barn doors apertura | Abre dos puertas desde el centro sin desplazar las tomas.
uniform float vertical; //# Vertical | toggle | 0
vec4 tx(vec2 p) { return reveal(p, abs((vertical > 0.5 ? p.y : p.x) * 2.0 - 1.0), 0.002); }

//@ checkerWipe | Barrido de damero | Barrido | checker wipe ajedrez | Los cuadros alternos se abren en direcciones opuestas.
uniform float rows; //# Filas | 2 | 32 | 1 | 6
vec4 tx(vec2 p) {
  vec2 q = p * vec2(max(1.0,round(rows * aspect())), rows);
  return reveal(p, mod(floor(q.x)+floor(q.y),2.0) > 0.5 ? fract(q.x) : 1.0 - fract(q.x), 0.01);
}

//@ checkerBoard | Tablero de ajedrez | Barrido | checkerboard checker board damero | Abre primero un color del tablero y después el otro.
uniform float rows; //# Filas | 2 | 32 | 1 | 6
vec4 tx(vec2 p) {
  vec2 q = p * vec2(max(1.0,round(rows * aspect())), rows), d = abs(fract(q)-0.5);
  return reveal(p, mod(floor(q.x)+floor(q.y),2.0)*0.5 + max(d.x,d.y), 0.01);
}

//@ inset | Inserción | Barrido | inset recuadro esquina | Expande un recuadro desde una esquina.
uniform float origin; //# Esquina | Superior izquierda,Superior derecha,Inferior izquierda,Inferior derecha | 0
vec4 tx(vec2 p) {
  vec2 q = abs(p - vec2(mod(origin,2.0), floor(origin/2.0)));
  return reveal(p, max(q.x,q.y), 0.002);
}

//@ splatter | Salpicaduras de pintura | Barrido | paint splatter manchas tinta | Manchas de pintura se funden hasta cubrir la imagen.
uniform float scale; //# Densidad | 2 | 50 | 1 | 12
vec4 tx(vec2 p) { return reveal(p, fbm(wide(p)*scale), 0.025); }

//@ pinwheel | Molinillo | Barrido | pinwheel aspas | Varias aspas giran alrededor del centro.
uniform float blades; //# Aspas | 2 | 16 | 1 | 4
vec4 tx(vec2 p) {
  vec2 q = wide(p);
  return reveal(p, fract(atan(q.x, -q.y + 1e-7) * blades / (2.0 * PI)), 0.004);
}

//@ randomBlocks | Bloques aleatorios | Barrido | random blocks cuadros | Cambia los bloques en orden aleatorio.
uniform float rows; //# Filas | 2 | 80 | 1 | 16
vec4 tx(vec2 p) { return reveal(p, hash(p * vec2(max(1.0,round(rows * aspect())), rows)), 0.01); }

//@ randomWipe | Barrido aleatorio | Barrido | random wipe líneas | Las líneas avanzan a velocidades distintas.
uniform float lines; //# Líneas | 4 | 400 | 1 | 80
vec4 tx(vec2 p) { return reveal(p, (p.x + hash(vec2(p.y * lines, 0.0))) * 0.5, 0.002); }

//@ spiralBoxes | Cuadros en espiral | Barrido | spiral boxes bloques | Recorre los cuadros en espiral desde el borde.
uniform float grid; //# Cuadros por lado | 3 | 40 | 1 | 10
vec4 tx(vec2 p) {
  vec2 q = floor(p * grid);
  float ring = min(min(q.x,q.y), grid - 1.0 - max(q.x,q.y));
  q -= ring;
  float n = grid - 2.0 * ring, m = n - 1.0;
  float offset = q.y < 0.5 ? q.x : q.x == m ? m+q.y : q.y == m ? 3.0*m-q.x : 4.0*m-q.y;
  return reveal(p, 1.0 - (n*n - offset - 0.5)/(grid*grid), 0.5/(grid*grid));
}

//@ wedgeWipe | Barrido de cuña | Barrido | wedge wipe abanico | Dos radios abren un abanico desde la parte superior.
vec4 tx(vec2 p) {
  vec2 q = wide(p);
  return reveal(p, abs(atan(q.x, -q.y + 1e-7))/PI, 0.002);
}

//@ zigZag | Bloques en zigzag | Barrido | zig zag blocks | Descubre una fila de bloques tras otra cambiando de dirección.
uniform float rows; //# Filas | 2 | 32 | 1 | 8
vec4 tx(vec2 p) {
  float cols = max(1.0,round(rows*aspect())), y = floor(p.y * rows), x = floor(p.x * cols);
  if (mod(y,2.0) > 0.5) x = cols - 1.0 - x;
  return reveal(p, (y * cols + x + 0.5)/(rows*cols), 0.5/(rows*cols));
}

//@ trackMatte | Incrustación por pista mate | | | Uso interno del efecto: deja ver A según la transparencia o la luz de B. | hidden
#define TRACK_MATTE
uniform float luma_key; //# Luminancia | 0 | 1 | 1 | 0
uniform float flip_key; //# Invertir | toggle | 0
vec4 tx(vec2 p) {
  vec4 m = getB(p); float k = luma_key > 0.5 ? luma(m.rgb) : m.a;
  return getA(p) * (flip_key > 0.5 ? 1.0 - k : k);
}
