// Efectos de video. Un solo archivo los define para el monitor (WebGL) y la exportación (OpenGL).
// Encabezado:  //@ id | nombre | carpeta | palabras clave | descripción | opciones (time, pad, passes=N)
// Parámetro:   uniform float x; //# Etiqueta | mínimo | máximo | paso | valor | sufijo o % (se muestra por 100)
//              uniform vec3 x;  //# Etiqueta | #RRGGBB
//              uniform float x; //# Etiqueta | toggle | 0      o bien   //# Etiqueta | opción 0, opción 1 | 0
// Cada efecto escribe `vec4 fx(vec2 p)`, con color sin multiplicar. `src` lee la imagen; `soft`, transparente fuera de ella.

//@ emboss | Relieve | Estilizar | emboss grabado relieve de color | Modela el relieve con luz lateral, color y refracción ajustables.
uniform float angle; //# Ángulo | -180 | 180 | 1 | 135 | °
uniform float height_; //# Altura | 0 | 20 | 0.1 | 3 | px
uniform float amount; //# Intensidad | 0 | 5 | 0.01 | 1.6 | %
uniform float soften; //# Suavidad | 0 | 12 | 0.1 | 1 | px
uniform float refraction; //# Refracción | -50 | 50 | 0.1 | 0 | px
uniform vec3 tint; //# Material | #FFFFFF
uniform float mode; //# Mezcla | Relieve, Color, Superponer | 0
vec4 fx(vec2 p) {
  vec2 dir = vec2(cos(rad(angle)), sin(rad(angle)));
  vec2 offset_ = dir * height_ * px;
  vec3 slope = vec3(0.0);
  for (int i = -2; i <= 2; i++) {
    vec2 q = p + vec2(-dir.y, dir.x) * px * float(i) * soften;
    slope += (src(q + offset_).rgb - src(q - offset_).rgb) * 0.2;
  }
  vec4 base = src(p + refraction * px * dir * luma(slope));
  vec3 relief = tint * (0.5 + amount * (mode == 1.0 ? slope : vec3(luma(slope))));
  return vec4(mode > 1.5 ? base.rgb + relief - 0.5 : relief, base.a);
}

//@ gradientWipeFx | Barrido de degradado | Heredado | gradient wipe | Usa las luces o las sombras del clip para revelar la pista de abajo.
uniform float completion; //# Progreso | 0 | 1 | 0.005 | 0.5 | %
uniform float softness; //# Suavidad | 0 | 1 | 0.005 | 0.1 | %
uniform float invert_; //# Invertir | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); float y = luma(c.rgb), s = max(softness, 0.001);
  c.a *= smoothstep(0.0, s, (invert_ > 0.5 ? 1.0-y : y) + s - completion * (1.0 + s));
  return c;
}

//@ linearWipeFx | Barrido lineal | Heredado | linear wipe | Recorta progresivamente el clip en la dirección indicada.
uniform float completion; //# Progreso | 0 | 1 | 0.005 | 0.5 | %
uniform float angle; //# Ángulo | -180 | 180 | 1 | 0 | °
uniform float feather; //# Desvanecido | 0 | 1 | 0.005 | 0.02 | %
vec4 fx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)),sin(rad(angle)));
  float y = 0.5 + dot(p - 0.5,d) / (abs(d.x) + abs(d.y)), s = max(feather,0.001);
  vec4 c = src(p); c.a *= smoothstep(0.0,s,y+s-completion*(1.0+s)); return c;
}

//@ cameraBlur | Desenfoque de cámara | Heredado | camera blur apertura | Simula la apertura circular de una cámara.
uniform float radius; //# Radio | 0 | 60 | 0.1 | 9 | px
vec4 fx(vec2 p) {
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 80; i++) {
    float a = 2.399963 * float(i), r = radius * sqrt((float(i)+0.5)/80.0);
    sum += pre(src(p+px*r*vec2(cos(a),sin(a))));
  }
  return vec4(sum.rgb/max(sum.a,0.00001),sum.a/80.0);
}

//@ blockDissolveFx | Disolución de bloques | Heredado | block dissolve | Descubre al azar cuadrados de la pista inferior.
uniform float completion; //# Progreso | 0 | 1 | 0.005 | 0.5 | %
uniform float blockSize; //# Tamaño | 1 | 200 | 1 | 20 | px
uniform float seed; //# Semilla | 1 | 500 | 1 | 1
vec4 fx(vec2 p) { vec4 c = src(p); c.a *= step(completion,hash(floor(p/px/blockSize)+seed)); return c; }

//@ edgeFeather | Pluma de borde | Heredado | edge feather | Suaviza los cuatro bordes del clip hasta hacerlos transparentes.
uniform float width_; //# Anchura | 0 | 400 | 1 | 48 | px
vec4 fx(vec2 p) {
  vec2 dist = min(p,1.0-p)/px; vec4 c = src(p);
  c.a *= smoothstep(0.0,max(width_,0.001),min(dist.x,dist.y)); return c;
}

//@ replicate | Replicar | Heredado | replicate repetir | Forma una cuadrícula de copias completas.
uniform float count_; //# Copias por lado | 1 | 16 | 1 | 3
vec4 fx(vec2 p) { return src(fract(p*floor(count_+0.5))); }

//@ alphaGlow | Resplandor alfa | Heredado | alpha glow halo | Dibuja luz alrededor de la silueta transparente.
uniform vec3 tint; //# Tono | #FFBA66
uniform float radius; //# Radio | 1 | 100 | 1 | 24 | px
uniform float intensity; //# Intensidad | 0 | 6 | 0.01 | 2 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); float a = 0.0;
  for (int i=0;i<64;i++) {
    float angle = float(i)*2.399963;
    a += soft(p+px*vec2(cos(angle),sin(angle))*radius*sqrt(float(i)/64.0)).a;
  }
  float glow = min(1.0,a*intensity/64.0)*(1.0-c.a);
  return vec4((c.rgb*c.a+tint*glow)/max(c.a+glow,0.00001),c.a+glow);
}

//@ extract | Extraer | Clave de croma | umbral máscara blanco negro | Deja en blanco y negro un rango de tonos, para usarlo como máscara.
uniform float low; //# Entrada de negro | 0 | 1 | 0.005 | 0.25 | %
uniform float high; //# Entrada de blanco | 0 | 1 | 0.005 | 0.75 | %
uniform float softness; //# Suavizado | 0 | 1 | 0.005 | 0.2 | %
uniform float flip; //# Invertir | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); float y = luma(c.rgb), s = max(0.002, softness * 0.5);
  float v = smoothstep(low - s, low + s, y) * (1.0 - smoothstep(high - s, high + s, y));
  return vec4(vec3(flip > 0.5 ? 1.0 - v : v), c.a);
}

//@ colorKey | Incrustación por croma | Clave de croma | color key pantalla verde azul fondo transparente | Vuelve transparente un color y los parecidos, con ajuste del borde.
uniform vec3 key; //# Color clave | #00FF00
uniform float tolerance; //# Tolerancia de color | 0 | 1 | 0.005 | 0.25 | %
uniform float thin; //# Reducción de borde | -10 | 10 | 0.1 | 0 | px
uniform float feather; //# Desvanecido de borde | 0 | 30 | 0.1 | 1 | px
float keep(vec2 p) { return smoothstep(tolerance - 0.02, tolerance + 0.02, distance(src(p).rgb, key) / 1.732); }
vec4 fx(vec2 p) {
  vec4 c = src(p); float r = max(feather, abs(thin));
  if (r < 0.05) return vec4(c.rgb, c.a * keep(p));
  float sum = 0.0;
  for (int i = 0; i < 48; i++) { float a = float(i) * 2.39996323; sum += keep(p + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 48.0) * r * px); }
  float mid = 0.5 + 0.45 * thin / r, half_ = max(feather / r, 0.1) * 0.5, lo = max(0.0, mid - half_), hi = min(1.0, mid + half_);
  return vec4(c.rgb, c.a * clamp((sum / 48.0 - lo) / (hi - lo), 0.0, 1.0));
}

//@ logoKey | Recorte de logotipo | Clave de croma | logo fondo blanco negro quitar | Quita el fondo liso de un logotipo: toma el color de sus esquinas.
uniform float tolerance; //# Tolerancia | 0 | 1 | 0.005 | 0.12 | %
uniform float softness; //# Suavidad de borde | 0 | 1 | 0.005 | 0.1 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 m = px * 3.0;
  vec4 back = pre(src(m)) + pre(src(1.0 - m)) + pre(src(vec2(m.x, 1.0 - m.y))) + pre(src(vec2(1.0 - m.x, m.y)));
  vec3 key = back.a > 0.01 ? back.rgb / back.a : vec3(1.0);
  float a = smoothstep(tolerance, tolerance + max(0.004, softness), distance(c.rgb, key) / 1.732);
  return vec4(clamp((c.rgb - key * (1.0 - a)) / max(a, 0.05), 0.0, 1.0), c.a * a);
}

//@ ascCdl | ASC CDL | Corrección de color | pendiente desplazamiento potencia cdl slope offset power | Corrección estándar por canal: pendiente, desplazamiento, potencia y saturación.
uniform float slopeR; //# Pendiente roja | 0 | 4 | 0.01 | 1.1
uniform float slopeG; //# Pendiente verde | 0 | 4 | 0.01 | 1
uniform float slopeB; //# Pendiente azul | 0 | 4 | 0.01 | 0.95
uniform float offsetR; //# Desplazamiento rojo | -1 | 1 | 0.005 | 0
uniform float offsetG; //# Desplazamiento verde | -1 | 1 | 0.005 | 0
uniform float offsetB; //# Desplazamiento azul | -1 | 1 | 0.005 | 0
uniform float powerR; //# Potencia roja | 0.1 | 4 | 0.01 | 1
uniform float powerG; //# Potencia verde | 0.1 | 4 | 0.01 | 1
uniform float powerB; //# Potencia azul | 0.1 | 4 | 0.01 | 1
uniform float saturation; //# Saturación | 0 | 4 | 0.01 | 1
vec4 fx(vec2 p) {
  vec4 c = src(p);
  vec3 o = pow(clamp(c.rgb * vec3(slopeR, slopeG, slopeB) + vec3(offsetR, offsetG, offsetB), 0.0, 1.0), vec3(powerR, powerG, powerB));
  return vec4(mix(vec3(luma(o)), o, saturation), c.a);
}

