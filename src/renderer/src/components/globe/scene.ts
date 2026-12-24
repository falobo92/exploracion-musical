import albedoUrl from '@/assets/globe/albedo.webp?url';
import relief from '@/assets/globe/relieve.webp?url';
import type { Camera } from '@/lib/globe';
import { SHAPES, placeById, toLatLng, turn, type Vec } from '@/lib/worldGeometry';
import type { Tones } from './bake';
import { rgbOf } from './color';
import { CITIES } from './cities';
import { buildEarth, type Earth, type EarthBase, type EarthJob } from './earth';
import { heightAt } from './field';
import { SOUND_CASE, SOUND_LINE, worthTracing } from './flat';
import { SCREEN, createOutlines, type Outline, type Outlines } from './outlines';
import * as glsl from './shaders';
import { viewBasis } from './view';
import { program, target, texture, type Program, type Uniforms } from './webgl';

/** El globo con relieve, en WebGL2 directo: se carga aparte, solo si se va a ver y la máquina puede. */

const RAD = Math.PI / 180;
const shapeIndex = new Map(SHAPES.flatMap((shape, i) => (shape.code ? [[shape.code, i + 1] as const] : [])));
/** La unidad de cada textura. */
/** Cuánto se enciende un país con resultados: menos que el elegido. */
const FOUND = 0.26;
const UNITS = { uLandTex: 0, uSeaTex: 1, uTerrain: 2, uState: 3, uTintTex: 4, uHigh: 5, uMask: 6, uLines: 7 };

/* ─────────────── Lo que se calcula una sola vez ─────────────── */

const pause = () =>
  new Promise<void>((done) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => done();
    channel.port2.postMessage(0);
  });

/** Avanza un cálculo largo en tandas cortas, para que la interfaz siga respondiendo. */
async function run<T>(work: Generator<void, T>): Promise<T> {
  let since = performance.now();
  let step = work.next();
  while (!step.done) {
    if (performance.now() - since > 8) {
      await pause();
      since = performance.now();
    }
    step = work.next();
  }
  return step.value;
}

/**
 * Una imagen ya abierta. Por `fetch` el navegador la abre en otro hilo; desde un <img>, en este, y son
 * 300 ms con la pantalla quieta. El escritorio abre la página desde un archivo, donde `fetch` no llega.
 */
async function bitmap(src: string, options?: ImageBitmapOptions): Promise<ImageBitmap> {
  if (location.protocol !== 'file:') {
    try {
      const response = await fetch(src);
      if (response.ok) return await createImageBitmap(await response.blob(), options);
    } catch {
      // Queda el camino de siempre.
    }
  }
  const image = new Image();
  image.src = src;
  await image.decode();
  return createImageBitmap(image, options);
}

/** Los dos mapas, listos para entregar a otro hilo. El navegador ya los tiene en caché al cambiar de tema. */
const sources = () => Promise.all([bitmap(relief), bitmap(albedoUrl)]);

const SHAPE_LAND = SHAPES.map(({ polygons }) => ({ polygons }));

interface CachedBase extends EarthBase {
  terrain: Uint8Array<ArrayBuffer>;
}

/** Caché del terreno 50m para que cambiar oscuro↔claro solo re-hornee tierra y mar. */
let cachedBase: CachedBase | undefined;
let building: Promise<unknown> = Promise.resolve();

