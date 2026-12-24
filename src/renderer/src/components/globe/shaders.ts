/**
 * Todo el relieve en una sola pasada: cada píxel lanza un rayo a una esfera exacta. No hay malla: las
 * montañas salen corriendo el punto según su altura y su luz sale de un mapa de alturas fino. Qué es
 * tierra, qué país está elegido y dónde van las fronteras llega ya dibujado a la resolución de la
 * pantalla (`outlines.ts`), así que no hay casillas a la vista. El color del satélite ya viene
 * graduado (bake.ts). Colores en sRGB con alfa premultiplicado.
 */

export const GLOBE_FRAGMENT = /* glsl */ `
uniform sampler2D uLandTex; /* luminancia de la tierra */
uniform sampler2D uTintTex; /* color de la tierra, a un cuarto */
uniform sampler2D uSeaTex;
uniform sampler2D uTerrain;
uniform sampler2D uHigh; /* alturas finas, también del fondo del mar */
uniform float uHighOn;
/* Dibujado para este cuadro: tierra, elegido, escuchado y señalado; y las líneas: fronteras y contorno. */
uniform sampler2D uMask;
uniform sampler2D uLines;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uBack;
uniform vec3 uLight;
uniform vec2 uCenter;
uniform float uFocal;
uniform float uExag;
/* 1 con un lugar elegido: el resto se apaga. */
uniform float uFocus;
/* Región encendida: centro y coseno del radio (2 si no hay). */
uniform vec4 uSpot;
uniform vec3 uFill;
uniform vec3 uKey;
uniform vec3 uNight;
uniform vec3 uGraticule;
uniform vec3 uSheen;
uniform vec3 uStar;
uniform vec3 uAtmos;
uniform vec3 uAtmosWarm;
uniform vec3 uLandLit;
uniform vec3 uHeat;
uniform vec3 uBorder;
uniform float uBorderAlpha;
uniform vec4 uGain; /* gratícula, brillo, atmósfera, estrellas */
uniform vec3 uOutline;
uniform vec3 uPlaying;
uniform vec3 uShade;
uniform float uLightMode;
uniform vec2 uDrift;
out vec4 color;

const float TAU = 6.28318530718;
const vec2 HIGH = vec2(8192.0, 4096.0);
const vec2 PHOTO = vec2(4096.0, 2048.0);
const vec3 LUMA = vec3(0.299, 0.587, 0.114);

/* La fila 0 de las texturas es el polo norte. */
vec2 mapUv(vec3 p) {
  float lng = dot(p.xy, p.xy) > 1e-12 ? atan(p.y, p.x) : 0.0;
  return vec2(lng / TAU + 0.5, 0.5 - asin(clamp(p.z, -1.0, 1.0)) * 2.0 / TAU);
}
/* Dónde corta el rayo una esfera de radio r; si la roza por fuera, el punto más cercano. */
vec3 hit(vec3 ray, float b, float c, float r) {
  return uEye + ray * (-b - sqrt(max(b * b - c + r * r, 0.0)));
}
/* La foto ampliada con una curva suave (B-spline en cuatro lecturas): sin cuadros a la vista. */
float smoothTone(vec2 uv) {
  vec2 st = uv * PHOTO - 0.5;
  vec2 f = fract(st);
  vec2 i = floor(st);
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = 1.0 - g0;
  vec2 a = (i + w1 / g0 - 0.5) / PHOTO;
  vec2 b = (i + w3 / g1 + 1.5) / PHOTO;
  return (textureLod(uLandTex, a, 0.0).r * g0.x + textureLod(uLandTex, vec2(b.x, a.y), 0.0).r * g1.x) * g0.y
    + (textureLod(uLandTex, vec2(a.x, b.y), 0.0).r * g0.x + textureLod(uLandTex, b, 0.0).r * g1.x) * g1.y;
}
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
/* Grano del terreno, donde la foto ya no tiene más que dar: dos capas de ruido suave con su pendiente. */
vec3 grain(vec2 at) {
  vec3 sum = vec3(0.0);
  float power = 0.62;
  for (int i = 0; i < 2; i++) {
    vec2 cell = floor(at);
    vec2 f = fract(at);
    vec2 u = f * f * (3.0 - 2.0 * f);
    vec2 du = 6.0 * f * (1.0 - f);
    float a = hash(cell), b = hash(cell + vec2(1.0, 0.0)), c = hash(cell + vec2(0.0, 1.0)), d = hash(cell + 1.0);
    float k = a - b - c + d;
    sum += power * vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y - 0.5, du * (vec2(b - a, c - a) + k * u.yx));
    at = mat2(1.6, 1.2, -1.2, 1.6) * at;
    power *= 0.55;
  }
  return sum;
}
/* Pendiente al este y al norte, y cuánto asoma el punto sobre lo que lo rodea: ríos hondos, crestas claras. */
vec3 ground(vec2 uv, vec2 dx, vec2 dy, float lat) {
  vec2 spread = vec2(length(dx * HIGH), length(dy * HIGH));
  float foot = max(1.0, max(sqrt(spread.x * spread.y), 0.3 * max(spread.x, spread.y)));
  float lod = log2(foot);
  vec2 s = foot / HIGH;
  float e = textureLod(uHigh, uv + vec2(s.x, 0.0), lod).r - textureLod(uHigh, uv - vec2(s.x, 0.0), lod).r;
  float n = textureLod(uHigh, uv - vec2(0.0, s.y), lod).r - textureLod(uHigh, uv + vec2(0.0, s.y), lod).r;
  float over = textureLod(uHigh, uv, lod).r - textureLod(uHigh, uv, lod + 3.0).r;
  /* Y las formas grandes: la cordillera entera también recibe luz, no solo cada cresta. */
  vec2 wide = s * 7.0;
  e += (textureLod(uHigh, uv + vec2(wide.x, 0.0), lod + 2.6).r - textureLod(uHigh, uv - vec2(wide.x, 0.0), lod + 2.6).r) * 0.34;
  n += (textureLod(uHigh, uv - vec2(0.0, wide.y), lod + 2.6).r - textureLod(uHigh, uv + vec2(0.0, wide.y), lod + 2.6).r) * 0.34;
  float width = max(0.0, cos(lat));
  // Cerca de un polo las longitudes convergen y la malla deja de definir una
  // dirección este fiable. Se atenúa la pendiente en una transición continua.
  float polar = smoothstep(0.006, 0.08, width);
  return vec3(vec2(e / max(width, 0.2), n) / pow(foot, 0.45), over) * polar;
}

/* Las pendientes del relieve básico se guardan con una curva de raíz cuadrada. */
vec2 unpackSlope(vec2 packed) {
  vec2 s = packed * 2.0 - 1.0;
  return sign(s) * s * s * 32.0;
}

vec3 air(vec3 tone, float facing, float sun) {
  float r = 1.0 - facing;
  float horizon = r * r * r * r;
  float light = smoothstep(-0.22, 0.72, sun);
  vec3 scatter = mix(uAtmos, uAtmosWarm, 0.16 * (1.0 - smoothstep(0.0, 0.72, abs(sun))));
  tone *= mix(mix(0.78, 0.91, uLightMode), 1.0, smoothstep(0.0, 0.58, facing));
  return mix(tone, scatter, clamp(horizon * uGain.z * (0.24 + 0.76 * light), 0.0, 0.78));
}

float stars(vec2 at, float size, float rare) {
  vec2 cell = floor(at / size);
  float h = hash(cell + rare);
  if (h < rare) return 0.0;
  vec2 spot = (cell + 0.15 + 0.7 * vec2(hash(cell + 1.7), hash(cell + 4.1))) * size;
  return (1.0 - smoothstep(0.35, 1.4, length(at - spot))) * (h - rare) / (1.0 - rare);
}

/* El fondo: halo, sombra de estudio en claro y polvo de estrellas en oscuro. */
vec4 sky(vec3 ray, float b, float near) {
  float height = max(near - 1.0, 0.0);
  float glow = b < 0.0 ? exp(-height / 0.024) * 0.64 + exp(-height / 0.1) * 0.36 : 0.0;
  float limbSun = dot(normalize(uEye - ray * b), uLight);
  float side = 0.5 + 0.5 * limbSun;
  float halo = clamp(uGain.z * glow * (0.16 + 0.62 * smoothstep(0.0, 0.88, side)), 0.0, 0.68);
  float dusk = max(0.0, 1.0 - (limbSun + 0.08) * (limbSun + 0.08) * 5.5);
  vec3 tone = min(mix(uAtmos, uAtmosWarm, dusk * 0.62 * (1.0 - uLightMode * 0.65)) * (0.95 + 0.3 * side), 1.0);
  if (uLightMode > 0.5) {
    vec3 eye = uEye - (uRight * 0.058 - uUp * 0.036);
    float bs = dot(eye, ray);
    float d = max(sqrt(max(0.0, dot(eye, eye) - bs * bs)) - 0.94, 0.0);
    float drop = bs < 0.0 ? exp(-d * d / 0.02) * 0.12 : 0.0;
    float rim = halo * 0.5;
    return vec4(tone * rim, rim + drop * (1.0 - rim));
  }
  float dust = 0.0;
  if (uGain.w > 0.0 && glow < 0.33) {
    dust = stars(gl_FragCoord.xy + uDrift, 92.0, 0.86) * 0.55 + stars(gl_FragCoord.xy + uDrift * 2.4 + 311.0, 151.0, 0.9);
    dust = clamp(dust * uGain.w * (1.0 - glow * 3.0), 0.0, 1.0);
  }
  return vec4(tone * halo + uStar * dust * (1.0 - halo), halo + dust * (1.0 - halo));
}

void main() {
  vec2 q = (gl_FragCoord.xy - uCenter) / uFocal;
  vec3 ray = normalize(uRight * q.x + uUp * q.y - uBack);
  float b = dot(uEye, ray);
  float c = dot(uEye, uEye);
  float near = sqrt(max(0.0, c - b * b));
  /* Un píxel, en radios, a la distancia del limbo: borde suave sin multimuestreo. */
  float cover = b < 0.0 ? clamp((1.0 - near) * uFocal / max(-b, 0.02) + 0.5, 0.0, 1.0) : 0.0;

  /* Las derivadas se toman del corte con la esfera lisa, igual en todos los píxeles. */
  vec3 base = normalize(hit(ray, b, c, 1.0));
  vec2 flat0 = mapUv(base);
  vec2 dx = dFdx(flat0);
  vec2 dy = dFdy(flat0);
  /* Sin esto, el salto del antimeridiano elige el mipmap más borroso y deja una costura. */
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  if (cover <= 0.0) {
    color = sky(ray, b, near);
    return;
  }

  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 mask = texelFetch(uMask, pixel, 0);
  vec4 lines = texelFetch(uLines, pixel, 0);
  float land = mask.r;

  /* El mar conserva la superficie esférica. Junto a la orilla la altura del
     continente no desplaza el color ni los detalles batimétricos. */
  vec3 p = base;
  if (land > 0.0) {
    float exag = uExag * land;
    float r = 1.0 + textureGrad(uTerrain, flat0, dx, dy).r * exag;
    r = mix(r, 1.0 + textureGrad(uTerrain, mapUv(normalize(hit(ray, b, c, r))), dx, dy).r * exag, 0.7);
    p = normalize(hit(ray, b, c, r));
  }
  vec2 uv = mapUv(p);
  float lat = (0.5 - uv.y) * TAU * 0.5;
  vec3 rise = uHighOn > 0.0 ? ground(uv, dx, dy, lat) : vec3(0.0);
  /* Cuánto del punto es de lo elegido. */
  float lit = mask.g;
  if (uSpot.w < 1.5) lit = max(lit, smoothstep(uSpot.w, uSpot.w + (1.0 - uSpot.w) * 0.35, dot(p, uSpot.xyz)));
  float aside = uFocus * (1.0 - lit);

  float facing = max(dot(p, -ray), 0.0);
  float sun = dot(p, uLight);
  vec3 east = normalize(vec3(-p.y, p.x, 0.0) + vec3(1e-5, 0.0, 0.0));
  vec3 north = cross(p, east);
  vec3 tone = vec3(0.0);

  if (land < 1.0) {
    float day = smoothstep(-0.32, 0.92, sun);
    vec4 water = textureGrad(uSeaTex, flat0, dx, dy);
    vec3 sea = water.rgb * mix(uNight, vec3(1.0), day);
    /* Las dorsales reciben luz y las fosas se sombrean; junto a tierra se
       atenúa el efecto para que los acantilados no parezcan olas. */
    vec2 floorTilt = rise.xy * 2.8;
    floorTilt /= 1.0 + length(floorTilt) * 0.65;
    vec3 bed = normalize(p - east * floorTilt.x - north * floorTilt.y);
    float bedShade = clamp((dot(bed, uLight) - sun) * 1.3 + rise.z * 1.15, -0.27, 0.34);
    sea *= 1.0 + bedShade * uHighOn * (1.0 - water.a * 0.82);
    /* Retícula cada 15°, de un píxel a cualquier distancia: se mide con lo que cambia el mapa en pantalla. */
    float degrees15 = (0.5 - uv.y) * 180.0;
    float dLat = abs(fract(degrees15 / 15.0 + 0.5) - 0.5) * 15.0 / max(length(vec2(dx.y, dy.y)) * 180.0, 1e-5);
    float dLng = abs(fract((uv.x - 0.5) * 24.0 + 0.5) - 0.5) * 15.0 / max(length(vec2(dx.x, dy.x)) * 360.0, 1e-5);
    float line = (1.0 - smoothstep(0.3, 0.9, min(dLat, dLng))) * (1.0 - smoothstep(70.0, 78.0, abs(degrees15)));
    sea = mix(sea, uGraticule, line * uGain.x * (0.3 + 0.7 * day));
    float nh = max(dot(base, normalize(uLight - ray)), 0.0);
    float n8 = nh * nh;
    n8 *= n8;
    n8 *= n8;
    float n64 = n8 * n8 * n8 * n8;
    n64 *= n64;
    /* Reflejo ancho del cielo y un núcleo de luz suave, ambos sobre el agua lisa. */
    float glint = n64 * 0.14 + n8 * n8 * 0.07;
    float grazing = 1.0 - facing;
    float fresnel = grazing * grazing * grazing * grazing * grazing;
    sea += uSheen * (glint + fresnel * 0.07) * uGain.y * smoothstep(-0.15, 0.55, sun);
    tone = sea * (1.0 - 0.22 * uFocus);
  }

  if (land > 0.0) {
    vec4 terrain = textureGrad(uTerrain, uv, dx, dy);
    /* De cerca la foto se suaviza y el detalle lo pone el relieve. */
    float close = smoothstep(0.7, 1.6, 1.0 / max(length((abs(dx) + abs(dy)) * PHOTO), 0.02));
    float shine = textureGrad(uLandTex, uv, dx, dy).r;
    if (close > 0.0) shine = mix(shine, smoothTone(uv), close);
    vec3 bits = close > 0.0 ? grain(vec2(uv.x * max(cos(lat), 0.2) * 2.0, uv.y) * 2600.0) * close : vec3(0.0);
    shine *= 1.0 + bits.x * 0.2;
    vec3 tint = textureGrad(uTintTex, uv, dx, dy).rgb;
    vec3 rock = clamp(tint + (shine - dot(tint, LUMA)), 0.0, 1.0);
    vec2 coarseTilt = unpackSlope(terrain.gb) * uExag * 1.6;
    float polar = smoothstep(0.006, 0.08, max(0.0, cos(lat)));
    vec2 tilt = mix(coarseTilt * polar, rise.xy * mix(5.3, 8.0, close), uHighOn);
    tilt += vec2(bits.y, -bits.z) * 0.1 * (0.35 + min(length(tilt), 1.0));
    /* Las cumbres no se queman: la pendiente se frena al crecer. */
    tilt /= 1.0 + length(tilt) * 0.55;
    vec3 normal = normalize(p - east * tilt.x - north * tilt.y);

    /* De cerca la selva se abre un poco, para que se lea su relieve. */
    rock = mix(rock, sqrt(rock) * 0.72, 0.4 * close * (1.0 - uLightMode) * (1.0 - smoothstep(0.2, 0.5, dot(rock, LUMA))));
    float lum = dot(rock, vec3(0.3, 0.55, 0.15));
    /* Lo escuchado se entibia sin tapar el terreno: el color sigue su claroscuro. */
    rock = mix(rock, uHeat * (0.25 + lum * 1.4), mask.b * 0.6);
    /* Lo que no se eligió se apaga y pierde color; lo elegido queda como es, con más luz. */
    rock = mix(rock, vec3(lum) * 0.92, aside * 0.45) * (1.0 - aside * mix(0.24, 0.1, uLightMode));
    rock *= 1.0 + uFocus * lit * mix(0.18, 0.04, uLightMode) + mask.a * 0.22;

    float ndl = dot(normal, uLight);
    float diffuse = smoothstep(-0.3, 1.0, mix(sun, ndl, 0.6));
    rock *= mix(uFill, uKey, diffuse) * mix(terrain.a * 1.25, 1.0, 0.5 * uHighOn);
    /* Relieve de grabado: la ladera al sol, cálida; la umbría, azulada en vez de negra. */
    float slope = clamp((ndl - sun) * 1.12 + rise.z * 1.35 * uHighOn, -0.5, 0.46) * mix(1.0, 0.72, uLightMode);
    rock *= 1.0 + slope;
    rock *= mix(vec3(1.0), slope > 0.0 ? vec3(1.05, 1.01, 0.93) : vec3(0.9, 0.99, 1.14), min(abs(slope) * 1.8, 1.0));
    /* En oscuro, frena suavemente el brillo de desiertos (Sáhara) y nieves (Himalaya) para que los rótulos blancos se lean con nitidez. */
    if (uLightMode < 0.5) {
      float peak = dot(rock, LUMA);
      float knee = 0.32;
      float cap = 0.52;
      if (peak > knee) {
        float t = (peak - knee) / max(cap - knee, 1e-4);
        float soft = knee + (cap - knee) * (t / (1.0 + t));
        rock *= soft / max(peak, 1e-4);
      }
    }
    rock = mix(rock, uBorder, lines.r * uBorderAlpha * (1.0 - 0.45 * uFocus));
    tone = mix(tone, rock, land);
  }
  tone = mix(tone, uOutline, lines.g * 0.92);
  tone = mix(tone, uShade, min(lines.b, 0.4) * 1.4);
  tone = mix(tone, uPlaying, smoothstep(0.4, 1.0, lines.b));
  /* Una pizca de ruido: los degradados no hacen bandas. */
  tone += (hash(gl_FragCoord.xy) - 0.5) / 255.0;

  vec4 globe = vec4(air(tone, facing, sun), 1.0);
  color = cover < 1.0 ? mix(sky(ray, b, max(near, 1.0)), globe, cover) : globe;
}
`;