//@ alphaAdjust | Ajuste Alfa | Corrección de color | opacidad transparencia alfa alpha | Cambia la opacidad, invierte la transparencia o la muestra en gris.
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.8 | %
uniform float ignore_; //# Ignorar alfa | toggle | 0
uniform float flip; //# Invertir alfa | toggle | 0
uniform float only; //# Solo máscara | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); float a = ignore_ > 0.5 ? 1.0 : c.a;
  if (flip > 0.5) a = 1.0 - a;
  return only > 0.5 ? vec4(vec3(a), opacity) : vec4(c.rgb, a * opacity);
}

//@ gammaCorrection | Corrección de gamma | Corrección de color | medios tonos aclarar | Aclara u oscurece los medios tonos sin mover el negro ni el blanco.
uniform float gamma; //# Gamma | 0.1 | 4 | 0.01 | 1.3
vec4 fx(vec2 p) { vec4 c = src(p); return vec4(pow(c.rgb, vec3(1.0 / gamma)), c.a); }

//@ colorFilter | Filtro de color | Corrección de color | filtro fotográfico cálido frío gelatina | Como poner un filtro de color delante del objetivo.
uniform vec3 tint; //# Color | #EC8A00
uniform float density; //# Densidad | 0 | 1 | 0.005 | 0.35 | %
uniform float keep; //# Conservar luminosidad | toggle | 1
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 o = mix(c.rgb, c.rgb * tint, density);
  if (keep > 0.5) o += luma(c.rgb) - luma(o);
  return vec4(o, c.a);
}

//@ videoLimiter | Limitador de vídeo | Corrección de color | broadcast legal señal rango | Mantiene la señal dentro de un máximo y comprime lo que se acerca a él.
uniform float top; //# Nivel máximo | 0.5 | 1 | 0.005 | 0.9 | %
uniform float bottom; //# Nivel mínimo | 0 | 0.5 | 0.005 | 0 | %
uniform float knee; //# Compresión antes del recorte | 0 | 0.3 | 0.005 | 0.1 | %
uniform float warn; //# Mostrar lo limitado | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); float k = max(0.001, knee), from = top - k;
  vec3 over_ = max(c.rgb - from, 0.0), o = mix(c.rgb, from + k * (1.0 - exp(-over_ / k)), step(from, c.rgb));
  o = max(o, bottom);
  if (warn > 0.5 && any(greaterThan(abs(o - c.rgb), vec3(0.004)))) o = vec3(1.0, 0.0, 1.0);
  return vec4(o, c.a);
}

//@ channelMixer | Mezclador de color | Corrección de color | canales mezclar channel mixer | Recompone cada canal con partes de los otros dos.
uniform float rr; //# Rojo desde rojo | -2 | 2 | 0.01 | 1 | %
uniform float rg; //# Rojo desde verde | -2 | 2 | 0.01 | 0.2 | %
uniform float rb; //# Rojo desde azul | -2 | 2 | 0.01 | -0.2 | %
uniform float gr; //# Verde desde rojo | -2 | 2 | 0.01 | 0 | %
uniform float gg; //# Verde desde verde | -2 | 2 | 0.01 | 1 | %
uniform float gb; //# Verde desde azul | -2 | 2 | 0.01 | 0 | %
uniform float br; //# Azul desde rojo | -2 | 2 | 0.01 | 0 | %
uniform float bg; //# Azul desde verde | -2 | 2 | 0.01 | 0 | %
uniform float bb; //# Azul desde azul | -2 | 2 | 0.01 | 1 | %
uniform float mono; //# Monocromo | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 r = vec3(rr, rg, rb), g = vec3(gr, gg, gb), b = vec3(br, bg, bb);
  return mono > 0.5 ? vec4(vec3(dot(c.rgb, r)), c.a) : vec4(dot(c.rgb, r), dot(c.rgb, g), dot(c.rgb, b), c.a);
}

//@ procAmp | ProcAmp | Corrección de color | brillo contraste matiz saturación | Los cuatro ajustes de un monitor: brillo, contraste, matiz y saturación, con pantalla dividida.
uniform float brightness; //# Brillo | -1 | 1 | 0.005 | 0.05 | %
uniform float contrast; //# Contraste | 0 | 2 | 0.005 | 1.1 | %
uniform float hue; //# Matiz | -180 | 180 | 0.5 | 0 | °
uniform float saturation; //# Saturación | 0 | 2 | 0.005 | 1.1 | %
uniform float split; //# Pantalla dividida | 0 | 1 | 0.005 | 0 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); if (p.x < split) return c;
  vec3 o = (c.rgb - 0.5) * contrast + 0.5 + brightness; float y = luma(o);
  vec2 k = rot(rad(hue)) * vec2((o.b - y) / 1.8556, (o.r - y) / 1.5748) * saturation;
  float r = y + 1.5748 * k.y, b = y + 1.8556 * k.x;
  return vec4(r, (y - 0.2126 * r - 0.0722 * b) / 0.7152, b, c.a);
}

//@ colorReplace | Reemplazo de color | Corrección de color | cambiar sustituir color | Cambia un color por otro y conserva sus luces y sombras.
uniform vec3 from; //# Color de destino | #D02020
uniform vec3 to; //# Reemplazar por | #2060D0
uniform float similarity; //# Similitud | 0 | 1 | 0.005 | 0.25 | %
uniform float solid; //# Colores sólidos | toggle | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 a = toHsv(c.rgb), k = toHsv(from), t = toHsv(to);
  float dh = abs(a.x - k.x); dh = min(dh, 1.0 - dh) * 2.0;
  float d = length(vec2(dh * min(1.0, a.y * 3.0) + max(0.0, k.y - a.y) * 0.5, (a.z - k.z) * 0.35));
  float m = 1.0 - smoothstep(similarity * 0.6, similarity + 0.001, d);
  vec3 o = solid > 0.5 ? to : hsv(vec3(t.x, clamp(a.y * t.y / max(k.y, 0.05), 0.0, 1.0), clamp(a.z * t.z / max(k.z, 0.05), 0.0, 1.0)));
  return vec4(mix(c.rgb, o, m), c.a);
}

//@ gradientTint | Tinte degradado | Corrección de color | degradado colorear duotono cielo | Tiñe la imagen con un degradado de dos colores.
uniform vec3 first; //# Color inicial | #FF7A18
uniform vec3 last; //# Color final | #3A1C71
uniform float angle; //# Ángulo | -180 | 180 | 0.5 | 90 | °
uniform float amount; //# Cantidad | 0 | 1 | 0.005 | 0.5 | %
uniform float mode; //# Mezcla | Color, Multiplicar, Trama, Superponer | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 d = vec2(cos(rad(angle)), sin(rad(angle)));
  vec3 g = mix(first, last, clamp(dot(p - 0.5, d) / (abs(d.x) + abs(d.y)) + 0.5, 0.0, 1.0));
  vec3 o = mode < 0.5 ? g + luma(c.rgb) - luma(g) : mode < 1.5 ? c.rgb * g : mode < 2.5 ? screen(c.rgb, g)
    : mix(2.0 * c.rgb * g, 1.0 - 2.0 * (1.0 - c.rgb) * (1.0 - g), step(0.5, c.rgb));
  return vec4(mix(c.rgb, clamp(o, 0.0, 1.0), amount), c.a);
}

//@ bokehBlur | Desenfoque bokeh | Desenfocar y enfocar | lente cámara desenfoque círculos | Desenfoca como un objetivo: las luces se abren en círculos u octágonos.
uniform float radius; //# Radio | 0 | 100 | 0.5 | 18 | px
uniform float gain; //# Brillo de las luces | 0 | 1 | 0.005 | 0.5 | %
uniform float blades; //# Forma del diafragma | Círculo, Pentágono, Hexágono, Octágono | 0
vec4 fx(vec2 p) {
  vec4 sum = vec4(0.0); float total = 0.0, n = blades < 0.5 ? 0.0 : blades < 1.5 ? 5.0 : blades < 2.5 ? 6.0 : 8.0;
  for (int i = 0; i < 120; i++) {
    float a = float(i) * 2.39996323, r = sqrt((float(i) + 0.5) / 120.0);
    if (n > 0.0) r *= cos(PI / n) / cos(mod(a, 2.0 * PI / n) - PI / n);
    vec4 c = pre(src(p + vec2(cos(a), sin(a)) * r * radius * px));
    float w = 1.0 + gain * 12.0 * pow(luma(c.rgb), 5.0);
    sum += c * w; total += w;
  }
  return un(sum / total);
}

//@ compoundBlur | Desenfoque compuesto | Desenfocar y enfocar | desenfoque por luz luminancia | Desenfoca más las zonas claras de la propia imagen, o las oscuras si se invierte.
uniform float radius; //# Desenfoque máximo | 0 | 100 | 0.5 | 20 | px
uniform float flip; //# Invertir desenfoque | toggle | 0
vec4 fx(vec2 p) {
  float y = 0.0;
  for (int i = 0; i < 12; i++) { float a = float(i) * 2.39996; y += luma(src(p + vec2(cos(a), sin(a)) * sqrt(float(i) / 12.0) * 6.0 * px).rgb) / 12.0; }
  float r = radius * (flip > 0.5 ? 1.0 - y : y); vec4 sum = vec4(0.0);
  for (int i = 0; i < 80; i++) { float a = float(i) * 2.39996323; sum += pre(src(p + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 80.0) * r * px)); }
  return un(sum / 80.0);
}

