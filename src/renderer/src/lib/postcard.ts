import type { Track } from '@shared/types';
import { cityName } from '@shared/cities';
import { countryByCode } from '@/data/countries';
import { coverSources, isMissingFrame, needsDiscArt } from './cover';
import { discArt } from './discArt';
import { axesOf, project, radiusForDisc, type Axes, type Camera } from './globe';
import { detailFor, shapeOf, SHAPES, toLatLng, toVec, type Trace, type Vec } from './worldGeometry';
import { widthOfName } from './nameWidth';

/**
 * La postal de una canción: el planeta de noche con su país encendido, la carátula y tres líneas. Se dibuja
 * entera aquí, en un canvas, y es la misma en todas partes: por eso sus colores son los del tema oscuro,
 * fijos, y no los de la pantalla de quien la comparte.
 */

export type PostcardFormat = '4:5' | '9:16';
export const POSTCARD_SIZE: Record<PostcardFormat, { width: number; height: number }> = {
  '4:5': { width: 1080, height: 1350 },
  '9:16': { width: 1080, height: 1920 },
};

export interface PostcardText {
  title: string;
  artist: string;
  /** «Lusaka, Zambia, 1975»: solo lo que consta. */
  place: string;
}

/** Lo dudoso no se imprime: un país sin confirmar, una ciudad que dijo la IA o un año estimado. */
export function postcardText(track: Track, countryCode?: string): PostcardText {
  const country = countryByCode(countryCode)?.name;
  const city = country && track.aboutSource !== 'ai' ? cityName(track.city) : undefined;
  const year = track.estimatedYear ? undefined : track.year?.match(/^\d{4}/)?.[0];
  return { title: track.title.trim(), artist: track.artist.trim(), place: [city !== country && city, country, year].filter(Boolean).join(', ') };
}