async function inWorker(tones: Tones): Promise<Earth> {
  const base = cachedBase;
  if (base) {
    // Se entrega al hilo y se recupera al volver; si falla, el respaldo recalcula desde cero.
    cachedBase = undefined;
    const photo = await bitmap(albedoUrl);
    const worker = new Worker(new URL('./earth.worker.ts', import.meta.url), { type: 'module' });
    try {
      const result = await new Promise<Earth>((done, fail) => {
        worker.onmessage = (e: MessageEvent<Earth>) => done(e.data);
        worker.onerror = (e) => fail(new Error(e.message || 'El hilo del globo no arrancó.'));
        const job: EarthJob = { albedo: photo, shapes: [], tones, base: { grid: base.grid, cover: base.cover, coast: base.coast } };
        worker.postMessage(job, [photo, base.cover.buffer, base.coast.data.buffer as ArrayBuffer]);
      });
      cachedBase = {
        grid: base.grid,
        terrain: base.terrain,
        cover: result.cover ?? base.cover,
        coast: result.coast ?? base.coast,
      };
      return { ...result, grid: base.grid, terrain: base.terrain };
    } finally {
      worker.terminate();
    }
  }
  const [low, photo] = await sources();
  const worker = new Worker(new URL('./earth.worker.ts', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise<Earth>((done, fail) => {
      worker.onmessage = (e: MessageEvent<Earth>) => done(e.data);
      worker.onerror = (e) => fail(new Error(e.message || 'El hilo del globo no arrancó.'));
      const job: EarthJob = { relief: low, albedo: photo, shapes: SHAPE_LAND, tones };
      worker.postMessage(job, [low, photo]);
    });
    if (result.cover && result.coast) {
      cachedBase = { grid: result.grid, terrain: result.terrain, cover: result.cover, coast: result.coast };
    }
    return result;
  } finally {
    // La foto abierta son 33 MB: se va con su hilo.
    worker.terminate();
  }
}

async function buildNow(tones: Tones): Promise<Earth> {
  try {
    return await inWorker(tones);
  } catch (error) {
    console.info('El globo se calcula sin hilo aparte:', error);
    const base = cachedBase;
    if (base) {
      const photo = await bitmap(albedoUrl);
      const result = await buildEarth({ albedo: photo, shapes: [], tones, base: { grid: base.grid, cover: base.cover, coast: base.coast } }, run);
      return { ...result, grid: base.grid, terrain: base.terrain };
    }
    const [low, photo] = await sources();
    const result = await buildEarth({ relief: low, albedo: photo, shapes: SHAPE_LAND, tones }, run);
    if (result.cover && result.coast) {
      cachedBase = { grid: result.grid, terrain: result.terrain, cover: result.cover, coast: result.coast };
    }
    return result;
  }
}

function build(tones: Tones): Promise<Earth> {
  // Serializa cambios rápidos de tema para aprovechar la caché del primer cálculo.
  const task = building.then(
    () => buildNow(tones),
    () => buildNow(tones),
  );
  building = task;
  return task;
}

/** El mapa de alturas fino. Pesa más que el resto: llega después, y el globo ya se ve mientras. */
const loadHeights = async (): Promise<ImageBitmap> => {
  const { default: url } = await import('@/assets/globe/alturas.avif?url');
  return bitmap(url, { colorSpaceConversion: 'none' });
};

/** El globo del último tema calculado: guardar los dos a la vez duplicaría la memoria. */
let painted: { key: string; earth: Promise<Earth> } | undefined;

/* ─────────────── La escena ─────────────── */

const hex = (css: CSSStyleDeclaration, name: string) => rgbOf(css.getPropertyValue(name));

/** Cuánto se exagera el relieve: más de cerca, sin pasar de unos 80 píxeles. */
export const reliefFor = (radius: number) => {
  const near = Math.max(0, Math.min(1, Math.log(radius / 500) / Math.log(3)));
  return Math.min(0.016 + 0.01 * near, 80 / radius);
};


export interface Countries {
  /** País o región encendidos. */
  lit: Set<string>;
  /** Países con resultados: encendidos a medias. */
  found: Set<string>;
  heat: Map<string, number>;
  hover: string | null;
  /** El país de lo que suena: su borde lleva color propio. */
  playing: string | null;
  /** En «Lo que escucho» las ciudades de lo no escuchado se apagan. */
  quiet: boolean;
}

export interface Frame {
  camera: Camera;
  width: number;
  height: number;
  /** El radio con el que se ve el mundo entero: a partir de ahí se mide la cercanía. */
  world: number;
  /** Fracción de la resolución: menos de 1 si se mueve y la máquina no llega. */
  scale: number;
}

export function createScene(host: HTMLElement, onChange: (ready: boolean) => void, onDirty: () => void) {
  const canvas = document.createElement('canvas');
  canvas.className = 'globe-gl';
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!context) throw new Error('Sin WebGL2');
  const gl: WebGL2RenderingContext = context;
  host.prepend(canvas);

  const stateData = new Float32Array(256 * 4);
  const goals = new Float32Array(stateData.length);
  const stateBytes = new Uint8Array(stateData.length);
  let data: Earth | undefined;
  let draw: {
    globe: Program;
    cities: Program;
    outlines: Outlines;
    mask: ReturnType<typeof target>;
    lines: ReturnType<typeof target>;
    points: WebGLVertexArrayObject;
    textures: Array<WebGLTexture | undefined>;
  } | undefined;
  /** Cuánto del relieve fino se ve ya: entra poco a poco. */
  let fine = 0;
  let fineReady = false;
  let focus = 0;
  let focused = false;
  let look: Uniforms = {};
  let tones = '';
  let dead = false;
  let size = { width: 1, height: 1, dpr: 1 };
  let scaled = 1;
  let reveal = 1;
  let rise = 1;
  let quiet = false;
  let spot = [0, 0, 0, 2];
  let drift: { lng: number; lat: number; x: number; y: number } | null = null;

  const uploadState = () => {
    if (!draw) return;
    for (let i = 0; i < stateData.length; i++) stateBytes[i] = stateData[i] * 255 + 0.5;
    gl.activeTexture(gl.TEXTURE0 + UNITS.uState);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, stateBytes);
  };

  /** Sube a la gráfica el color del tema actual. */
  function uploadMaps() {
    if (!draw || !data) return;
    const { land, sea } = data;
    for (const unit of [UNITS.uLandTex, UNITS.uTintTex, UNITS.uSeaTex]) if (draw.textures[unit]) gl.deleteTexture(draw.textures[unit]!);
    draw.textures[UNITS.uLandTex] = texture(gl, UNITS.uLandTex, land.width, land.height, land.tone, { single: true, smooth: true });
    draw.textures[UNITS.uTintTex] = texture(gl, UNITS.uTintTex, land.width / 4, land.height / 4, land.tint, { smooth: true });
    draw.textures[UNITS.uSeaTex] = texture(gl, UNITS.uSeaTex, sea.width, sea.height, sea.data, { smooth: true });
  }

  /** Programas, texturas y puntos: al empezar y cada vez que se recupera el contexto. */
  function upload(built: Earth) {
    data = built;
    const { grid, terrain } = built;
    const textures: Array<WebGLTexture | undefined> = [];
    textures[UNITS.uTerrain] = texture(gl, UNITS.uTerrain, grid.width, grid.height, terrain, { smooth: true });
    textures[UNITS.uState] = texture(gl, UNITS.uState, 256, 1, stateBytes);
    const globe = program(gl, SCREEN, glsl.GLOBE_FRAGMENT);
    const cities = program(gl, glsl.CITY_VERTEX, glsl.CITY_FRAGMENT);
    for (const one of [globe, cities]) {
      one.use();
      one.set(UNITS);
    }

    const at = new Float32Array(CITIES.length * 4);
    const about = new Float32Array(CITIES.length * 3);
    CITIES.forEach((city, i) => {
      at.set([...city.at, heightAt(grid, city.lat, city.lng)], i * 4);
      about.set([shapeIndex.get(city.code) ?? 0, Math.min(10, Math.log2(1 + city.count)), Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1], i * 3);
    });
    const points = gl.createVertexArray()!;
    gl.bindVertexArray(points);
    for (const [name, values, parts] of [['aAt', at, 4], ['aData', about, 3]] as const) {
      const location = gl.getAttribLocation(cities.id, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, parts, gl.FLOAT, false, 0, 0);
    }
    // En pantallas densas el píxel ya es chico: con la mitad de muestras basta.
    const samples = Math.min(window.devicePixelRatio > 1.4 ? 2 : 4, gl.getParameter(gl.MAX_SAMPLES) as number);
    draw = { globe, cities, outlines: createOutlines(gl), mask: target(gl, UNITS.uMask, samples), lines: target(gl, UNITS.uLines, 0), points, textures };
    uploadMaps();
    uploadState();
  }

  /** Sube el relieve fino. Si no se puede, queda el globo sin él. */
  async function sharpen() {
    fineReady = false;
    if ((gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) < 8192) return;
    try {
      const heights = await loadHeights();
      if (!dead && draw) {
        draw.textures[UNITS.uHigh] = texture(gl, UNITS.uHigh, heights.width, heights.height, heights, { single: true, smooth: true });
        fineReady = true;
        onDirty();
      }
      heights.close();
    } catch (error) {
      console.warn('El globo queda sin el relieve fino:', error);
    }
  }

  const ready = theme()
    .then(() => {
      if (dead || !draw) return;
      onChange(true);
      void sharpen();
    })
    .catch((error) => {
      painted = undefined;
      console.error('No se pudo preparar el globo 3D:', error);
      if (!dead) onChange(false);
    });

  const lost = (e: Event) => {
    e.preventDefault();
    draw = undefined;
    onChange(false);
  };
  const restored = () => {
    if (!data) return;
    fine = 0;
    upload(data);
    onChange(true);
    void sharpen();
  };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);

  /** Lee los colores del tema y, si cambian, pinta de nuevo la tierra y el mar. */
  async function theme() {
    const css = getComputedStyle(host);
    const number = (name: string) => Number(css.getPropertyValue(name));
    const light = number('--globe-mode-light') > 0.5;
    const next: Tones = {
      light,
      low: hex(css, '--globe-land-low'),
      mid: hex(css, '--globe-land-mid'),
      high: hex(css, '--globe-land-high'),
      seaDeep: hex(css, '--globe-sea-deep'),
      seaLit: hex(css, '--globe-sea-lit'),
      shelf: hex(css, '--globe-shelf'),
    };
    const key = JSON.stringify(next);
    tones = key;
    if (painted?.key !== key) painted = { key, earth: build(next) };
    const built = await painted.earth;
    // Mientras se calculaba pudo cambiar el tema o desmontarse.
    if (dead || tones !== key) return;
    if (!draw) upload(built);
    else if (built !== data) {
      data = built;
      uploadMaps();
    }
    look = {
      uNight: next.seaDeep.map((v, i) => Math.min(1, v / Math.max(0.01, next.seaLit[i]))),
      uFill: light ? [0.86, 0.87, 0.9] : [0.46, 0.52, 0.64],
      uKey: light ? [1.1, 1.08, 1.04] : [1.12, 1.06, 0.98],
      uGraticule: hex(css, '--globe-graticule'),
      uSheen: hex(css, '--globe-sheen'),
      uStar: hex(css, '--globe-star'),
      uAtmos: hex(css, '--globe-atmos'),
      uAtmosWarm: hex(css, '--globe-atmos-warm'),
      uOutline: hex(css, '--globe-outline'),
      uPlaying: hex(css, '--globe-playing'),
      uShade: hex(css, '--globe-shade'),
      uHeat: hex(css, '--globe-light'),
      uBorder: hex(css, '--globe-border'),
      uBorderAlpha: light ? 0.55 : 0.3,
      uCity: hex(css, '--globe-city'),
      uCityLit: hex(css, '--globe-city-lit'),
      uGain: [number('--globe-gain-graticule'), number('--globe-gain-sheen'), number('--globe-gain-atmos'), number('--globe-gain-stars')],
      uLightMode: light ? 1 : 0,
      uRing: number('--globe-gain-ring'),
      uHalo: number('--globe-gain-halo'),
    };
    onDirty();
  }

  const ownerOf = (place?: string | null) => {
    const found = placeById(place);
    return found && !found.region ? shapeIndex.get(found.country) : undefined;
  };

  function countries({ lit, found, heat, hover, playing, quiet: hush }: Countries, instant: boolean) {
    goals.fill(0);
    for (const [code, value] of heat) {
      const i = shapeIndex.get(code);
      if (i !== undefined) goals[i * 4 + 1] = value;
    }
    const over = ownerOf(hover);
    if (over !== undefined) goals[over * 4 + 2] = 1;
    const heard = playing ? shapeIndex.get(playing) : undefined;
    if (heard !== undefined) goals[heard * 4 + 3] = 1;
    spot = [0, 0, 0, 2];
    focused = lit.size + found.size > 0;
    for (const id of found) {
      const i = shapeIndex.get(id);
      if (i !== undefined) goals[i * 4] = FOUND;
    }
    for (const id of lit) {
      const place = placeById(id);
      if (!place) continue;
      if (place.region) {
        spot = [...place.at, Math.cos(2.2 * RAD)];
        continue;
      }
      const i = shapeIndex.get(place.country);
      if (i === undefined) continue;
      goals[i * 4] = 1;
    }
    quiet = hush;
    if (instant) {
      stateData.set(goals);
      focus = focused ? 1 : 0;
      uploadState();
    }
  }

  /** Avanza las transiciones de los países. Devuelve si aún falta. */
  function settle(dt: number): boolean {
    let busy = false;
    for (let i = 0; i < stateData.length; i++) {
      const gap = goals[i] - stateData[i];
      if (!gap) continue;
      stateData[i] = Math.abs(gap) < 0.004 ? goals[i] : stateData[i] + gap * (1 - Math.exp(-dt / 110));
      busy = true;
    }
    if (busy) uploadState();
    const wanted = focused ? 1 : 0;
    if (focus !== wanted) {
      focus = Math.abs(wanted - focus) < 0.004 ? wanted : focus + (wanted - focus) * (1 - Math.exp(-dt / 160));
      busy = true;
    }
    if (fineReady && fine < 1) {
      fine = Math.min(1, fine + dt / 500);
      busy = true;
    }
    return busy;
  }

  /** Dibuja a la resolución de la pantalla qué es tierra, qué está marcado y por dónde van las líneas. */
  function chart(frame: Uniforms, radius: number, dpr: number, [w, h]: number[]) {
    const { outlines, mask, lines } = draw!;
    const { outlines: seen, borders } = outlines.aim(frame, radius);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    mask.open(canvas.width, canvas.height);
    outlines.fill(seen, [1, 1, 1, 1], [true, false, false, false]);
    // Los países con el mismo valor se rellenan juntos.
    for (const channel of [0, 1, 2]) {
      const same = new Map<number, Outline[]>();
      for (const outline of seen) {
        const value = stateBytes[(outline.shape + 1) * 4 + channel];
        if (value) same.set(value, [...(same.get(value) ?? []), outline]);
      }
      for (const [byte, group] of same) {
        const v = byte / 255;
        // Elegido, escuchado y señalado: verde, azul y alfa.
        outlines.fill(group, channel === 2 ? [0, 0, 0, v] : [v, v, v, 1], [false, channel === 0, channel === 1, channel === 2]);
      }
    }
    mask.close(w, h);
    lines.open(canvas.width, canvas.height);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    outlines.stroke([borders], Math.max(0.8, Math.min(1.1, radius / 900)) * dpr, [1, 0, 0, 1]);
    const marked = seen.filter((o) => stateData[(o.shape + 1) * 4] > 0.01 && stateData[(o.shape + 1) * 4 + 3] < 0.5);
    const soundOf = (o: Outline) => stateData[(o.shape + 1) * 4 + 3];
    const isChosen = (o: Outline) => stateData[(o.shape + 1) * 4] > FOUND + 0.02;
    const others = marked.filter((o) => !isChosen(o)).map((o) => o.line);
    const chosen = marked.filter(isChosen).map((o) => o.line);
    if (others.length) outlines.stroke(others, 1.1 * dpr, [0, focus * 0.5, 0, 1]);
    if (chosen.length) outlines.stroke(chosen, 1.6 * dpr, [0, focus, 0, 1]);
    // El país que suena. Por debajo de 0.4 el azul es la sombra; por encima, la línea (así lo lee el sombreador).
    // Al cambiar de canción, un borde se apaga mientras el otro se enciende.
    for (const shape of new Set(seen.filter((o) => soundOf(o) > 0.01).map((o) => o.shape))) {
      const parts = seen.filter((o) => o.shape === shape);
      const power = soundOf(parts[0]);
      const spans = worthTracing(parts, (o) => o.trace.radius, radius).map((o) => o.line);
      outlines.stroke(spans, SOUND_CASE * dpr, [0, 0, 0.4 * power, 1]);
      outlines.stroke(spans, SOUND_LINE * dpr, [0, 0, power, 1]);
    }
    gl.blendEquation(gl.FUNC_ADD);
    lines.close(w, h);
  }

  return {
    canvas,
    ready,
    theme: () => void theme().catch((error) => console.error('No se pudo cambiar el color del globo:', error)),
    countries,
    settle,
    set reveal(value: number) {
      reveal = value;
    },
    /** Cuánto ha crecido el relieve: de 0, la esfera lisa, a 1. */
    set rise(value: number) {
      rise = value;
    },
    /** Sube un lugar hasta donde está dibujado: sobre el relieve. */
    raise(at: Vec, radius: number): Vec {
      if (!data) return at;
      const { lat, lng } = toLatLng(at);
      const r = 1 + heightAt(data.grid, lat, lng) * reliefFor(radius) * rise;
      return [at[0] * r, at[1] * r, at[2] * r];
    },
    resize(width: number, height: number) {
      size = { width, height, dpr: Math.min(2, window.devicePixelRatio || 1) };
      canvas.width = Math.round(width * size.dpr);
      canvas.height = Math.round(height * size.dpr);
    },
    render({ camera, width, height, world, scale }: Frame) {
      if (!draw || !look.uCity) return;
      // Con menos resolución se pinta en la esquina del lienzo y se estira: sin volver a reservar memoria.
      if (scale !== scaled) {
        scaled = scale;
        canvas.style.transform = scale < 1 ? `scale(${1 / scale})` : '';
      }
      const dpr = size.dpr * scale;
      const { eye, right, up, back } = viewBasis(camera);
      // La lámpara va con la cámara, arriba a la izquierda: el relieve siempre se lee.
      const light = [0, 1, 2].map((i) => -0.6 * right[i] + 0.55 * up[i] + 0.58 * back[i]);
      const length = Math.hypot(...light);
      drift ??= { lng: camera.lng, lat: camera.lat, x: 0, y: 0 };
      drift = { lng: camera.lng, lat: camera.lat, x: drift.x + turn(camera.lng, drift.lng) * 2.2, y: drift.y + (camera.lat - drift.lat) * 2.2 };
      const viewport = [Math.round(width * dpr), Math.round(height * dpr)];
      const frame: Uniforms = {
        ...look,
        uEye: eye, uRight: right, uUp: up, uBack: back,
        uLight: light.map((v) => v / length),
        uCenter: [camera.x * dpr, (height - camera.y) * dpr],
        uSize: viewport,
        uFocal: camera.focal * dpr,
        uDpr: dpr,
        uExag: reliefFor(camera.radius) * rise,
        uFocus: focus,
        uHighOn: fine,
        uSpot: spot,
        uNear: Math.max(0, Math.min(1, (camera.radius / world - 1.2) / 3.5)),
        uDrift: [drift.x * dpr, drift.y * dpr],
        uReveal: reveal,
        uTiny: Math.max(0.3, Math.min(1, camera.radius / 550)),
        uQuiet: quiet ? 1 : 0,
      };
      chart(frame, camera.radius, dpr, viewport);
      gl.disable(gl.BLEND);
      draw.globe.use();
      draw.globe.set(frame);
      draw.outlines.screen();
      // En oscuro las luces se suman sin quemarse; en claro son puntos de tinta.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, look.uLightMode ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE_MINUS_SRC_COLOR);
      draw.cities.use();
      draw.cities.set(frame);
      gl.bindVertexArray(draw.points);
      gl.drawArrays(gl.POINTS, 0, CITIES.length);
    },
    dispose() {
      dead = true;
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      // Al soltar el contexto la gráfica libera todo lo suyo.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}

export type GlobeScene = ReturnType<typeof createScene>;