//@ zoomBlur | Desenfoque de zoom | Desenfocar y enfocar | velocidad acercamiento radial | Estira la imagen hacia afuera desde un punto.
uniform float amount; //# Cantidad | 0 | 1 | 0.005 | 0.2 | %
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec4 sum = vec4(0.0); float j = hash(p / px) - 0.5;
  for (int i = 0; i < 64; i++) sum += pre(src(mix(p, vec2(cx, cy), amount * (float(i) + 0.5 + j) / 64.0)));
  return un(sum / 64.0);
}

//@ channelBlur | Desenfoque del canal | Desenfocar y enfocar | rojo verde azul alfa canales | Desenfoca por separado rojo, verde, azul y transparencia. | passes=2
uniform float red; //# Rojo | 0 | 100 | 0.5 | 20 | px
uniform float green; //# Verde | 0 | 100 | 0.5 | 0 | px
uniform float blue; //# Azul | 0 | 100 | 0.5 | 0 | px
uniform float alpha; //# Alfa | 0 | 100 | 0.5 | 0 | px
vec4 fx(vec2 p) {
  vec4 s = max(vec4(red, green, blue, alpha), 0.01), sum = vec4(0.0), total = vec4(0.0); vec2 dir = stage < 0.5 ? vec2(1, 0) : vec2(0, 1);
  float reach = max(max(s.r, s.g), max(s.b, s.a)) * 2.5, k = max(1.0, reach / 40.0);
  for (float i = -reach; i <= reach; i += k) { vec4 w = exp(-i * i / (2.0 * s * s)); if (abs(i) < k * 0.5) w = vec4(1.0); sum += src(p + dir * i * px) * w; total += w; }
  return sum / total;
}

//@ directionalBlur | Desenfoque direccional | Desenfocar y enfocar | movimiento barrido motion | Simula movimiento en una dirección.
uniform float angle; //# Dirección | -180 | 180 | 0.5 | 0 | °
uniform float amount; //# Longitud de desenfoque | 0 | 200 | 0.5 | 40 | px
vec4 fx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))) * amount * px; vec4 sum = vec4(0.0); float j = hash(p / px) - 0.5;
  for (int i = 0; i < 64; i++) sum += pre(src(p + d * ((float(i) + 0.5 + j) / 64.0 - 0.5)));
  return un(sum / 64.0);
}

//@ focalBlur | Desenfoque focal | Desenfocar y enfocar | tilt shift miniatura profundidad | Deja nítida una franja o un círculo y desenfoca lo demás.
uniform float radius; //# Desenfoque | 0 | 100 | 0.5 | 20 | px
uniform float shape; //# Zona nítida | Franja, Círculo | 0
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
uniform float size; //# Tamaño | 0 | 1 | 0.005 | 0.25 | %
uniform float soft_; //# Transición | 0.01 | 1 | 0.005 | 0.3 | %
uniform float angle; //# Ángulo | -180 | 180 | 0.5 | 0 | °
vec4 fx(vec2 p) {
  vec2 d = (p - vec2(cx, cy)) / px * px.y; float away = shape < 0.5 ? abs((rot(-rad(angle)) * d).y) : length(d);
  float r = radius * smoothstep(size * 0.5, size * 0.5 + soft_, away); vec4 sum = vec4(0.0);
  for (int i = 0; i < 100; i++) { float a = float(i) * 2.39996323; sum += pre(src(p + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 100.0) * r * px)); }
  return un(sum / 100.0);
}

//@ radialBlur | Desenfoque radial | Desenfocar y enfocar | giro rotación spin | Gira la imagen alrededor de un punto como una rueda en movimiento.
uniform float amount; //# Cantidad de giro | 0 | 180 | 0.5 | 15 | °
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec2 d = (p - vec2(cx, cy)) / px; vec4 sum = vec4(0.0); float j = hash(p / px) - 0.5;
  for (int i = 0; i < 64; i++) sum += pre(src(vec2(cx, cy) + rot(rad(amount) * ((float(i) + 0.5 + j) / 64.0 - 0.5)) * d * px));
  return un(sum / 64.0);
}

//@ simpleSharpen | Enfocar | Desenfocar y enfocar | nitidez sharpen detalle | Realza el detalle fino.
uniform float amount; //# Cantidad de enfoque | 0 | 4 | 0.01 | 0.6 | %
vec4 fx(vec2 p) {
  vec4 c = src(p);
  vec3 n = src(p + vec2(px.x, 0)).rgb + src(p - vec2(px.x, 0)).rgb + src(p + vec2(0, px.y)).rgb + src(p - vec2(0, px.y)).rgb;
  return vec4(c.rgb + amount * (c.rgb - n * 0.25), c.a);
}

//@ antiFlicker | Reducir parpadeo entrelazado | Desenfocar y enfocar | entrelazado líneas vertical | Suaviza en vertical las líneas finas que parpadean en video entrelazado.
uniform float amount; //# Suavidad | 0 | 4 | 0.01 | 1 | px
vec4 fx(vec2 p) { vec2 d = vec2(0.0, px.y * amount); return un(pre(src(p)) * 0.5 + pre(src(p + d)) * 0.25 + pre(src(p - d)) * 0.25); }

//@ stabilize | Estabilizador de cámara | Distorsionar | estabilizador de deformación warp stabilizer vibración | Analiza el vídeo en Controles de efectos para compensar movimientos de posición y giro.
uniform float strength; //# Intensidad | 0 | 1 | 0.01 | 1 | %
uniform float margin; //# Ampliación | 1 | 1.5 | 0.005 | 1.08 | %
uniform float camX; //# Compensación X | -1 | 1 | 0.001 | 0 | %
uniform float camY; //# Compensación Y | -1 | 1 | 0.001 | 0 | %
uniform float camRoll; //# Compensación de giro | -180 | 180 | 0.01 | 0 | °
uniform float analyzed; //# Analizado | toggle | 0
vec4 fx(vec2 p) {
  if (analyzed < 0.5 || strength <= 0.0) return src(p);
  vec2 q = (p - 0.5) / mix(1.0, margin, strength) - strength * vec2(camX, camY);
  return src(mirrored(rot(-rad(camRoll * strength)) * (q / px) * px + 0.5));
}

//@ rollingShutter | Corrección de obturador rodante | Distorsionar | rolling shutter repair inclinación sesgo | Endereza manualmente líneas inclinadas por la lectura progresiva del sensor.
uniform float skew; //# Compensación | -0.5 | 0.5 | 0.001 | 0.04 | %
uniform float horizontal; //# Lectura horizontal | toggle | 0
uniform float zoom; //# Ajustar bordes | toggle | 1
vec4 fx(vec2 p) {
  vec2 q = p - 0.5;
  if (horizontal > 0.5) q.y += q.x * skew; else q.x += q.y * skew;
  return soft(0.5 + q / (zoom > 0.5 ? 1.0 + abs(skew) : 1.0));
}

//@ magnify | Aumentar | Distorsionar | lupa ampliar zoom parte | Amplía una parte de la imagen como una lupa.
uniform float zoom; //# Aumento | 1 | 10 | 0.01 | 2 | x
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
uniform float radius; //# Tamaño | 10 | 1000 | 1 | 200 | px
uniform float shape; //# Forma | Círculo, Cuadrado | 0
uniform float feather; //# Desvanecido | 0 | 200 | 0.5 | 4 | px
vec4 fx(vec2 p) {
  vec2 c = vec2(cx, cy), d = (p - c) / px; float away = shape < 0.5 ? length(d) : max(abs(d.x), abs(d.y));
  return un(mix(pre(src(p)), pre(src(c + (p - c) / zoom)), 1.0 - smoothstep(radius - feather - 1.0, radius, away)));
}

//@ waveWarp | Deformación con ondas | Distorsionar | ondas ola agua bandera | Ondula la imagen; las ondas avanzan con el tiempo. | time
uniform float height; //# Altura de onda | 0 | 200 | 0.5 | 20 | px
uniform float width; //# Anchura de onda | 4 | 1000 | 1 | 200 | px
uniform float angle; //# Dirección | -180 | 180 | 0.5 | 90 | °
uniform float speed; //# Velocidad de onda | -10 | 10 | 0.05 | 1 | Hz
uniform float shape; //# Tipo de onda | Seno, Cuadrada, Triángulo, Sierra | 0
vec4 fx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))); float t = dot(p / px, vec2(-d.y, d.x)) / width - time * speed, f = fract(t);
  float w = shape < 0.5 ? sin(t * 2.0 * PI) : shape < 1.5 ? (f < 0.5 ? 1.0 : -1.0) : shape < 2.5 ? 1.0 - 4.0 * abs(f - 0.5) : 2.0 * f - 1.0;
  return soft(p + d * w * height * px);
}

//@ turbulentDisplace | Desplazamiento turbulento | Distorsionar | humo calor fuego líquido | Deforma la imagen con ruido que se mueve, como calor o agua. | time
uniform float amount; //# Cantidad | 0 | 300 | 0.5 | 40 | px
uniform float size; //# Tamaño | 5 | 600 | 1 | 120 | px
uniform float speed; //# Evolución por segundo | 0 | 5 | 0.01 | 0.5
uniform float pin; //# Fijar bordes | toggle | 1
vec4 fx(vec2 p) {
  vec2 q = p / px / size, t = vec2(time * speed, -time * speed * 0.7);
  vec2 d = vec2(fbm(q + t), fbm(q + 31.7 - t)) - 0.5;
  if (pin > 0.5) d *= min(1.0, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)) * 8.0);
  return soft(p + d * 2.0 * amount * px);
}

