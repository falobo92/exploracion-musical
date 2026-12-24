import { countryByCode } from '@/data/countries';
import { colorAt, soundColor } from '@/lib/soundColor';
import { dot, toLatLng, toVec, type Vec } from '@/lib/sphere';
import { initialsOf, sleeveInks } from '@/lib/sleevePrint';
import { detailFor, shapeOf, SHAPES } from '@/lib/worldGeometry';
import { drop, sheet } from './canvas';
import { font, widthIn, write, type Ctx, type Type } from './text';

/**
 * Con qué se dibujan las imágenes que se comparten: papel, tinta, vinilo y mapas. Los colores son fijos, y no
 * los del tema: la imagen se ve igual en cualquier pantalla.
 */

export const TAU = Math.PI * 2;
export const RAD = Math.PI / 180;
export const PAPER = '#0a0d10';
export const INK = '#f0f1ed';
export const INK_2 = '#b3babb';
export const SKY = '#8ec5ff';
export const AMBER = '#ffc46b';
export const ORANGE = '#ff7a45';

/** Azar reproducible: la misma imagen sale siempre igual. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export { drop, sheet };

export function disc(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
}
export function ring(c: Ctx, x: number, y: number, r: number, color: string, width: number): void {
  c.strokeStyle = color;
  c.lineWidth = width;
  disc(c, x, y, r);
  c.stroke();
}

/* ─────────────── Color ─────────────── */

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a: string, b: string, t: number): string => {
  const [p, q] = [channels(a), channels(b)];
  return toHex(p.map((v, i) => v + (q[i] - v) * t));
};
export const fade = (hex: string, alpha: number): string => `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
export const hue = (degrees: number, chroma = 0.13): string => colorAt(degrees * RAD, chroma, false).accent;

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

export interface Tones {
  /** El color de la carátula, a plena luz: faja, galleta, corona. */
  bright: string;
  pale: string;
  /** Lo que se escribe encima de `bright`. */
  ink: string;
  deep: string;
}
/** Una carátula en blanco y negro no tiene color que tomar: papel y tinta. */
const NEUTRAL: Tones = { bright: '#d9d4c8', pale: '#efece4', ink: '#1a1917', deep: '#3d3a35' };

/** Los tonos para un color de carátula, con la tinta siempre legible sobre el claro. */
export function tonesOf(r: number, g: number, b: number): Tones {
  const tint = `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  const [night, sun] = [soundColor(tint, false), soundColor(tint, true)];
  if (!night || !sun) return NEUTRAL;
  const top = Math.max(r, g, b) / 248;
  // En la imagen el color ocupa mucho: va más vivo que en los textos de la app.
  let bright = mix(night.accent, toHex([r / top, g / top, b / top]), 0.42);
  while (contrast(bright, night.ink) < 5) bright = mix(bright, '#ffffff', 0.08);
  return { bright, pale: night.strong, ink: night.ink, deep: sun.strong };
}
export function tonesFrom(cover: HTMLCanvasElement): Tones {
  const [small, c] = sheet(40, 40);
  c.drawImage(cover, 0, 0, 40, 40);
  const { data } = c.getImageData(0, 0, 40, 40);
  drop(small);
  let [r, g, b, weight] = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    // Cuenta más lo que más color tiene: un fondo gris no apaga el rojo del centro.
    const k = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
    r += data[i] * k;
    g += data[i + 1] * k;
    b += data[i + 2] * k;
    weight += k;
  }
  // Menos de 10 niveles de media es el ruido de una foto en blanco y negro.
  return weight < 1600 * 10 ? NEUTRAL : tonesOf(r / weight, g / weight, b / weight);
}

/* ─────────────── Marca ─────────────── */