export function postcardFilename(track: Pick<Track, 'artist' | 'title'>, format: PostcardFormat): string {
  const slug = `${track.artist} ${track.title}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80);
  return `${slug || 'atlas-sonico'}-${format.replace(':', 'x')}.png`;
}

/* ─────────────── Maquetación ─────────────── */

export interface TextStyle {
  size: number;
  weight: number;
  /** Ancho de Archivo, en los nombres que admite el canvas. */
  stretch: CanvasFontStretch;
}
export type Measure = (text: string, style: TextStyle) => number;

export interface TextBlock {
  lines: string[];
  style: TextStyle;
  x: number;
  /** Línea base de cada renglón. */
  baselines: number[];
}

export interface PostcardLayout {
  width: number;
  height: number;
  margin: number;
  globe: { x: number; y: number; r: number };
  cover?: { x: number; y: number; size: number };
  brand: TextBlock;
  title: TextBlock;
  artist: TextBlock;
  place: TextBlock;
}

/** Como en la app: un nombre largo se angosta antes de achicarse. */
function stretchFor(name: string): CanvasFontStretch {
  const width = widthOfName(name);
  return width >= 112 ? 'semi-expanded' : width >= 94 ? 'normal' : width >= 82 ? 'semi-condensed' : 'condensed';
}

/** Recorta por el final, con puntos suspensivos, hasta que quepa. */
function clip(text: string, style: TextStyle, width: number, measure: Measure): string {
  if (measure(text, style) <= width) return text;
  const letters = [...text];
  while (letters.length && measure(`${letters.join('').trimEnd()}…`, style) > width) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** Parte en renglones por palabras; una palabra más ancha que el renglón se corta donde llegue. */
export function wrapLines(text: string, style: TextStyle, width: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined, style) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    while (measure(word, style) > width && [...word].length > 1) {
      const letters = [...word];
      let n = letters.length - 1;
      while (n > 1 && measure(letters.slice(0, n).join(''), style) > width) n--;
      lines.push(letters.slice(0, n).join(''));
      word = letters.slice(n).join('');
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

const TITLE_SIZES = [96, 82, 70, 60];

/** El mayor cuerpo con el que el título cabe en dos renglones; si ni el menor alcanza, tres y puntos. */
function fitTitle(title: string, width: number, measure: Measure): { lines: string[]; style: TextStyle } {
  const styles = TITLE_SIZES.map((size): TextStyle => ({ size, weight: 580, stretch: stretchFor(title) }));
  for (const style of styles) {
    const lines = wrapLines(title, style, width, measure);
    // Un título corto en dos renglones grandes se lee peor que en uno algo menor.
    if (lines.length <= (title.length <= 18 && style.size > 70 ? 1 : 2)) return { lines, style };
  }
  const style = styles[styles.length - 1];
  const lines = wrapLines(title, style, width, measure);
  if (lines.length <= 3) return { lines, style };
  return { lines: [...lines.slice(0, 2), clip(lines.slice(2).join(' '), style, width, measure)], style };
}

/** `reach` es el radio del país en radianes: el hueco que hay que dejarle sobre la carátula. */
export function layoutPostcard(format: PostcardFormat, text: PostcardText, hasCover: boolean, measure: Measure, reach = 0): PostcardLayout {
  const { width, height } = POSTCARD_SIZE[format];
  const story = format === '9:16';
  const margin = 80;
  const room = width - margin * 2;
  // En historias, la interfaz de la red tapa arriba y abajo.
  const [top, bottom] = story ? [180, height - 190] : [margin, height - 76];

  const artistStyle: TextStyle = { size: 45, weight: 450, stretch: 'normal' };
  const placeStyle: TextStyle = { size: 34, weight: 420, stretch: 'normal' };
  const placeAt = bottom;
  const artistAt = text.place ? placeAt - 64 : placeAt;
  const { lines, style } = fitTitle(text.title, room, measure);
  const lead = Math.round(style.size * 1.04);
  const titleEnd = artistAt - 72;
  const baselines = lines.map((_, i) => titleEnd - (lines.length - 1 - i) * lead);
  const textTop = baselines[0] - Math.round(style.size * 0.82);

  const one = (line: string, s: TextStyle, y: number): TextBlock => ({ lines: line ? [clip(line, s, room, measure)] : [], style: s, x: margin, baselines: line ? [y] : [] });
  const blocks = {
    brand: one('Atlas Sónico', { size: 27, weight: 600, stretch: 'semi-expanded' }, top + 22),
    title: { lines, style, x: margin, baselines },
    artist: one(text.artist, artistStyle, artistAt),
    place: one(text.place, placeStyle, placeAt),
  };

  if (!hasCover) {
    // Sin carátula, el planeta ocupa su sitio: centrado entre la marca y el título.
    const free = textTop - top;
    const r = Math.min(story ? 620 : 500, Math.round(free * 0.47));
    return { width, height, margin, ...blocks, globe: { x: width / 2, y: Math.round(top + free * 0.52), r } };
  }
  const coverEnd = textTop - 52;
  const size = Math.round(Math.min(story ? room : 660, coverEnd - (story ? 620 : 340)));
  const cover = { x: margin, y: coverEnd - size, size };
  // El planeta asoma detrás, arriba a la derecha. Cuanto más grande el país, más sube; en 4:5 también se achica si no cabe.
  let r = story ? 500 : 450;
  const sinReach = Math.sin(Math.min(reach, Math.PI / 2));
  const minY = story ? 340 : 170;
  let clear = Math.max(80, r * sinReach + 36);
  if (!story && cover.y - clear < minY && sinReach > 0) {
    // Mantiene el borde del país sobre la carátula cuando un título de 3 líneas deja menos aire arriba.
    r = Math.max(260, Math.floor((cover.y - minY - 36) / sinReach));
    clear = Math.max(80, r * sinReach + 36);
  }
  const center = { x: story ? 650 : 750, y: Math.round(Math.max(minY, Math.min(cover.y - clear, story ? 530 : 350))) };
  return { width, height, margin, ...blocks, cover, globe: { ...center, r } };
}

/* ─────────────── El planeta ─────────────── */

const INK = '#f0f1ed';
const INK_2 = '#b3babb';
const PAPER = '#0a0d10';
const PLACE = '#8ec5ff';
const FAMILY = '"Archivo Variable", Archivo, system-ui, sans-serif';

export interface Light {
  at: Vec;
  weight: number;
}

/** Las luces del atlas («Ciudad|PE|lat×100|lng×100|peso» por línea). */
export function parseLights(data: string): Light[] {
  return data.split('\n').flatMap((line) => {
    const [, , lat, lng, weight] = line.split('|');
    return weight ? [{ at: toVec(Number(lat) / 100, Number(lng) / 100), weight: Number(weight) }] : [];
  });
}

function cameraFor({ x, y, r }: PostcardLayout['globe'], at: { lat: number; lng: number }): Camera {
  const focal = r * 7;
  // Lejos y sin inclinar: el disco mide exactamente `r`.
  return { ...at, x, y, tilt: 0, radius: radiusForDisc(r, focal), focal };
}

/** Añade un contorno al trazado. Lo que queda tras el horizonte se apoya en el borde del disco. */
function addRing(path: Path2D, camera: Camera, axes: Axes, trace: Trace): void {
  const { front } = axes;
  const horizon = 1 / (1 + axes.d);
  const rim = Math.sqrt(1 - horizon * horizon);
  const { points } = trace;
  for (let i = 0; i < points.length; i += 3) {
    let point: Vec = [points[i], points[i + 1], points[i + 2]];
    const facing = point[0] * front[0] + point[1] * front[1] + point[2] * front[2];
    if (facing < horizon) {
      const side = point.map((v, k) => v - facing * front[k]) as Vec;
      const length = Math.hypot(...side) || 1;
      point = side.map((v, k) => horizon * front[k] + (rim * v) / length) as Vec;
    }
    const { x, y } = project(camera, axes, point);
    if (i) path.lineTo(x, y);
    else path.moveTo(x, y);
  }
  path.closePath();
}

const seen = (axes: Axes, trace: Trace) => Math.acos(Math.max(-1, Math.min(1, trace.center[0] * axes.front[0] + trace.center[1] * axes.front[1] + trace.center[2] * axes.front[2]))) - trace.radius < Math.acos(1 / (1 + axes.d));

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function drawGlobe(ctx: CanvasRenderingContext2D, globe: PostcardLayout['globe'], countryCode: string | undefined, lights: Light[]): void {
  const { x, y, r } = globe;
  const shape = shapeOf(countryCode);
  const country = countryByCode(countryCode);
  const at = shape ? toLatLng(shape.main.center) : country ? { lat: country.lat, lng: country.lng } : { lat: 8, lng: -38 };
  const camera = cameraFor(globe, at);
  const axes = axesOf(camera);

  // La atmósfera: un halo que se apaga enseguida.
  const halo = ctx.createRadialGradient(x, y, r * 0.98, x, y, r * 1.14);
  halo.addColorStop(0, 'rgba(142,197,255,0.20)');
  halo.addColorStop(0.3, 'rgba(142,197,255,0.07)');
  halo.addColorStop(1, 'rgba(142,197,255,0)');
  ctx.fillStyle = halo;
  disc(ctx, x, y, r * 1.14);
  ctx.fill();

  ctx.save();
  disc(ctx, x, y, r);
  ctx.clip();

  const sea = ctx.createRadialGradient(x - r * 0.35, y - r * 0.45, 0, x, y, r * 1.15);
  sea.addColorStop(0, '#182834');
  sea.addColorStop(0.6, '#101b24');
  sea.addColorStop(1, '#080e13');
  ctx.fillStyle = sea;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);

  const detail = detailFor(camera.radius);
  const land = ctx.createRadialGradient(x - r * 0.35, y - r * 0.45, 0, x, y, r * 1.1);
  land.addColorStop(0, '#34424b');
  land.addColorStop(1, '#1d272e');
  let lit: Path2D | undefined;
  detail.lands.forEach((rings, i) => {
    const path = new Path2D();
    for (const ring of rings) if (seen(axes, ring)) addRing(path, camera, axes, ring);
    if (SHAPES[i] === shape) {
      lit = path;
      return;
    }
    ctx.fillStyle = land;
    ctx.fill(path, 'evenodd');
    ctx.strokeStyle = 'rgba(214,232,240,0.13)';
    ctx.lineWidth = 1;
    ctx.stroke(path);
  });

  if (lit) {
    ctx.fillStyle = '#5d7d98';
    ctx.fill(lit, 'evenodd');
  }

  // Las ciudades de noche.
  ctx.fillStyle = '#ffc46b';
  const heaviest = lights.reduce((most, l) => Math.max(most, l.weight), 1);
  for (const light of lights) {
    const p = project(camera, axes, light.at);
    if (p.depth <= 0.02) continue;
    const share = Math.sqrt(light.weight / heaviest);
    ctx.globalAlpha = Math.min(0.8, (0.14 + share) * Math.sqrt(p.depth));
    disc(ctx, p.x, p.y, 0.8 + share * 1.7);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // El volumen: la noche se come el borde.
  const night = ctx.createRadialGradient(x - r * 0.24, y - r * 0.3, r * 0.25, x, y, r * 1.04);
  night.addColorStop(0, 'rgba(3,6,9,0)');
  night.addColorStop(0.72, 'rgba(3,6,9,0.30)');
  night.addColorStop(1, 'rgba(3,6,9,0.82)');
  ctx.fillStyle = night;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);

  if (lit) {
    ctx.strokeStyle = PLACE;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.stroke(lit);
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(142,197,255,0.30)';
  ctx.lineWidth = 1.5;
  disc(ctx, x, y, r - 0.5);
  ctx.stroke();

  // Un país que a esta escala es un punto necesita que se lo señale.
  if (country && (!shape || camera.radius * shape.main.radius < 14)) {
    const p = project(camera, axes, toVec(at.lat, at.lng));
    ctx.strokeStyle = PLACE;
    ctx.lineWidth = 2;
    disc(ctx, p.x, p.y, 22);
    ctx.stroke();
  }
}

/* ─────────────── El dibujo ─────────────── */

function setStyle(ctx: CanvasRenderingContext2D, { size, weight, stretch }: TextStyle): void {
  ctx.font = `${weight} ${size}px ${FAMILY}`;
  ctx.fontStretch = stretch;
  // Interletrado de los nombres grandes de la app.
  ctx.letterSpacing = `${size >= 50 ? -(size * 0.026).toFixed(2) : 0}px`;
}

function write(ctx: CanvasRenderingContext2D, block: TextBlock, color: string): void {
  setStyle(ctx, block.style);
  ctx.fillStyle = color;
  block.lines.forEach((line, i) => ctx.fillText(line, block.x, block.baselines[i]));
}

export interface PostcardScene {
  countryCode?: string;
  cover?: HTMLImageElement | null;
  lights?: Light[];
}

export function drawPostcard(ctx: CanvasRenderingContext2D, layout: PostcardLayout, { countryCode, cover, lights = [] }: PostcardScene): void {
  const { width, height } = layout;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  drawGlobe(ctx, layout.globe, countryCode, lights);

  // El texto se lee siempre sobre fondo liso, aunque el planeta llegue hasta él.
  const from = layout.title.baselines[0] - layout.title.style.size * 2.2;
  const shade = ctx.createLinearGradient(0, from, 0, from + layout.title.style.size * 1.5);
  shade.addColorStop(0, 'rgba(10,13,16,0)');
  shade.addColorStop(1, PAPER);
  ctx.fillStyle = shade;
  ctx.fillRect(0, from, width, height - from);

  // Y la marca: en historias el planeta llega hasta ella.
  const [bx, by] = [layout.brand.x + 90, layout.brand.baselines[0] - 9];
  const corner = ctx.createRadialGradient(bx, by, 40, bx, by, 300);
  corner.addColorStop(0, 'rgba(10,13,16,0.82)');
  corner.addColorStop(1, 'rgba(10,13,16,0)');
  ctx.fillStyle = corner;
  ctx.fillRect(0, 0, bx + 300, by + 300);

  if (layout.cover && cover) {
    const { x, y, size } = layout.cover;
    // Los fotogramas 4:3 traen franjas negras arriba y abajo: se toma el cuadrado del centro de su 16:9.
    const side = Math.min(cover.naturalWidth, cover.naturalHeight, /\/(?:hq|sd)default\./.test(cover.src) ? (cover.naturalWidth * 9) / 16 : Infinity);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 90;
    ctx.shadowOffsetY = 34;
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.roundRect(x, y, size, size, 10);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cover, (cover.naturalWidth - side) / 2, (cover.naturalHeight - side) / 2, side, side, x, y, size, size);
    ctx.restore();
    // Un filo de luz: una carátula negra no se pierde en el fondo.
    ctx.strokeStyle = 'rgba(214,232,240,0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x + 0.75, y + 0.75, size - 1.5, size - 1.5, 9);
    ctx.stroke();
  }

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  write(ctx, layout.brand, INK_2);
  write(ctx, layout.title, INK);
  write(ctx, layout.artist, INK);
  write(ctx, layout.place, INK_2);
}

/** Bajo esto, ampliada a media postal, se ve borrosa: mejor la postal sin carátula. */
const SHARP = 300;

function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    if (signal?.aborted) return done(null);
    const image = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(late);
      signal?.removeEventListener('abort', onAbort);
      image.onload = null;
      image.onerror = null;
      if (!result) image.src = '';
      done(result);
    };
    const onAbort = () => finish(null);
    // Sin permiso de la otra casa no carga: un canvas contaminado no se podría exportar.
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    // Una imagen que no contesta no puede dejar la postal esperando.
    const late = setTimeout(() => finish(null), 7000);
    signal?.addEventListener('abort', onAbort, { once: true });
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

export async function loadCover(track: Track): Promise<HTMLImageElement | null> {
  const art = needsDiscArt(track.thumbnail) ? await discArt(track) : null;
  const urls = [...new Set([...(art ? coverSources(art, undefined, 1080) : []), ...coverSources(track.thumbnail, track.videoId, 1080)])];
  if (!urls.length) return null;
  const controller = new AbortController();
  const candidate = async (url: string): Promise<HTMLImageElement> => {
    const image = await loadImage(url, controller.signal);
    if (!image || isMissingFrame(url, image.naturalWidth, image.naturalHeight)) throw new Error('sin imagen');
    const side = /\/(?:hq|sd)default\./.test(url) ? (image.naturalWidth * 9) / 16 : Math.min(image.naturalWidth, image.naturalHeight);
    if (side < SHARP) throw new Error('baja resolución');
    return image;
  };
  // Se piden a la vez, pero manda el orden de la lista (de mejor a peor) y no la que llegue antes.
  const loading = urls.map((url) => candidate(url).catch(() => null));
  try {
    for (const next of loading) {
      const image = await next;
      if (image) return image;
    }
    return null;
  } finally {
    // Cancela las candidatas pendientes limpiando `image.src`.
    controller.abort();
  }
}

/** La postal como PNG. La carátula ya viene cargada: así cambiar de formato no la vuelve a pedir. */
export async function renderPostcard(track: Track, format: PostcardFormat, scene: PostcardScene): Promise<Blob> {
  const text = postcardText(track, scene.countryCode);
  // Medir antes de que llegue la letra daría cortes de otra fuente. El texto elige qué alfabetos cargar.
  const all = `Atlas Sónico ${text.title} ${text.artist} ${text.place}…`;
  await Promise.all([450, 580, 600].map((weight) => document.fonts.load(`${weight} 40px "Archivo Variable"`, all))).catch(() => {});
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, POSTCARD_SIZE[format]);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No pude preparar la imagen.');
  const measure: Measure = (value, style) => {
    setStyle(ctx, style);
    return ctx.measureText(value).width;
  };
  drawPostcard(ctx, layoutPostcard(format, text, Boolean(scene.cover), measure, shapeOf(scene.countryCode)?.main.radius), scene);
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('No pude preparar la imagen.'))), 'image/png'));
}