//@ spherize | Esferizar | Distorsionar | esfera abultar bola pez | Abulta la imagen como sobre una esfera, o la hunde con valores negativos.
uniform float radius; //# Radio | 10 | 2000 | 1 | 350 | px
uniform float amount; //# Fuerza | -1 | 1 | 0.005 | 1 | %
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec2 c = vec2(cx, cy), d = (p - c) / px; float r = length(d) / radius;
  if (r >= 1.0 || r < 1e-4) return src(p);
  float bent = amount >= 0.0 ? asin(r) * 2.0 / PI : sin(r * PI / 2.0);
  return src(c + d * mix(1.0, bent / r, abs(amount)) * px);
}

//@ twirl | Molinete | Distorsionar | remolino torcer espiral | Retuerce la imagen alrededor de un punto.
uniform float angle; //# Ángulo | -720 | 720 | 1 | 120 | °
uniform float radius; //# Radio del molinete | 10 | 2000 | 1 | 400 | px
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec2 c = vec2(cx, cy), d = (p - c) / px; float k = max(0.0, 1.0 - length(d) / radius);
  return src(c + rot(-rad(angle) * k * k) * d * px);
}

//@ cornerPin | Posicionar bordes | Distorsionar | corner pin esquinas perspectiva pantalla | Mueve cada esquina por separado, por ejemplo para poner el video en una pantalla.
uniform float x0; //# Superior izquierda X | -1 | 2 | 0.001 | 0.1 | %
uniform float y0; //# Superior izquierda Y | -1 | 2 | 0.001 | 0.05 | %
uniform float x1; //# Superior derecha X | -1 | 2 | 0.001 | 0.95 | %
uniform float y1; //# Superior derecha Y | -1 | 2 | 0.001 | 0.15 | %
uniform float x2; //# Inferior izquierda X | -1 | 2 | 0.001 | 0.05 | %
uniform float y2; //# Inferior izquierda Y | -1 | 2 | 0.001 | 0.95 | %
uniform float x3; //# Inferior derecha X | -1 | 2 | 0.001 | 0.9 | %
uniform float y3; //# Inferior derecha Y | -1 | 2 | 0.001 | 0.85 | %
vec4 fx(vec2 p) {
  vec2 a = vec2(x0, y0), b = vec2(x1, y1), c = vec2(x3, y3), d = vec2(x2, y2), s = a - b + c - d, e = b - c, f = d - c;
  float k = e.x * f.y - f.x * e.y; if (abs(k) < 1e-6) return vec4(0.0);
  float g = (s.x * f.y - f.x * s.y) / k, h = (e.x * s.y - s.x * e.y) / k;
  mat3 m = mat3(b.x - a.x + g * b.x, b.y - a.y + g * b.y, g, d.x - a.x + h * d.x, d.y - a.y + h * d.y, h, a, 1.0);
  vec3 q = inverse(m) * vec3(p, 1.0);
  return soft(q.xy / q.z);
}

//@ bevelEmboss | Bevel & Emboss | Estilizar | relieve biselar textura | Da relieve a la imagen con una luz de lado.
uniform float depth; //# Profundidad | 0 | 10 | 0.05 | 2
uniform float size; //# Tamaño | 0.5 | 20 | 0.1 | 2 | px
uniform float angle; //# Dirección de la luz | -180 | 180 | 0.5 | -135 | °
uniform float colored; //# Conservar color | toggle | 1
vec4 fx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))) * size * px; vec4 c = src(p);
  float e = (luma(src(p - d).rgb) - luma(src(p + d).rgb)) * depth;
  return vec4(colored > 0.5 ? c.rgb - e : vec3(0.5 - e), c.a);
}

//@ roughEdges | Bordes rugosos | Estilizar | borde roto papel quemado óxido | Come los bordes de la imagen con un dibujo irregular.
uniform float border; //# Borde | 0 | 300 | 0.5 | 40 | px
uniform float scale_; //# Escala | 5 | 400 | 1 | 50 | px
uniform float sharp; //# Nitidez del borde | 0 | 1 | 0.005 | 0.7 | %
uniform float speed; //# Evolución por segundo | 0 | 5 | 0.01 | 0
uniform vec3 edge; //# Color del borde | #4A2A10
uniform float stain; //# Cantidad de color | 0 | 1 | 0.005 | 0 | %
vec4 fx(vec2 p) {
  vec2 q = p / px, s = 1.0 / px; float d = min(min(q.x, s.x - q.x), min(q.y, s.y - q.y)), a = 1.0;
  for (int i = 0; i < 16; i++) { float t = float(i) * PI / 8.0; a = min(a, soft(p + vec2(cos(t), sin(t)) * border * 0.5 * px).a + 0.5 * step(border * 0.5, d)); }
  vec4 c = src(p); d = min(d, a < 0.5 ? 0.0 : d);
  float n = fbm(q / scale_ + time * speed), v = d / max(border, 0.01) + n * 1.2 - 0.85, w = mix(0.6, 0.03, sharp);
  float m = border < 0.1 ? 1.0 : smoothstep(0.0, w, v);
  return vec4(mix(c.rgb, edge, stain * (1.0 - smoothstep(w, w + 0.35, v))), c.a * m);
}

//@ strobe | Luz estroboscópica | Estilizar | parpadeo flash discoteca | Muestra un color, o nada, a intervalos regulares. | time
uniform float period; //# Periodo | 0.04 | 5 | 0.01 | 0.25 | s
uniform float on; //# Duración del destello | 0.01 | 5 | 0.01 | 0.06 | s
uniform vec3 tint; //# Color | #FFFFFF
uniform float mode; //# Efecto | Color, Transparente, Invertir | 0
uniform float mixed; //# Mezclar con original | 0 | 1 | 0.005 | 0 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); if (mod(time + 0.0005, period) >= on) return c;
  vec4 o = mode < 0.5 ? vec4(tint, c.a) : mode < 1.5 ? vec4(c.rgb, 0.0) : vec4(1.0 - c.rgb, c.a);
  return mix(o, c, mixed);
}

//@ brushStrokes | Trazos de pincel | Estilizar | pintura óleo acuarela kuwahara | Da a la imagen aspecto de pintura.
uniform float size; //# Tamaño de pincel | 1 | 12 | 0.1 | 5 | px
uniform float angle; //# Ángulo de trazo | -180 | 180 | 0.5 | 45 | °
uniform float length_; //# Longitud del trazo | 1 | 6 | 0.05 | 2.5
vec4 fx(vec2 p) {
  mat2 m = rot(rad(angle)); vec4 best = src(p); float least = 1e9; vec2 cell = floor(p / px / size), j = vec2(hash(cell), hash(cell + 91.0)) - 0.5;
  for (int q = 0; q < 4; q++) {
    vec2 s = vec2(q % 2 == 0 ? -1.0 : 1.0, q < 2 ? -1.0 : 1.0); vec4 sum = vec4(0.0); vec3 sq = vec3(0.0);
    for (int y = 0; y < 5; y++) for (int x = 0; x < 5; x++) {
      vec4 c = src(p + m * ((vec2(x, y) * s + j * 0.8) * size * 0.5 * vec2(length_, 1.0)) * px); sum += c; sq += c.rgb * c.rgb;
    }
    sum /= 25.0; float v = dot(abs(sq / 25.0 - sum.rgb * sum.rgb), vec3(1.0)); if (v < least) { least = v; best = sum; }
  }
  return best;
}

//@ gradientFill | Degradado | Generar | rampa fondo color | Dibuja un degradado lineal o radial sobre la imagen.
uniform vec3 first; //# Color inicial | #1B1220
uniform vec3 last; //# Color final | #3FE0D0
uniform float shape; //# Forma de degradado | Lineal, Radial | 0
uniform float angle; //# Ángulo | -180 | 180 | 0.5 | 90 | °
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.5 | %
uniform float size; //# Extensión | 0.05 | 3 | 0.01 | 1 | %
uniform float mixed; //# Mezclar con original | 0 | 1 | 0.005 | 0.3 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 d = vec2(cos(rad(angle)), sin(rad(angle))), q = p - vec2(cx, cy);
  float t = shape < 0.5 ? dot(q, d) / (abs(d.x) + abs(d.y)) / size + 0.5 : length(q / px) / length(0.5 / px) / size;
  return vec4(mix(mix(first, last, clamp(t, 0.0, 1.0)), c.rgb, mixed), c.a);
}

//@ fourColor | Degradado de 4 colores | Generar | degradado esquinas colores | Mezcla cuatro colores, uno desde cada esquina.
uniform vec3 c0; //# Color 1 | #FFE600
uniform vec3 c1; //# Color 2 | #00FF6A
uniform vec3 c2; //# Color 3 | #FF00E5
uniform vec3 c3; //# Color 4 | #0051FF
uniform float blend_; //# Mezcla | 0.5 | 6 | 0.05 | 2
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.5 | %
uniform float mode; //# Modo de fusión | Normal, Multiplicar, Trama, Superponer | 0
vec4 fx(vec2 p) {
  vec4 c = src(p); vec4 w = vec4(distance(p, vec2(0.1)), distance(p, vec2(0.9, 0.1)), distance(p, vec2(0.1, 0.9)), distance(p, vec2(0.9)));
  w = pow(1.0 / max(w, 0.01), vec4(blend_)); w /= w.x + w.y + w.z + w.w;
  vec3 g = c0 * w.x + c1 * w.y + c2 * w.z + c3 * w.w;
  vec3 o = mode < 0.5 ? g : mode < 1.5 ? c.rgb * g : mode < 2.5 ? screen(c.rgb, g) : mix(2.0 * c.rgb * g, 1.0 - 2.0 * (1.0 - c.rgb) * (1.0 - g), step(0.5, c.rgb));
  return vec4(mix(c.rgb, o, opacity), c.a);
}