/** El símbolo de la app (`Chrome.tsx`), con el agujero en el centro. */
export function logo(c: Ctx, x: number, y: number, size: number, ink: string, hole: string): void {
  c.save();
  c.translate(x, y);
  c.scale(size / 32, size / 32);
  c.rotate(-28 * RAD);
  c.fillStyle = ink;
  disc(c, 0, 0, 14.5);
  c.fill();
  c.strokeStyle = hole;
  c.lineWidth = 1.4;
  c.beginPath();
  c.ellipse(0, 0, 6, 14, 0, 0, TAU);
  c.stroke();
  c.beginPath();
  c.ellipse(0, 0, 13.9, 6.2, 0, 0, TAU);
  c.stroke();
  c.beginPath();
  c.moveTo(-14, 0);
  c.lineTo(14, 0);
  c.stroke();
  c.fillStyle = hole;
  disc(c, 0, 0, 4.4);
  c.fill();
  c.fillStyle = ink;
  disc(c, 0, 0, 1.45);
  c.fill();
  c.restore();
}
export function brand(c: Ctx, x: number, y: number, ink: string, hole: string, size = 30, align: 'left' | 'right' = 'left'): void {
  const type: Type = { size, weight: 600, w: 112, track: -0.01, color: ink };
  const mark = size * 1.4;
  const x0 = align === 'left' ? x : x - widthIn(c)('Atlas Sónico', type) - mark - size * 0.4;
  logo(c, x0 + mark / 2, y - size * 0.35, mark, ink, hole);
  write(c, 'Atlas Sónico', x0 + mark + size * 0.4, y, type);
}
export function flag(c: Ctx, image: HTMLImageElement, x: number, y: number, h: number): number {
  const w = (h * image.naturalWidth) / image.naturalHeight;
  c.save();
  c.beginPath();
  c.roundRect(x, y, w, h, h * 0.13);
  c.clip();
  c.drawImage(image, x, y, w, h);
  c.restore();
  c.strokeStyle = 'rgba(0,0,0,.25)';
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(x, y, w, h, h * 0.13);
  c.stroke();
  return w;
}

/* ─────────────── Tierra ─────────────── */

const frame = (lat: number, lng: number) => {
  const [sa, ca, sg, cg] = [Math.sin(lat * RAD), Math.cos(lat * RAD), Math.sin(lng * RAD), Math.cos(lng * RAD)];
  return { right: [-sg, cg, 0] as Vec, up: [-sa * cg, -sa * sg, ca] as Vec, front: [ca * cg, ca * sg, sa] as Vec };
};
type Project = (p: Vec) => { x: number; y: number; z: number };

/** Ortográfica: el globo visto de lejos. Lo de detrás se apoya en el borde. */
export function ortho(lat: number, lng: number, x: number, y: number, r: number): Project {
  const f = frame(lat, lng);
  return (p) => {
    let [u, v] = [dot(f.right, p), dot(f.up, p)];
    const z = dot(f.front, p);
    if (z < 0) {
      const m = Math.hypot(u, v) || 1;
      u /= m;
      v /= m;
    }
    return { x: x + u * r, y: y - v * r, z };
  };
}
/** Azimutal equidistante: desde el centro, distancias y rumbos verdaderos. `r` es media vuelta al mundo. */
export function azimuthal(lat: number, lng: number, x: number, y: number, r: number): (p: Vec) => { x: number; y: number; angle: number } {
  const f = frame(lat, lng);
  return (p) => {
    const [u, v] = [dot(f.right, p), dot(f.up, p)];
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(f.front, p))));
    const m = Math.hypot(u, v) || 1;
    return { x: x + (u / m) * (angle / Math.PI) * r, y: y - (v / m) * (angle / Math.PI) * r, angle };
  };
}