/* ─────────────── Las luces de las ciudades ─────────────── */

export const CITY_VERTEX = /* glsl */ `
in vec4 aAt; /* dirección y altura */
in vec3 aData; /* país, músicos (log2), azar */
uniform sampler2D uState;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uBack;
uniform vec3 uLight;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uFocal;
uniform float uExag;
uniform float uFocus;
uniform float uDpr;
uniform float uNear;
uniform float uTiny; /* 1 en un globo grande; menos en uno chico, como el del teléfono */
uniform float uReveal;
uniform float uQuiet;
uniform float uLightMode;
uniform vec4 uSpot;
uniform vec3 uCity;
uniform vec3 uCityLit;
out vec3 vColor;
out float vAlpha;
out float vCore;
out float vHalo;

void main() {
  vec4 state = texelFetch(uState, ivec2(int(aData.x + 0.5), 0), 0);
  float lit = state.r;
  if (uSpot.w < 1.5) lit = max(lit, step(uSpot.w, dot(aAt.xyz, uSpot.xyz)));
  float size = aData.y;
  vec3 p = aAt.xyz * (1.0 + aAt.w * uExag);
  vec3 v = p - uEye;
  float depth = -dot(v, uBack);
  gl_Position = vec4((uCenter + uFocal * vec2(dot(v, uRight), dot(v, uUp)) / depth) / uSize * 2.0 - 1.0, 0.0, 1.0);
  /* Las del otro lado del globo no se ven. */
  if (dot(aAt.xyz, -v) <= 0.0 || depth <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

  /* Al abrir se encienden una a una, las grandes primero. */
  float on = smoothstep(0.0, 0.22, uReveal * 1.25 - aData.z * 0.75 - (1.0 - size / 10.0) * 0.25);
  /* El peso lo dan los músicos: un pueblo es una mota; una capital, un faro. */
  float core = mix(0.9 + 0.075 * size * size, 1.6 + 0.6 * size, uNear) * (1.0 + 0.3 * lit);
  /* Solo las grandes llevan halo: así diecisiete mil puntos casi no cuestan. */
  vHalo = smoothstep(2.6, 7.0, size);
  float room = 1.6 + 2.4 * vHalo;
  vCore = 1.0 / room;
  gl_PointSize = max(core * room * (0.4 + 0.6 * uTiny), 1.6) * uDpr;
  /* En el lado en sombra brillan más: es la noche. Al sol se apagan, o ensucian los nombres. */
  float dusk = mix(mix(0.36, 1.0, smoothstep(0.55, -0.15, dot(aAt.xyz, uLight))), 1.0, uLightMode);
  /* En claro, de lejos solo pesan las ciudades grandes: miles de puntos de tinta parecen ruido. */
  float ink = mix(min(0.95, 0.03 + 0.01 * size * size), 0.95, uNear);
  /* De cerca, un pueblo sin halo parecería un píxel estropeado. */
  float alpha = mix(mix(0.5 + 0.06 * size, 0.62 + 0.035 * size, uNear) * smoothstep(0.8, 3.0, size), ink, uLightMode);
  alpha *= mix(1.0, 0.3 + 0.7 * max(state.g * 3.0, lit), uQuiet);
  alpha *= 1.0 - 0.6 * uFocus * (1.0 - lit);
  vAlpha = clamp(alpha * dusk * uTiny + lit * 0.4, 0.0, 1.0) * on;
  vColor = mix(uCity, uCityLit, lit);
}
`;

export const CITY_FRAGMENT = /* glsl */ `
uniform float uHalo;
uniform float uRing;
uniform float uLightMode;
in vec3 vColor;
in float vAlpha;
in float vCore;
in float vHalo;
out vec4 color;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = 1.0 - smoothstep(vCore * 0.6, vCore * 1.2, d);
  float fade = 1.0 - d;
  float halo = fade * fade * fade * uHalo * vHalo;
  /* En claro, un filo blanco separa el punto de tinta del relieve. */
  float ring = uRing * vHalo * (1.0 - smoothstep(vCore * 1.2, vCore * 1.6, d)) * (1.0 - core) * vAlpha;
  float alpha = clamp((core + halo) * vAlpha, 0.0, 1.0);
  vec3 tone = mix(mix(vColor, vec3(1.0, 0.96, 0.88), core * 0.45 * vHalo), vColor, uLightMode);
  color = vec4(tone * alpha, alpha) + vec4(ring) * (1.0 - alpha);
}
`;