//@ colorFill | Relleno | Generar | color sólido pintar | Cubre la imagen con un color y conserva su transparencia.
uniform vec3 tint; //# Color | #B90101
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 1 | %
uniform float flip; //# Rellenar lo transparente | toggle | 0
vec4 fx(vec2 p) { vec4 c = src(p); return flip > 0.5 ? un(over(pre(c), vec4(tint, 1.0) * opacity)) : vec4(mix(c.rgb, tint, opacity), c.a); }

//@ glint | Destello | Luces y resplandores | brillo estrella rayos glint | Las luces fuertes lanzan rayos en estrella.
uniform float threshold; //# Umbral | 0 | 0.99 | 0.005 | 0.75 | %
uniform float length_; //# Longitud de rayo | 1 | 400 | 1 | 120 | px
uniform float intensity; //# Intensidad | 0 | 5 | 0.01 | 1.5 | %
uniform float rays; //# Rayos | 2 puntas, 4 puntas, 6 puntas, 8 puntas | 1
uniform float angle; //# Ángulo | -180 | 180 | 0.5 | 45 | °
uniform vec3 tint; //# Color | #FFFFFF
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 sum = vec3(0.0); float n = rays + 1.0;
  for (float k = 0.0; k < n; k++) {
    float a = rad(angle) + k * PI / n; vec2 d = vec2(cos(a), sin(a)) * length_ * px;
    for (int i = -24; i <= 24; i++) { float t = float(i) / 24.0; vec4 s = soft(p + d * t); sum += max(s.rgb - threshold, 0.0) * s.a * exp(-abs(t) * 4.0); }
  }
  return vec4(screen(c.rgb, sum * tint * intensity / (1.0 - threshold) / 10.0), c.a);
}

//@ lensFlare | Destello de lente | Luces y resplandores | flare sol lente reflejo | Reflejo de una luz fuerte en el objetivo.
uniform float cx; //# Centro X | -0.5 | 1.5 | 0.005 | 0.3 | %
uniform float cy; //# Centro Y | -0.5 | 1.5 | 0.005 | 0.25 | %
uniform float brightness; //# Brillo | 0 | 3 | 0.01 | 1 | %
uniform float size; //# Tamaño | 0.1 | 3 | 0.01 | 1 | %
uniform vec3 tint; //# Color | #FFD9A0
vec4 fx(vec2 p) {
  vec4 c = src(p); float k = px.y / size; vec2 q = (p - 0.5) / px * k, o = (vec2(cx, cy) - 0.5) / px * k, d = q - o;
  float r = length(d), a = atan(d.y, d.x);
  vec3 f = tint * (0.03 / (r * r * 6.0 + 0.03) + 0.35 * exp(-r * 4.0) + 0.12 * pow(0.5 + 0.5 * cos(a * 12.0 + sin(a * 5.0) * 2.0), 6.0) * exp(-r * 3.0) + 0.25 * exp(-abs(d.y) * 90.0) * exp(-abs(d.x) * 2.0));
  for (int i = 0; i < 6; i++) {
    float t = -0.35 - float(i) * 0.28, w = 0.03 + 0.05 * hash(vec2(i, 3)); float e = length(q - o * t);
    f += hsv(vec3(hash(vec2(i, 9)), 0.55, 1.0)) * 0.16 * smoothstep(w, w * 0.8, e) * (0.4 + 0.6 * e / w);
  }
  float ring = abs(r - 0.42); f += hsv(vec3(0.75 - clamp((r - 0.38) * 8.0, 0.0, 0.7), 0.7, 1.0)) * 0.12 * exp(-ring * ring * 900.0);
  return vec4(screen(c.rgb, f * brightness), c.a);
}

//@ lightingEffects | Efectos de luz | Luces y resplandores | foco spot iluminar ambiente | Ilumina la imagen con un foco y oscurece lo demás.
uniform float cx; //# Centro X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | 0 | 1 | 0.005 | 0.45 | %
uniform float size; //# Radio | 0.05 | 2 | 0.005 | 0.45 | %
uniform float stretch; //# Alargamiento | 0.2 | 4 | 0.01 | 1.4
uniform float angle; //# Ángulo | -180 | 180 | 0.5 | -20 | °
uniform float focus; //# Suavidad del borde | 0.02 | 1 | 0.005 | 0.7 | %
uniform float intensity; //# Intensidad | 0 | 4 | 0.01 | 1.3 | %
uniform float ambient; //# Luz ambiental | 0 | 1 | 0.005 | 0.25 | %
uniform vec3 tint; //# Color de luz | #FFF1D6
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 d = rot(-rad(angle)) * ((p - vec2(cx, cy)) / px * px.y); d.x /= stretch;
  return vec4(c.rgb * (ambient + tint * intensity * (1.0 - smoothstep(size * (1.0 - focus), size, length(d)))), c.a);
}

//@ lightLeaks | Fugas de luz | Luces y resplandores | película leak naranja vintage | Manchas de luz cálida que cruzan la imagen, como película velada. | time
uniform float intensity; //# Intensidad | 0 | 2 | 0.01 | 0.9 | %
uniform float speed; //# Velocidad | 0 | 4 | 0.01 | 0.5
uniform float size; //# Tamaño | 0.2 | 3 | 0.01 | 1 | %
uniform vec3 first; //# Color 1 | #FF5A1F
uniform vec3 last; //# Color 2 | #FFC45A
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 q = p / size; float t = time * speed;
  float a = fbm(vec2(q.x * 1.2 - t * 0.6, q.y * 0.8 + t * 0.2)), b = fbm(vec2(q.x * 0.7 + t * 0.4 + 9.0, q.y * 1.3 - t * 0.3));
  float side = pow(abs(p.x - 0.5) * 2.0, 1.5) * 0.7 + 0.3;
  return vec4(screen(c.rgb, (first * smoothstep(0.42, 0.85, a) + last * smoothstep(0.5, 0.9, b)) * side * 1.6 * intensity), c.a);
}

//@ godRays | Rayos volumétricos | Luces y resplandores | rayos sol dios luz volumétrica | Haces de luz que salen de las zonas claras.
uniform float cx; //# Origen X | -0.5 | 1.5 | 0.005 | 0.5 | %
uniform float cy; //# Origen Y | -0.5 | 1.5 | 0.005 | 0.1 | %
uniform float threshold; //# Umbral | 0 | 0.99 | 0.005 | 0.6 | %
uniform float length_; //# Longitud | 0 | 1 | 0.005 | 0.6 | %
uniform float intensity; //# Intensidad | 0 | 4 | 0.01 | 1 | %
uniform vec3 tint; //# Color | #FFEFC8
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 sum = vec3(0.0); float j = hash(p / px) - 0.5;
  for (int i = 0; i < 80; i++) { float t = (float(i) + 0.5 + j) / 80.0; vec4 s = soft(mix(p, vec2(cx, cy), t * length_)); sum += max(s.rgb - threshold, 0.0) * s.a * (1.0 - t); }
  return vec4(screen(c.rgb, sum * tint * intensity / (1.0 - threshold) / 24.0), c.a);
}

//@ echoGlow | Resplandor con eco | Luces y resplandores | eco repetición aura | Resplandor que se repite en capas cada vez más grandes.
uniform float threshold; //# Umbral | 0 | 0.99 | 0.005 | 0.45 | %
uniform float spread; //# Separación | 0 | 0.3 | 0.001 | 0.05 | %
uniform float echoes; //# Ecos | 1 | 8 | 1 | 5
uniform float intensity; //# Intensidad | 0 | 3 | 0.01 | 0.8 | %
uniform vec3 tint; //# Color | #66D9FF
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 sum = vec3(0.0);
  for (float k = 1.0; k <= 8.0; k++) { if (k > echoes + 0.5) break; vec3 g = vec3(0.0); vec2 at = (p - 0.5) / (1.0 + k * spread) + 0.5;
    for (int i = 0; i < 9; i++) { float a = float(i) * 2.39996; vec4 s = soft(at + vec2(cos(a), sin(a)) * sqrt(float(i) / 9.0) * 3.0 * k * px); g += max(s.rgb - threshold, 0.0) * s.a; }
    sum += g / 9.0 * pow(0.72, k - 1.0); }
  return vec4(screen(c.rgb, sum * mix(vec3(1.0), tint, 0.7) * intensity / (1.0 - threshold)), c.a);
}

//@ edgeGlow | Resplandor de borde | Luces y resplandores | neón contorno brillo borde | Los contornos brillan como neón.
uniform float radius; //# Radio | 1 | 40 | 0.5 | 8 | px
uniform float intensity; //# Intensidad | 0 | 5 | 0.01 | 1.5 | %
uniform vec3 tint; //# Color | #3FE0D0
uniform float dim; //# Oscurecer la imagen | 0 | 1 | 0.005 | 0.4 | %
float edgeAt(vec2 p) { float a = luma(src(p + px).rgb), b = luma(src(p - px).rgb), c = luma(src(p + vec2(px.x, -px.y)).rgb), d = luma(src(p + vec2(-px.x, px.y)).rgb); return length(vec2(a - b, c - d)); }
vec4 fx(vec2 p) {
  vec4 c = src(p); float g = edgeAt(p);
  for (int i = 0; i < 40; i++) { float a = float(i) * 2.39996, r = (float(i) + 0.5) / 40.0; g += edgeAt(p + vec2(cos(a), sin(a)) * r * radius * px) * (1.0 - r) * 0.12; }
  return vec4(screen(c.rgb * (1.0 - dim), (tint * g + pow(g, 3.0)) * intensity), c.a);
}