/** Un trazado por país, con el detalle que pide `radius`. */
export function lands(project: Project, radius: number): Array<{ code?: string; path: Path2D }> {
  return detailFor(radius).lands.map((rings, i) => {
    const path = new Path2D();
    for (const { points } of rings) {
      const line = [];
      for (let k = 0; k < points.length; k += 3) line.push(project([points[k], points[k + 1], points[k + 2]]));
      if (!line.some((p) => p.z > 0)) continue;
      line.forEach((p, k) => (k ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
      path.closePath();
    }
    return { code: SHAPES[i].code, path };
  });
}

/** Dónde está un país: el centro de su tierra principal o, si el mapa no lo trae, su punto conocido. */
export function centerOf(code?: string): { lat: number; lng: number } | undefined {
  const shape = shapeOf(code);
  if (shape) return toLatLng(shape.main.center);
  const country = countryByCode(code);
  return country && { lat: country.lat, lng: country.lng };
}

/**
 * La tierra en azimutal, píxel a píxel desde un plano: con trazados, un país que rodea las antípodas del
 * centro sale del revés.
 */
export function azimuthalLand(lat: number, lng: number, size: number, color: (code?: string) => string, border: string): HTMLCanvasElement {
  const [MW, MH] = [3072, 1536];
  const [plane, m] = sheet(MW, MH);
  for (const shape of SHAPES) {
    m.beginPath();
    for (const polygon of shape.polygons) for (const line of polygon) {
      // Se desenrolla la longitud: un contorno que cruza el antimeridiano no puede volver por todo el mapa.
      let turned = 0;
      const flat = line.map(([a, b], i) => {
        const step = i ? a - line[i - 1][0] : 0;
        if (step > 180) turned -= 360;
        else if (step < -180) turned += 360;
        return [a + turned, b];
      });
      const [first, last] = [flat[0], flat[flat.length - 1]];
      // La Antártida rodea el polo: se cierra por él.
      if (Math.abs(last[0] - first[0]) > 180) flat.push([last[0], -90], [first[0], -90]);
      for (const k of [-360, 0, 360]) {
        flat.forEach(([a, b], i) => m[i ? 'lineTo' : 'moveTo'](((a + k + 180) / 360) * MW, ((90 - b) / 180) * MH));
        m.closePath();
      }
    }
    m.fillStyle = color(shape.code);
    m.fill('evenodd');
    m.strokeStyle = border;
    m.lineWidth = 1.1;
    m.stroke();
  }
  const from = new Uint32Array(m.getImageData(0, 0, MW, MH).data.buffer);
  drop(plane);
  const n = Math.ceil(size);
  const [canvas, c] = sheet(n, n);
  const image = c.createImageData(n, n);
  const to = new Uint32Array(image.data.buffer);
  const { right, up, front } = frame(lat, lng);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n) * 2 - 1;
    const v = 1 - ((j + 0.5) / n) * 2;
    const q = Math.hypot(u, v);
    if (q > 1) continue;
    const s = q ? Math.sin(q * Math.PI) / q : 0;
    const z = Math.cos(q * Math.PI);
    const x = right[0] * u * s + up[0] * v * s + front[0] * z;
    const y = right[1] * u * s + up[1] * v * s + front[1] * z;
    const w = right[2] * u * s + up[2] * v * s + front[2] * z;
    const px = Math.min(MW - 1, ((Math.atan2(y, x) / TAU + 0.5) * MW) | 0);
    const py = Math.min(MH - 1, ((0.5 - Math.asin(Math.max(-1, Math.min(1, w))) / Math.PI) * MH) | 0);
    to[j * n + i] = from[py * MW + px];
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

export interface Silhouette {
  path: Path2D;
  /** Alto entre ancho: Chile pide otra composición que Turquía. */
  tall: number;
}
/** Bajo esto, el contorno que trae el mapa son cuatro trazos: ampliado no se parece a nada. */
const TOO_SMALL = 0.004;

/** La silueta de un país, encajada en una caja y sin sus islas lejanas. Nada, si no hay un contorno digno. */
export function silhouette(code: string | undefined, bx: number, by: number, bw: number, bh: number): Silhouette | undefined {
  const shape = shapeOf(code);
  if (!shape || shape.main.radius < TOO_SMALL) return undefined;
  const { lat, lng } = toLatLng(shape.main.center);
  const f = frame(lat, lng);
  const rings: Array<Array<[number, number]>> = [];
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  shape.polygons.forEach((polygon, i) => {
    if (Math.acos(Math.min(1, dot(shape.caps[i].center, shape.main.center))) > shape.main.radius * 1.05 + 0.002) return;
    for (const line of polygon) {
      rings.push(line.map(([a, b]) => {
        const p = toVec(b, a);
        const [x, y] = [dot(f.right, p), -dot(f.up, p)];
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
        return [x, y];
      }));
    }
  });
  if (!rings.length) return undefined;
  const k = Math.min(bw / (x1 - x0), bh / (y1 - y0));
  const ox = bx + (bw - (x1 - x0) * k) / 2 - x0 * k;
  const oy = by + (bh - (y1 - y0) * k) / 2 - y0 * k;
  const path = new Path2D();
  for (const line of rings) {
    line.forEach(([x, y], i) => (i ? path.lineTo(ox + x * k, oy + y * k) : path.moveTo(ox + x * k, oy + y * k)));
    path.closePath();
  }
  return { path, tall: (y1 - y0) / (x1 - x0) };
}

/** El planeta con un país encendido. Sin país, se ve el Atlántico y nada se enciende. */
export function globe(c: Ctx, x: number, y: number, r: number, code: string | undefined, look: { sea: [string, string]; land: string; lit: string; edge: string; shade: number; off?: [lat: number, lng: number] }): void {
  const home = centerOf(code);
  const at = home ? { lat: Math.max(-70, Math.min(70, home.lat + (look.off?.[0] ?? 0))), lng: home.lng + (look.off?.[1] ?? 0) } : { lat: 8, lng: -38 };
  const project = ortho(at.lat, at.lng, x, y, r);
  const sea = c.createRadialGradient(x - r * 0.35, y - r * 0.45, 0, x, y, r * 1.1);
  sea.addColorStop(0, look.sea[0]);
  sea.addColorStop(1, look.sea[1]);
  c.fillStyle = sea;
  disc(c, x, y, r);
  c.fill();
  c.save();
  disc(c, x, y, r);
  c.clip();
  let lit: Path2D | undefined;
  for (const land of lands(project, r)) {
    if (code && land.code === code) {
      lit = land.path;
      continue;
    }
    c.fillStyle = look.land;
    c.fill(land.path, 'evenodd');
    c.strokeStyle = look.sea[1];
    c.lineWidth = Math.max(0.6, r / 420);
    c.stroke(land.path);
  }
  const night = c.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.3, x, y, r * 1.02);
  night.addColorStop(0, 'rgba(3,6,9,0)');
  night.addColorStop(1, `rgba(3,6,9,${look.shade})`);
  c.fillStyle = night;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  if (lit) {
    c.save();
    c.shadowColor = look.lit;
    c.shadowBlur = r * 0.12;
    c.fillStyle = look.lit;
    c.fill(lit, 'evenodd');
    c.restore();
    c.strokeStyle = look.edge;
    c.lineWidth = Math.max(1.2, r / 220);
    c.stroke(lit);
  }
  // Un país que a esta escala es un punto necesita que se lo señale.
  if (home && (shapeOf(code)?.main.radius ?? 0) * r < 9) {
    const p = project(toVec(home.lat, home.lng));
    c.fillStyle = look.lit;
    disc(c, p.x, p.y, Math.max(3, r * 0.025));
    c.fill();
    ring(c, p.x, p.y, Math.max(8, r * 0.075), look.lit, Math.max(2, r * 0.014));
  }
  c.restore();
}

/* ─────────────── Materia ─────────────── */

let grainTile: HTMLCanvasElement | undefined;
/** El grano del papel. Sin él, un color plano grande se ve de plástico. */
export function grain(c: Ctx, x: number, y: number, w: number, h: number, alpha: number, mode: GlobalCompositeOperation = 'overlay'): void {
  if (!grainTile) {
    const [tile, g] = sheet(300, 300);
    const image = g.createImageData(300, 300);
    const r = rng(7);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 128 + (r() + r() + r() - 1.5) * 120;
      image.data[i + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    grainTile = tile;
  }
  c.save();
  c.globalAlpha = alpha;
  c.globalCompositeOperation = mode;
  c.fillStyle = c.createPattern(grainTile, 'repeat')!;
  c.fillRect(x, y, w, h);
  c.restore();
}

export function shadow(c: Ctx, blur: number, y: number, alpha: number, draw: () => void): void {
  c.save();
  c.shadowColor = `rgba(0,0,0,${alpha})`;
  c.shadowBlur = blur;
  c.shadowOffsetY = y;
  draw();
  c.restore();
}

/** Los abanicos de luz que un disco devuelve al girar. */
export function sheen(c: Ctx, r: number, turn: number, tint: string, strength = 1): void {
  const light = c.createConicGradient(turn, 0, 0);
  for (const [at, w, a] of [[0.12, 0.09, 0.34], [0.27, 0.04, 0.1], [0.62, 0.09, 0.3], [0.78, 0.05, 0.1]]) {
    for (const [offset, k] of [[-1, 0], [-0.35, 0.3], [0, 1], [0.35, 0.3], [1, 0]]) {
      light.addColorStop(Math.max(0, Math.min(1, at + w * offset)), fade(tint, Math.min(1, a * k * strength)));
    }
  }
  c.save();
  c.globalCompositeOperation = 'screen';
  c.fillStyle = light;
  disc(c, 0, 0, r);
  c.fill();
  c.restore();
}
export function spindle(c: Ctx, x: number, y: number, r: number, color = '#050608'): void {
  c.fillStyle = color;
  disc(c, x, y, r);
  c.fill();
  const line = Math.max(1, r * 0.16);
  ring(c, x, y, r, 'rgba(0,0,0,.45)', line);
  c.strokeStyle = 'rgba(255,255,255,.4)';
  c.beginPath();
  c.arc(x, y, r + line, 0.3, 2.2);
  c.stroke();
}

interface Vinyl {
  /** Dibuja la galleta, centrada en el origen. */
  label?: (c: Ctx, r: number) => void;
  labelR?: number;
  tint?: string;
  turn?: number;
  shine?: number;
  /** Las separaciones entre canciones, en partes del radio. */
  gaps?: number[];
  hole?: string;
}
/** Un vinilo: surcos, separaciones entre canciones, luz, galleta y agujero. */
export function vinyl(c: Ctx, x: number, y: number, r: number, { label, labelR = 0.335, tint = '#dfe8f0', turn = -0.9, shine = 1, gaps = [0.47, 0.6, 0.71, 0.84], hole }: Vinyl): void {
  const lr = labelR * r;
  c.save();
  c.translate(x, y);
  const body = c.createRadialGradient(0, 0, lr, 0, 0, r);
  body.addColorStop(0, '#0b0c0e');
  body.addColorStop(0.5, '#101215');
  body.addColorStop(1, '#08090b');
  c.fillStyle = body;
  disc(c, 0, 0, r);
  c.fill();
  c.save();
  disc(c, 0, 0, r);
  c.clip();
  const random = rng(11);
  const step = Math.max(1.5, r / 260);
  for (let q = lr * 1.12; q < r * 0.975; q += step) ring(c, 0, 0, q, `rgba(255,255,255,${0.018 + random() * 0.045})`, step * 0.5);
  for (const gap of gaps) {
    ring(c, 0, 0, r * gap, 'rgba(0,0,0,.55)', r * 0.007);
    ring(c, 0, 0, r * (gap + 0.005), 'rgba(255,255,255,.06)', 1);
  }
  sheen(c, r, turn, tint, shine);
  c.restore();
  ring(c, 0, 0, r - 1, 'rgba(255,255,255,.16)', Math.max(1, r / 300));
  ring(c, 0, 0, r * 0.985, 'rgba(255,255,255,.05)', r * 0.012);
  if (label) {
    c.save();
    disc(c, 0, 0, lr);
    c.clip();
    label(c, lr);
    c.restore();
    ring(c, 0, 0, lr, 'rgba(0,0,0,.5)', Math.max(1, r / 200));
    spindle(c, 0, 0, r * 0.024, hole);
  }
  c.restore();
}

/* ─────────────── Carátulas ─────────────── */

/** La carátula en cuadrado. Los fotogramas 4:3 de vídeo traen franjas negras: se toma el centro de su 16:9. */
export function squared(image: HTMLImageElement): HTMLCanvasElement {
  const [w, h] = [image.naturalWidth, image.naturalHeight];
  const side = Math.min(w, h, /\/(?:hq|sd)default\./.test(image.src) ? (w * 9) / 16 : Infinity);
  const size = Math.min(1400, Math.round(side));
  const [canvas, c] = sheet(size, size);
  c.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  return canvas;
}
/** Sin carátula, la funda la dibuja la app: el país hecho de surcos o, sin país, sus iniciales. */
export function printedSleeve(artist: string, key: string, code?: string): HTMLCanvasElement {
  const n = 1080;
  const { seed, ink, accent } = sleeveInks(key);
  const [canvas, c] = sheet(n, n);
  c.fillStyle = ink;
  c.fillRect(0, 0, n, n);
  const [x, y] = [n * (0.62 + (seed % 29) / 100), n * (0.58 + (seed % 23) / 100)];
  const shape = silhouette(code, n * 0.14, n * 0.12, n * 0.72, n * 0.76);
  for (let r = 40; r < n * 1.3; r += 34) ring(c, x, y, r, fade(accent, shape ? 0.3 : 0.85), 9);
  if (shape) {
    c.fillStyle = accent;
    c.fill(shape.path, 'evenodd');
    c.save();
    c.clip(shape.path, 'evenodd');
    for (let r = 40; r < n * 1.3; r += 34) ring(c, x, y, r, ink, 9);
    c.restore();
  } else {
    const type: Type = { size: 290, weight: 650, color: '#fffbef' };
    font(c, type);
    c.strokeStyle = ink;
    c.lineWidth = 42;
    c.lineJoin = 'round';
    c.strokeText(initialsOf(artist), 90, 320);
    write(c, initialsOf(artist), 90, 320, type);
  }
  return canvas;
}
export function square(c: Ctx, cover: HTMLCanvasElement, x: number, y: number, size: number): void {
  c.drawImage(cover, x, y, size, size);
  c.save();
  c.beginPath();
  c.rect(x, y, size, size);
  c.clip();
  grain(c, x, y, size, size, 0.12);
  c.restore();
}
/** Una funda de cartón: sombra de contacto, sombra larga y filo de luz. */
export function sleeve(c: Ctx, cover: HTMLCanvasElement, x: number, y: number, size: number, dark = 0.7): void {
  c.fillStyle = '#0b0c0d';
  shadow(c, size * 0.13, size * 0.06, dark, () => c.fillRect(x, y, size, size));
  shadow(c, 10, 3, 0.5, () => c.fillRect(x, y, size, size));
  square(c, cover, x, y, size);
  c.strokeStyle = 'rgba(255,255,255,.2)';
  c.lineWidth = 1.5;
  c.strokeRect(x + 0.75, y + 0.75, size - 1.5, size - 1.5);
}