//@ magicGlow | Resplandor mágico | Luces y resplandores | sueño orton suave romántico | Halo suave y cálido sobre toda la imagen, como un filtro de sueño. | passes=2
uniform float radius; //# Radio | 0 | 80 | 0.5 | 25 | px
uniform float intensity; //# Intensidad | 0 | 2 | 0.01 | 0.7 | %
uniform float warmth; //# Calidez | -1 | 1 | 0.01 | 0.2
vec4 fx(vec2 p) {
  vec2 dir = stage < 0.5 ? vec2(1, 0) : vec2(0, 1); vec4 sum = vec4(0.0); float total = 0.0, k = max(1.0, radius * 2.5 / 40.0), s = max(radius, 0.5);
  for (float i = -s * 2.5; i <= s * 2.5; i += k) { float w = exp(-i * i / (2.0 * s * s)); sum += pre(src(p + dir * i * px)) * w; total += w; }
  vec4 b = un(sum / total); if (stage < 0.5) return b;
  vec4 c = texture(original, at(p)); vec3 g = b.rgb * b.rgb * 1.6 * vec3(1.0 + 0.3 * warmth, 1.0, 1.0 - 0.3 * warmth);
  return vec4(screen(c.rgb, g * intensity), c.a);
}

//@ basic3d | 3D básico | Perspectiva | inclinar girar perspectiva | Gira e inclina la imagen en el espacio. | pad
uniform float swivel; //# Giro | -180 | 180 | 0.5 | 25 | °
uniform float tilt_; //# Inclinar | -180 | 180 | 0.5 | 10 | °
uniform float away; //# Distancia a la imagen | -0.5 | 5 | 0.01 | 0 | %
uniform float shine; //# Resaltado especular | 0 | 1 | 0.005 | 0 | %
vec4 fx(vec2 p) {
  vec3 q = tilt(p, vec3(rad(tilt_), rad(swivel), 0.0), away); if (q.z == 0.0) return vec4(0.0);
  vec4 c = soft(q.xy); return vec4(c.rgb + shine * exp(-pow(length(q.xy - 0.3) * 2.5, 2.0)), c.a);
}

//@ bevelAlpha | Biselar alfa | Perspectiva | bisel relieve borde texto | Da bordes biselados a lo que tiene transparencia: textos, logotipos y recortes.
uniform float width; //# Espesor de borde | 0 | 100 | 0.5 | 10 | px
uniform float angle; //# Ángulo de luz | -180 | 180 | 0.5 | -120 | °
uniform vec3 tint; //# Color de luz | #FFFFFF
uniform float intensity; //# Intensidad de luz | 0 | 2 | 0.01 | 0.6 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 n = vec2(0.0); float w = 0.0;
  for (int i = 0; i < 48; i++) { float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 48.0); vec2 d = vec2(cos(a), sin(a)); float k = soft(p + d * r * width * px).a; n -= d * k; w += k; }
  float l = dot(n / 24.0, vec2(cos(rad(angle)), sin(rad(angle))));
  return vec4(l > 0.0 ? mix(c.rgb, tint, min(1.0, l * intensity * 2.0)) : c.rgb * (1.0 + max(-1.0, l * intensity * 2.0)), c.a);
}

//@ longShadow | Sombra larga | Perspectiva | sombra plana extendida flat | Sombra que se extiende lejos en una dirección. | pad
uniform vec3 tint; //# Color de la sombra | #000000
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.5 | %
uniform float angle; //# Dirección | -180 | 180 | 0.5 | 45 | °
uniform float length_; //# Longitud | 0 | 500 | 1 | 160 | px
uniform float fade; //# Desvanecer | 0 | 1 | 0.005 | 0.6 | %
vec4 fx(vec2 p) {
  vec2 d = vec2(cos(rad(angle)), sin(rad(angle))) * length_ * px; float s = 0.0;
  for (int i = 1; i <= 160; i++) { float t = float(i) / 160.0; s = max(s, soft(p - d * t).a * (1.0 - fade * t)); }
  return un(over(pre(src(p)), vec4(tint, 1.0) * s * opacity));
}

//@ dropShadow | Sombra paralela | Perspectiva | sombra drop shadow pip | Sombra detrás de la imagen. Útil en imágenes reducidas, textos y logotipos. | pad
uniform vec3 tint; //# Color de la sombra | #000000
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.6 | %
uniform float angle; //# Dirección | -180 | 180 | 0.5 | 45 | °
uniform float away; //# Distancia | 0 | 300 | 0.5 | 25 | px
uniform float softness; //# Suavidad | 0 | 200 | 0.5 | 30 | px
uniform float only; //# Solo sombra | toggle | 0
vec4 fx(vec2 p) {
  vec2 at = p - vec2(cos(rad(angle)), sin(rad(angle))) * away * px; float s = 0.0, total = 0.0;
  for (int i = 0; i < 120; i++) { float a = float(i) * 2.39996323, r = sqrt((float(i) + 0.5) / 120.0), w = exp(-r * r * 2.0); s += soft(at + vec2(cos(a), sin(a)) * r * softness * px).a * w; total += w; }
  vec4 shade = vec4(tint, 1.0) * s / total * opacity;
  return un(only > 0.5 ? shade : over(pre(src(p)), shade));
}

//@ posterizeTime | Posterización temporal | Tiempo | fotogramas cámara stop motion fps | Baja la cantidad de fotogramas por segundo que se ven. | hold
uniform float rate; //# Velocidad de fotogramas | 1 | 60 | 0.5 | 8 | fps
vec4 fx(vec2 p) { return src(p); }

//@ scaleUp | Aumentar | Transformar | acercar zoom crecer | Acerca la imagen poco a poco durante el clip. | time
uniform float from; //# Escala inicial | 0.1 | 5 | 0.01 | 1 | %
uniform float to; //# Escala final | 0.1 | 5 | 0.01 | 1.3 | %
uniform float ease_; //# Suavizar | toggle | 1
vec4 fx(vec2 p) { float t = clamp(time / duration, 0.0, 1.0); if (ease_ > 0.5) t = smoothstep(0.0, 1.0, t); return soft((p - 0.5) / mix(from, to, t) + 0.5); }

//@ scaleDown | Reducir | Transformar | alejar zoom | Aleja la imagen poco a poco durante el clip. | time
uniform float from; //# Escala inicial | 0.1 | 5 | 0.01 | 1.3 | %
uniform float to; //# Escala final | 0.1 | 5 | 0.01 | 1 | %
uniform float ease_; //# Suavizar | toggle | 1
vec4 fx(vec2 p) { float t = clamp(time / duration, 0.0, 1.0); if (ease_ > 0.5) t = smoothstep(0.0, 1.0, t); return soft((p - 0.5) / mix(from, to, t) + 0.5); }

//@ moveFx | Mover | Transformar | paneo deslizar recorrer | Recorre la imagen de un punto a otro durante el clip. | time
uniform float x0; //# X inicial | -1 | 1 | 0.005 | -0.08 | %
uniform float y0; //# Y inicial | -1 | 1 | 0.005 | 0 | %
uniform float x1; //# X final | -1 | 1 | 0.005 | 0.08 | %
uniform float y1; //# Y final | -1 | 1 | 0.005 | 0 | %
uniform float zoom; //# Escala | 0.1 | 5 | 0.01 | 1.2 | %
uniform float ease_; //# Suavizar | toggle | 1
vec4 fx(vec2 p) { float t = clamp(time / duration, 0.0, 1.0); if (ease_ > 0.5) t = smoothstep(0.0, 1.0, t); return soft((p - 0.5 - mix(vec2(x0, y0), vec2(x1, y1), t)) / zoom + 0.5); }

//@ spinFx | Girar | Transformar | rotar giro animado | Gira la imagen durante el clip. | time
uniform float from; //# Ángulo inicial | -1080 | 1080 | 1 | -5 | °
uniform float to; //# Ángulo final | -1080 | 1080 | 1 | 5 | °
uniform float zoom; //# Escala | 0.1 | 5 | 0.01 | 1.2 | %
uniform float ease_; //# Suavizar | toggle | 1
vec4 fx(vec2 p) { float t = clamp(time / duration, 0.0, 1.0); if (ease_ > 0.5) t = smoothstep(0.0, 1.0, t); return soft(rot(-rad(mix(from, to, t))) * ((p - 0.5) / px) * px / zoom + 0.5); }

//@ offsetFx | Desplazamiento | Transformar | offset mover repetir envolver | Desplaza la imagen; lo que sale por un lado entra por el otro.
uniform float x; //# Desplazar X | -1 | 1 | 0.005 | 0.25 | %
uniform float y; //# Desplazar Y | -1 | 1 | 0.005 | 0 | %
uniform float mixed; //# Mezclar con original | 0 | 1 | 0.005 | 0 | %
vec4 fx(vec2 p) { return un(mix(pre(src(fract(p - vec2(x, y)))), pre(src(p)), mixed)); }

//@ spacer | Espaciador | Transformar | margen separación cuadrícula | Separa la imagen en mosaicos con espacio entre ellos.
uniform float columns; //# Columnas | 1 | 20 | 1 | 3
uniform float rows; //# Filas | 1 | 20 | 1 | 2
uniform float gap; //# Espacio | 0 | 100 | 0.5 | 12 | px
uniform float radius; //# Radio de esquina | 0 | 200 | 0.5 | 8 | px
vec4 fx(vec2 p) {
  vec2 n = floor(vec2(columns, rows) + 0.5), cell = 1.0 / n / px, q = (fract(p * n) - 0.5) * cell, h = max(cell * 0.5 - gap * 0.5, 0.5);
  vec4 c = src(p); c.a *= clamp(0.5 - box(q, h, min(radius, min(h.x, h.y))), 0.0, 1.0); return c;
}

//@ motionTile | Motion Tile | Transformar | repetir mosaico espejo azulejos | Repite la imagen hacia los lados, con espejo si se quiere.
uniform float columns; //# Anchura de mosaico | 0.05 | 2 | 0.005 | 0.5 | %
uniform float rows; //# Altura de mosaico | 0.05 | 2 | 0.005 | 0.5 | %
uniform float cx; //# Centro X | -2 | 3 | 0.005 | 0.5 | %
uniform float cy; //# Centro Y | -2 | 3 | 0.005 | 0.5 | %
uniform float mirror; //# Espejar bordes | toggle | 1
uniform float phase; //# Fase | 0 | 360 | 1 | 0 | °
vec4 fx(vec2 p) {
  vec2 q = (p - vec2(cx, cy)) / vec2(columns, rows) + 0.5; if (mod(floor(q.x), 2.0) > 0.5) q.y += phase / 360.0;
  return src(mirror > 0.5 ? mirrored(q) : fract(q));
}

//@ rotate3d | Rotación 3D | Transformar | girar espacio ejes | Gira la imagen en los tres ejes. | pad
uniform float ax; //# Rotación X | -360 | 360 | 0.5 | 15 | °
uniform float ay; //# Rotación Y | -360 | 360 | 0.5 | 30 | °
uniform float az; //# Rotación Z | -360 | 360 | 0.5 | 0 | °
uniform float away; //# Distancia | -0.5 | 5 | 0.01 | 0 | %
uniform float back; //# Mostrar el reverso | toggle | 1
vec4 fx(vec2 p) { vec3 q = tilt(p, rad(1.0) * vec3(ax, ay, az), away); return q.z == 0.0 || (q.z < 0.0 && back < 0.5) ? vec4(0.0) : soft(q.xy); }

//@ cameraShake | Sacudida de cámara | Transformar | temblor mano terremoto shake | Mueve la imagen como una cámara en mano. Los bordes se rellenan con espejo. | time
uniform float amount; //# Amplitud | 0 | 200 | 0.5 | 20 | px
uniform float spin; //# Rotación | 0 | 20 | 0.05 | 1 | °
uniform float speed; //# Frecuencia | 0.1 | 20 | 0.05 | 3 | Hz
uniform float zoom; //# Escala | 1 | 2 | 0.005 | 1.04 | %
vec4 fx(vec2 p) {
  float t = time * speed; vec2 d = vec2(fbm(vec2(t, 3.1)), fbm(vec2(t, 57.3))) - 0.5; float a = (fbm(vec2(t, 91.7)) - 0.5) * 2.0;
  vec2 q = rot(rad(spin) * a) * ((p - 0.5) / px + d * 2.0 * amount) * px / zoom + 0.5; return src(mirrored(q + 2.0));
}

//@ wiggle | Temblor | Transformar | vibrar nervioso jitter | Vibración rápida y seca de posición y escala. | time
uniform float amount; //# Amplitud | 0 | 100 | 0.5 | 8 | px
uniform float scale_; //# Variación de escala | 0 | 0.5 | 0.005 | 0.02 | %
uniform float rate; //# Cambios por segundo | 1 | 60 | 0.5 | 15
vec4 fx(vec2 p) {
  float n = floor(time * rate + 0.001); vec2 d = vec2(hash(vec2(n, 1)), hash(vec2(n, 2))) - 0.5;
  return src(mirrored((p - 0.5 + d * 2.0 * amount * px) / (1.0 + scale_ * hash(vec2(n, 3))) + 2.5));
}

//@ transformFx | Transformar | Transformar | posición escala rotación sesgar | Posición, escala, sesgo y rotación como un efecto más de la pila. | pad
uniform float x; //# Posición X | -2000 | 2000 | 1 | 0 | px
uniform float y; //# Posición Y | -2000 | 2000 | 1 | 0 | px
uniform float scaleX; //# Anchura de escala | 0.01 | 5 | 0.005 | 0.8 | %
uniform float scaleH; //# Altura de escala | 0.01 | 5 | 0.005 | 0.8 | %
uniform float skew; //# Sesgo | -80 | 80 | 0.5 | 0 | °
uniform float angle; //# Rotación | -1080 | 1080 | 0.5 | 0 | °
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 1 | %
vec4 fx(vec2 p) {
  vec2 q = rot(-rad(angle)) * ((p - 0.5) / px - vec2(x, y)); q.x += q.y * tan(rad(skew));
  vec4 c = soft(q / vec2(scaleX, scaleH) * px + 0.5); c.a *= opacity; return c;
}

//@ cineon | Convertidor Cineon | Utilidad | log lineal película cineon | Convierte entre color logarítmico de película y color normal.
uniform float mode; //# Tipo de conversión | Logarítmico a lineal, Lineal a logarítmico | 0
uniform float black; //# Punto negro de 10 bits | 0 | 512 | 1 | 95
uniform float white; //# Punto blanco de 10 bits | 513 | 1023 | 1 | 685
uniform float gamma; //# Gamma | 0.1 | 5 | 0.01 | 1.7
vec4 fx(vec2 p) {
  vec4 c = src(p); float k = 0.002 / 0.6, floor_ = pow(10.0, (black - white) * k);
  if (mode < 0.5) return vec4(pow(clamp((pow(vec3(10.0), (c.rgb * 1023.0 - white) * k) - floor_) / (1.0 - floor_), 0.0, 1.0), vec3(1.0 / gamma)), c.a);
  return vec4((white + log(pow(c.rgb, vec3(gamma)) * (1.0 - floor_) + floor_) / log(10.0) / k) / 1023.0, c.a);
}

//@ timecodeBurn | Grabación de metadatos y códigos de tiempo | Utilidad | timecode tiempo fotogramas quemar | Escribe sobre la imagen el tiempo transcurrido del clip. | time
uniform float cx; //# Posición X | 0 | 1 | 0.005 | 0.5 | %
uniform float cy; //# Posición Y | 0 | 1 | 0.005 | 0.9 | %
uniform float size; //# Tamaño | 10 | 200 | 1 | 44 | px
uniform float opacity; //# Opacidad del fondo | 0 | 1 | 0.005 | 0.6 | %
uniform float fps; //# Fotogramas por segundo | 1 | 120 | 1 | 30
uniform float start; //# Empezar en | 0 | 86400 | 1 | 0 | s
float glyph(int n, vec2 q) {
  const int F[11] = int[11](31599, 11415, 29671, 29647, 23497, 31183, 31215, 29257, 31727, 31695, 1040);
  ivec2 i = ivec2(floor(q * vec2(3.0, 5.0))); if (i.x < 0 || i.y < 0 || i.x > 2 || i.y > 4) return 0.0;
  return float((F[n] >> (14 - i.y * 3 - i.x)) & 1);
}
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 q = (p - vec2(cx, cy)) / px / size + vec2(3.85, 0.5); int f = int(floor(time * fps + start * fps + 0.01)), r = int(fps + 0.5), s = f / r;
  if (q.x < -0.3 || q.x > 8.0 || q.y < -0.3 || q.y > 1.3) return c;
  int v[11] = int[11](s / 36000 % 10, s / 3600 % 10, 10, s / 600 % 6, s / 60 % 10, 10, s / 10 % 6, s % 10, 10, f % r / 10, f % r % 10);
  float cell = 0.7; int at = int(floor(q.x / cell)); vec3 o = mix(c.rgb, vec3(0.0), opacity);
  if (at >= 0 && at < 11 && q.y >= 0.0 && q.y <= 1.0) o = mix(o, vec3(1.0), glyph(v[at], vec2(fract(q.x / cell) * 1.25, q.y)));
  return vec4(o, max(c.a, opacity));
}

//@ roundedCrop | Recorte redondeado | Utilidad | esquinas redondas bordes crop | Recorta la imagen con esquinas redondas y un borde opcional.
uniform float left; //# Izquierda | 0 | 1 | 0.005 | 0.05 | %
uniform float top; //# Arriba | 0 | 1 | 0.005 | 0.05 | %
uniform float right; //# Derecha | 0 | 1 | 0.005 | 0.05 | %
uniform float bottom; //# Abajo | 0 | 1 | 0.005 | 0.05 | %
uniform float radius; //# Radio de esquina | 0 | 1000 | 1 | 60 | px
uniform float feather; //# Desvanecido | 0 | 200 | 0.5 | 1 | px
uniform float border; //# Grosor del borde | 0 | 100 | 0.5 | 0 | px
uniform vec3 tint; //# Color del borde | #FFFFFF
vec4 fx(vec2 p) {
  vec4 c = src(p); vec2 a = vec2(left, top) / px, b = (1.0 - vec2(right, bottom)) / px, h = max((b - a) * 0.5, 0.5);
  float d = box(p / px - (a + b) * 0.5, h, min(radius, min(h.x, h.y)));
  if (border > 0.0) c = un(mix(pre(c), vec4(tint, 1.0), clamp(d + border + 0.5, 0.0, 1.0)));
  c.a *= clamp(0.5 - d / max(1.0, feather), 0.0, 1.0); return c;
}

//@ strokeFx | Trazo | Utilidad | contorno borde línea stroke | Dibuja un contorno alrededor de la imagen, el texto o el recorte. | pad
uniform vec3 tint; //# Color | #FFFFFF
uniform float width; //# Grosor | 0 | 60 | 0.5 | 8 | px
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 1 | %
uniform float side; //# Posición | Afuera, Adentro | 0
vec4 fx(vec2 p) {
  vec4 c = pre(src(p)); float hi = 0.0, lo = 1.0;
  for (int r = 1; r <= 4; r++) for (int i = 0; i < 32; i++) { float a = float(i) * PI / 16.0, v = soft(p + vec2(cos(a), sin(a)) * width * float(r) / 4.0 * px).a; hi = max(hi, v); lo = min(lo, v); }
  return un(side < 0.5 ? over(c, vec4(tint, 1.0) * hi * opacity) : mix(c, vec4(tint, 1.0) * c.a, (1.0 - lo) * opacity));
}

//@ vrAberration | Aberraciones cromáticas (VR) | Vídeo inmersivo | 360 esfera rgb | Separa los canales alrededor de la esfera, sin costura en los extremos.
uniform float red; //# Aberración roja | -10 | 10 | 0.05 | 1 | °
uniform float green; //# Aberración verde | -10 | 10 | 0.05 | 0 | °
uniform float blue; //# Aberración azul | -10 | 10 | 0.05 | -1 | °
vec4 fx(vec2 p) { vec4 c = src(p); return vec4(src(fract(p + vec2(red / 360.0, 0))).r, src(fract(p + vec2(green / 360.0, 0))).g, src(fract(p + vec2(blue / 360.0, 0))).b, c.a); }

//@ vrGradient | Degradados de color (VR) | Vídeo inmersivo | 360 esfera color | Cuatro colores repartidos sobre la esfera.
uniform vec3 c0; //# Color 1 | #FFE600
uniform vec3 c1; //# Color 2 | #00FF6A
uniform vec3 c2; //# Color 3 | #FF00E5
uniform vec3 c3; //# Color 4 | #0051FF
uniform float power; //# Fuerza del degradado | 0.5 | 6 | 0.05 | 2
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 d = sphere(p); vec3 o = vec3(0.0); float total = 0.0; vec3 k[4] = vec3[4](c0, c1, c2, c3);
  for (int i = 0; i < 4; i++) { float w = pow(0.5 + 0.5 * dot(d, sphere(vec2(0.125 + 0.25 * float(i), i % 2 == 0 ? 0.35 : 0.65))), power * 2.0); o += k[i] * w; total += w; }
  return vec4(mix(c.rgb, o / max(total, 1e-4), opacity), c.a);
}

//@ vrBlur | Desenfoque (VR) | Vídeo inmersivo | 360 esfera suavizar | Desenfoca parejo sobre la esfera, también en los polos y la costura.
uniform float amount; //# Desenfoque | 0 | 20 | 0.05 | 2 | °
vec4 fx(vec2 p) { return vrBlur(p, rad(amount)); }

//@ vrDenoise | Eliminación de ruido (VR) | Vídeo inmersivo | 360 esfera grano limpiar | Quita grano y conserva los bordes.
uniform float amount; //# Nivel de ruido | 0.01 | 0.5 | 0.005 | 0.1 | %
uniform float size; //# Tamaño | 1 | 10 | 0.1 | 3 | px
vec4 fx(vec2 p) {
  vec4 c = src(p), sum = vec4(0.0); float total = 0.0;
  for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) { vec2 d = vec2(x, y); vec4 s = src(vec2(fract(p.x + d.x * size * 0.5 * px.x), p.y + d.y * size * 0.5 * px.y)); float e = distance(s.rgb, c.rgb) / amount, w = exp(-dot(d, d) / 9.0 - e * e); sum += s * w; total += w; }
  return sum / total;
}

//@ vrSharpen | Enfoque (VR) | Vídeo inmersivo | 360 esfera nitidez | Aumenta la nitidez sin costura en los extremos.
uniform float amount; //# Cantidad de enfoque | 0 | 4 | 0.01 | 1 | %
vec4 fx(vec2 p) { vec4 c = src(p); return vec4(c.rgb + amount * (c.rgb - vrBlur(p, 3.0 * px.y * PI).rgb), c.a); }

//@ vrGlitch | Glitch digital (VR) | Vídeo inmersivo | 360 error digital bloques | Bloques y canales desplazados como una señal digital dañada. | time
uniform float amount; //# Amplitud | 0 | 1 | 0.005 | 0.4 | %
uniform float rate; //# Cambios por segundo | 1 | 30 | 0.5 | 8
uniform float split; //# Distorsión de color | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) { return glitchAt(p, amount, split, floor(time * rate + 0.001)); }

//@ vrPlane | Plano a esfera (VR) | Vídeo inmersivo | 360 logo pantalla colocar | Coloca una imagen plana dentro de un entorno de 360 grados.
uniform float size; //# Escala (grados) | 5 | 170 | 0.5 | 60 | °
uniform float pan; //# Panorámica | -180 | 180 | 0.5 | 0 | °
uniform float tilt_; //# Inclinación | -90 | 90 | 0.5 | 0 | °
uniform float roll; //# Giro | -180 | 180 | 0.5 | 0 | °
uniform float feather; //# Desvanecido | 0 | 0.5 | 0.005 | 0.01 | %
vec4 fx(vec2 p) {
  vec3 d = turn(rad(-pan), rad(-tilt_), rad(-roll), sphere(p)); if (d.z <= 0.01) return vec4(0.0);
  vec2 q = d.xy / d.z / tan(rad(size) * 0.5); q.y *= px.y / px.x; q = vec2(q.x, q.y) * 0.5 + 0.5; vec4 c = soft(q);
  vec2 e = min(q, 1.0 - q); c.a *= smoothstep(0.0, max(feather, 0.001), min(e.x, e.y)); return c;
}

//@ vrProjection | Proyección (VR) | Vídeo inmersivo | 360 reencuadrar ventana planeta | Muestra una ventana plana, o un planeta pequeño, de un video de 360 grados.
uniform float mode; //# Salida | Ventana plana, Planeta pequeño, Ojo de pez | 0
uniform float view; //# Campo de visión | 20 | 170 | 0.5 | 90 | °
uniform float pan; //# Panorámica | -180 | 180 | 0.5 | 0 | °
uniform float tilt_; //# Inclinación | -90 | 90 | 0.5 | 0 | °
uniform float roll; //# Giro | -180 | 180 | 0.5 | 0 | °
vec4 fx(vec2 p) {
  vec2 q = (p - 0.5) / px * px.x * 2.0; float r = length(q); vec3 d;
  if (mode < 0.5) d = normalize(vec3(q * tan(rad(view) * 0.5), 1.0));
  else if (mode < 1.5) { float t = 2.0 * atan(r * tan(rad(view) * 0.5) * 1.6); vec2 u = r > 1e-5 ? q / r : vec2(0); d = vec3(u.x * sin(t), cos(t), u.y * sin(t)); }
  else { float t = r * rad(view) * 0.5; if (t > PI) return vec4(0.0); vec2 u = r > 1e-5 ? q / r : vec2(0); d = vec3(u * sin(t), cos(t)); }
  return src(unsphere(unturn(rad(pan), rad(tilt_), rad(roll), d)));
}

//@ vrGlow | Resplandor (VR) | Vídeo inmersivo | 360 esfera brillo luz | Las zonas claras irradian luz, sin costura en los extremos.
uniform float threshold; //# Umbral de luminancia | 0 | 0.99 | 0.005 | 0.6 | %
uniform float amount; //# Radio | 0 | 30 | 0.05 | 5 | °
uniform float intensity; //# Brillo | 0 | 4 | 0.01 | 1 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 d = sphere(p), g = vec3(0.0), u = normalize(cross(d, abs(d.y) > 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0))), v = cross(d, u);
  for (int i = 0; i < 96; i++) { float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 96.0) * rad(amount); g += max(src(unsphere(normalize(d + (u * cos(a) + v * sin(a)) * tan(r)))).rgb - threshold, 0.0); }
  return vec4(screen(c.rgb, g / 96.0 * intensity * 2.0 / (1.0 - threshold)), c.a);
}

//@ vrRotate | Rotar esfera (VR) | Vídeo inmersivo | 360 girar horizonte nivelar | Gira el video de 360 grados para nivelar el horizonte o cambiar el frente.
uniform float tilt_; //# Inclinación (eje X) | -180 | 180 | 0.5 | 0 | °
uniform float pan; //# Panorámica (eje Y) | -180 | 180 | 0.5 | 45 | °
uniform float roll; //# Giro (eje Z) | -180 | 180 | 0.5 | 0 | °
vec4 fx(vec2 p) { return src(unsphere(unturn(rad(pan), rad(tilt_), rad(roll), sphere(p)))); }

//@ vrNoise | Ruido fractal (VR) | Vídeo inmersivo | 360 nubes humo niebla | Nubes de ruido que envuelven la esfera sin costura. | time
uniform float size; //# Escala | 0.2 | 10 | 0.01 | 2
uniform float contrast; //# Contraste | 0 | 5 | 0.01 | 1.6 | %
uniform float brightness; //# Brillo | -1 | 1 | 0.005 | 0 | %
uniform float speed; //# Evolución por segundo | 0 | 5 | 0.01 | 0.3
uniform float opacity; //# Opacidad | 0 | 1 | 0.005 | 0.5 | %
vec4 fx(vec2 p) {
  vec4 c = src(p); vec3 d = sphere(p) * size * 2.0 + time * speed; float n = (fbm(d.xy + 7.0) + fbm(d.yz + 31.0) + fbm(d.zx + 53.0)) / 3.0;
  return vec4(mix(c.rgb, vec3(clamp((n - 0.5) * contrast * 2.0 + 0.5 + brightness, 0.0, 1.0)), opacity), c.a);
}
