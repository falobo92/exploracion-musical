import { qrMatrix } from '@shared/qr';
import type { PictureFormat, SongStyle } from './styles';
import { PICTURE_SIZE } from './styles';
import { brand, disc, drop, fade, flag, globe, grain, INK, INK_2, logo, mix, PAPER, printedSleeve, ring, rng, shadow, sheen, sheet, silhouette, sleeve, spindle, square, squared, TAU, tonesFrom, vinyl, type Tones } from './kit';
import { drawLabelFace, labelGrain, LABEL_R, line } from './label';
import { arcWithin, bigTitle, oneLine, widthIn, write, type Ctx, type Type } from './text';

/** Una canción, lista para imprimir: solo trae lo que consta. */
export interface SongPrint {
  title: string;
  artist: string;
  city?: string;
  country?: string;
  /** El país, si está confirmado. */
  code?: string;
  year?: string;
  style?: string;
  /** «4:17». */
  length?: string;
  /** Adónde lleva el código QR. */
  link: string;
  /** De la que sale la funda propia: la misma canción, siempre la misma funda. */
  key: string;
}
interface Scene extends SongPrint {
  /** «Adís Abeba, Etiopía, 1972». */
  place: string;
  cover: HTMLCanvasElement;
  flag: HTMLImageElement | null;
  tones: Tones;
}
type Draw = (c: Ctx, W: number, H: number, story: boolean, song: Scene) => void;

/** La bandera y, al lado, el lugar. Sin país no hay bandera; sin nada, no hay línea. */
function placeLine(c: Ctx, image: HTMLImageElement | null, text: string, x: number, y: number, type: Type, room: number): void {
  const height = type.size * 1.12;
  const width = image && text ? flag(c, image, x, y - type.size * 0.88, height) + type.size * 0.5 : 0;
  line(c, text, x + width, y, type, room - width, 0.7);
}
const lit = (c: Ctx, W: number, H: number, strong: number, dark: number) => {
  const light = c.createRadialGradient(W * 0.28, H * 0.05, 0, W * 0.4, H * 0.35, H);
  light.addColorStop(0, `rgba(255,255,255,${strong})`);
  light.addColorStop(0.5, 'rgba(0,0,0,0)');
  light.addColorStop(1, `rgba(0,0,0,${dark})`);
  c.fillStyle = light;
  c.fillRect(0, 0, W, H);
};

/* ─────────────── Funda ─────────────── */

/** La funda, con el vinilo a medio sacar. */
const drawSleeve: Draw = (c, W, H, story, song) => {
  const t = song.tones;
  const bg = mix(t.deep, '#000000', 0.3);
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  lit(c, W, H, 0.13, 0.45);
  const [size, x, y] = [610, 64, story ? 500 : 190];
  const r = size * 0.472;
  const [cx, cy] = [x + size + 64, y + size / 2];
  c.fillStyle = '#000';
  shadow(c, 70, 30, 0.7, () => {
    disc(c, cx, cy, r);
    c.fill();
  });
  vinyl(c, cx, cy, r, {
    tint: mix(t.pale, '#ffffff', 0.5),
    turn: -1.1,
    hole: mix(bg, '#000000', 0.35),
    label: (k, q) => {
      k.fillStyle = t.bright;
      k.fillRect(-q, -q, q * 2, q * 2);
      ring(k, 0, 0, q * 0.92, fade(t.ink, 0.6), 1.2);
      logo(k, q * 0.55, 0, q * 0.42, t.ink, t.bright);
      // Solo la mitad que asoma de la funda.
      const type: Type = { size: q * 0.155, weight: 650, color: t.ink };
      arcWithin(k, song.artist, 0, 0, q * 0.72, -Math.PI / 4, type, 1.45);
      arcWithin(k, song.title, 0, 0, q * 0.83, Math.PI / 4, type, 1.4, true);
      sheen(k, q, -1.1, '#ffffff', 0.4);
    },
  });
  // La boca de la funda le da sombra al disco.
  c.save();
  disc(c, cx, cy, r);
  c.clip();
  const mouth = c.createLinearGradient(x + size, 0, x + size + 46, 0);
  mouth.addColorStop(0, 'rgba(0,0,0,.75)');
  mouth.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = mouth;
  c.fillRect(x + size, cy - r, 46, r * 2);
  c.restore();
  sleeve(c, song.cover, x, y, size);
  brand(c, 64, story ? 262 : 100, INK, bg, 32);

  const room = W - 128;
  const title = bigTitle(song.title, { size: 128, weight: 580, w: 112, color: INK }, room, [128, 92, 68], widthIn(c));
  const lead = title.type.size * 1.02;
  const base = story ? 1310 : 1000;
  const first = base - (title.lines.length - 1) * lead * 0.44;
  title.lines.forEach((text, i) => write(c, text, 62, first + i * lead, title.type));
  const end = first + (title.lines.length - 1) * lead;
  line(c, song.artist, 64, end + 74, { size: 50, weight: 480, color: INK }, room, 0.6);
  placeLine(c, song.flag, song.place, 64, end + 168, { size: 34, weight: 450, color: mix(t.pale, '#ffffff', 0.45) }, room);
  grain(c, 0, 0, W, H, 0.1);
};

/* ─────────────── Obi ─────────────── */

/** La faja de papel de los discos japoneses, con el título en vertical. */
const drawObi: Draw = (c, W, H, story, song) => {
  const t = song.tones;
  const band = 250;
  const size = W - band;
  const top = story ? 180 : 0;
  const end = top + size;
  c.fillStyle = PAPER;
  c.fillRect(0, 0, W, H);
  // El disco asoma por debajo de la funda.
  const [dx, dy, dr] = [band + size / 2, end + (story ? 84 : 26), story ? 372 : 318];
  const back = c.createLinearGradient(0, end, 0, H);
  back.addColorStop(0, mix(t.deep, '#000000', 0.45));
  back.addColorStop(1, PAPER);
  c.fillStyle = back;
  c.fillRect(band, 0, size, H);
  c.fillStyle = '#000';
  shadow(c, 60, 22, 0.8, () => {
    disc(c, dx, dy, dr);
    c.fill();
  });
  vinyl(c, dx, dy, dr, {
    tint: mix(t.pale, '#ffffff', 0.5),
    turn: 0.2,
    labelR: 0.4,
    label: (k, q) => {
      k.fillStyle = t.bright;
      k.fillRect(-q, -q, q * 2, q * 2);
      ring(k, 0, 0, q * 0.93, fade(t.ink, 0.55), 1.3);
      const shape = silhouette(song.code, -q * 0.34, q * 0.24, q * 0.68, q * 0.52);
      k.fillStyle = t.ink;
      if (shape) k.fill(shape.path, 'evenodd');
      else logo(k, 0, q * 0.5, q * 0.46, t.ink, t.bright);
    },
  });
  square(c, song.cover, band, top, size);
  const lip = c.createLinearGradient(0, end, 0, end + 34);
  lip.addColorStop(0, 'rgba(0,0,0,.7)');
  lip.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = lip;
  c.fillRect(band, end, size, 34);
  const text = band + 44;
  const where = [song.city, song.country].filter(Boolean).join(', ');
  const foot = H - (story ? 250 : 34);
  line(c, song.artist, text, foot - (where ? 56 : 0), { size: 50, weight: 560, color: INK }, size - 88, 0.55);
  placeLine(c, song.flag, where, text, foot, { size: 31, weight: 450, color: INK_2 }, size - 88);

  // La faja.
  c.fillStyle = t.bright;
  shadow(c, 50, 0, 0.75, () => c.fillRect(0, 0, band, H));
  const fold = c.createLinearGradient(0, 0, band, 0);
  for (const [at, color] of [[0, 'rgba(0,0,0,.2)'], [0.09, 'rgba(255,255,255,.16)'], [0.2, 'rgba(255,255,255,0)'], [0.95, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.14)']] as const) fold.addColorStop(at, color);
  c.fillStyle = fold;
  c.fillRect(0, 0, band, H);
  grain(c, 0, 0, band, H, 0.12, 'multiply');
  logo(c, band / 2, story ? 260 : 112, 124, t.ink, t.bright);

  const facts = [song.year, song.style].filter(Boolean).length;
  const base = story ? H - 226 : H - 32;
  const rule = base - 40 - (song.style ? 38 : 0) - (song.year ? 62 : 0);
  const from = story ? 360 : 214;
  const room = rule - 38 - from;
  const title = bigTitle(song.title, { size: 212, weight: 660, w: 100, track: -0.035, color: t.ink }, room, [212, 98, 66], widthIn(c));
  const lead = title.type.size * 1.0;
  c.save();
  c.translate(band / 2, from);
  c.rotate(Math.PI / 2);
  // En vertical, el primer renglón queda a la derecha.
  title.lines.forEach((row, i) => write(c, row, 0, title.type.size * 0.35 + (i - (title.lines.length - 1) / 2) * lead, title.type));
  c.restore();
  c.fillStyle = t.ink;
  c.fillRect(32, facts ? rule : base - 50, band - 64, 2);
  if (song.year) write(c, song.year, 30, rule + 62, { size: 56, weight: 680, color: t.ink });
  line(c, song.style, 32, base - 38, { size: 31, weight: 560, color: t.ink }, band - 64);
  write(c, 'Atlas Sónico', 32, base, { size: 31, weight: 680, color: t.ink });
};

/* ─────────────── Eclipse ─────────────── */

/** El vinilo tapa la luz de la carátula, y su galleta es el planeta. */
const drawEclipse: Draw = (c, W, H, story, song) => {
  const t = song.tones;
  const [cx, cy, r] = [W / 2, story ? 760 : 540, 404];
  c.fillStyle = '#07090c';
  c.fillRect(0, 0, W, H);
  const hot = mix(t.pale, '#ffffff', 0.55);
  const corona = c.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.95);
  for (const [at, color] of [[0, hot], [0.1, fade(hot, 0.85)], [0.17, fade(t.bright, 0.72)], [0.4, fade(t.bright, 0.26)], [0.7, fade(t.deep, 0.14)], [1, fade(t.deep, 0)]] as const) corona.addColorStop(at, color);
  c.fillStyle = corona;
  c.fillRect(0, 0, W, H);
  // Rayos finos y desiguales, como los de una corona de verdad.
  c.save();
  c.translate(cx, cy);
  c.globalCompositeOperation = 'screen';
  const random = rng(9);
  for (let k = 0; k < 420; k++) {
    const a = random() * TAU;
    const length = r * (1.12 + random() ** 3 * (0.5 + 0.35 * Math.abs(Math.cos(a - 0.6))));
    const w = 0.002 + random() * 0.008;
    const ray = c.createRadialGradient(0, 0, r, 0, 0, length);
    ray.addColorStop(0, fade(hot, 0.2));
    ray.addColorStop(1, fade(t.bright, 0));
    c.fillStyle = ray;
    c.beginPath();
    c.moveTo(Math.cos(a - w) * r, Math.sin(a - w) * r);
    c.lineTo(Math.cos(a) * length, Math.sin(a) * length);
    c.lineTo(Math.cos(a + w) * r, Math.sin(a + w) * r);
    c.fill();
  }
  c.restore();
  vinyl(c, cx, cy, r, {
    labelR: 0.46,
    turn: -1.1,
    tint: mix(t.pale, '#ffffff', 0.4),
    shine: 0.9,
    gaps: [0.56, 0.68, 0.8, 0.9],
    // El país queda un poco corrido: en el centro lo taparía el agujero.
    label: (k, q) => globe(k, 0, 0, q, song.code, { sea: ['#1d3444', '#0b161e'], land: '#3d525f', lit: t.bright, edge: '#fff3e0', shade: 0.62, off: [-17, -19] }),
  });
  c.save();
  c.shadowColor = hot;
  c.shadowBlur = 26;
  ring(c, cx, cy, r, fade(hot, 0.95), 2.5);
  c.restore();
  brand(c, 64, story ? 236 : 88, INK, '#0a0d11', 32);

  const size = story ? 230 : 216;
  const y = story ? 1390 : 1070;
  const x = 64 + size + 36;
  const room = W - x - 60;
  sleeve(c, song.cover, 64, y, size, 0.8);
  const title = bigTitle(song.title, { size: 104, weight: 600, w: 100, color: INK }, room, [104, 60, 52], widthIn(c));
  const two = title.lines.length > 1;
  const lead = title.type.size * 1.02;
  const three = title.lines.length > 2;
  // Con tres renglones el texto sube un poco sobre la funda: así el título no se vuelve diminuto.
  const first = y + (three ? title.type.size * 0.76 - 28 : two ? title.type.size * 0.76 : 82);
  title.lines.forEach((text, i) => write(c, text, x - 2, first + i * lead, title.type));
  const artist = two ? first + lead * (title.lines.length - 1) + (three ? 44 : 48) : y + 144;
  line(c, song.artist, x, artist, { size: three ? 33 : two ? 38 : 46, weight: 500, color: INK }, room, 0.6);
  placeLine(c, song.flag, song.place, x, y + size - (three ? -2 : 6), { size: two ? 30 : 32, weight: 450, color: '#d2cdc6' }, room);
  grain(c, 0, 0, W, H, 0.07);
};

/* ─────────────── Etiqueta ─────────────── */

/** El centro del vinilo en primer plano, impreso a dos tintas. No lleva carátula, solo su color. */
const drawLabel: Draw = (c, W, H, _story, song) => {
  const t = song.tones;
  const [cx, cy, r] = [W / 2, H / 2, LABEL_R];
  c.fillStyle = '#0a0b0d';
  c.fillRect(0, 0, W, H);
  vinyl(c, cx, cy, 1300, { labelR: 0.371, turn: -1.25, shine: 1.05, tint: mix(t.pale, '#ffffff', 0.55), gaps: [0.44, 0.62, 0.8] });
  c.save();
  c.translate(cx, cy);
  c.fillStyle = t.bright;
  shadow(c, 18, 2, 0.8, () => {
    disc(c, 0, 0, r);
    c.fill();
  });
  disc(c, 0, 0, r);
  c.clip();
  drawLabelFace(c, { ...song, place: [song.city, song.country].filter(Boolean).join(', ') }, t);
  sheen(c, r, -1.25, '#ffffff', 0.42);
  labelGrain(c);
  c.restore();
  c.save();
  c.shadowColor = 'rgba(0,0,0,.5)';
  c.shadowBlur = 8;
  spindle(c, cx, cy, 31);
  c.restore();
  grain(c, 0, 0, W, H, 0.05);
};

/* ─────────────── Embarque ─────────────── */

/** Un enlace muy largo no cabe en el código: el talón va sin él. */
function codeFor(link: string): boolean[][] | undefined {
  try {
    return qrMatrix(link);
  } catch {
    return undefined;
  }
}

/** Una tarjeta de embarque hacia la ciudad de la canción, con un código que la abre. */
const drawBoarding: Draw = (c, W, H, story, song) => {
  const t = song.tones;
  const [tw, th, x, y, cut] = [960, story ? 1370 : 1230, 60, story ? 290 : 60, story ? 1040 : 926];
  const [ink, soft] = ['#15191c', '#565f64'];
  c.fillStyle = mix(t.deep, '#000000', 0.42);
  c.fillRect(0, 0, W, H);
  lit(c, W, H, 0.14, 0.4);
  const [ticket, k] = sheet(tw, th);
  k.fillStyle = '#f2f1ec';
  k.beginPath();
  k.roundRect(0, 0, tw, th, 34);
  k.fill();
  k.save();
  k.clip();
  k.fillStyle = t.bright;
  k.fillRect(0, 0, tw, 112);
  brand(k, 40, 70, t.ink, t.bright, 34);
  write(k, 'Embarque sonoro', tw - 40, 69, { size: 29, weight: 560, color: t.ink, align: 'right' });
  const [size, sx, sy] = [story ? 620 : 534, 40, 150];
  square(k, song.cover, sx, sy, size);
  const rx = sx + size + 40;
  const rw = tw - rx - 40;
  const gr = Math.min(rw / 2, 140);
  globe(k, rx + gr, sy + gr, gr, song.code, { sea: ['#dfe8ec', '#c3d2da'], land: '#9fb0ba', lit: mix(t.deep, t.bright, 0.25), edge: t.deep, shade: 0.1 });
  const fields = ([['Año', song.year], ['Estilo', song.style]] as const).filter(([, value]) => value);
  // De abajo arriba, para acabar con la carátula. Un estilo largo va en dos renglones antes que cortado.
  let foot = sy + size - 4;
  for (const [name, value] of fields.reverse()) {
    const fitted = bigTitle(value ?? '', { size: 43, weight: 650, track: -0.015, color: ink }, rw, [43, 38], widthIn(k));
    const step = fitted.type.size * 1.02;
    fitted.lines.forEach((text, i) => write(k, text, rx, foot - (fitted.lines.length - 1 - i) * step, fitted.type));
    foot -= (fitted.lines.length - 1) * step + 43;
    write(k, name, rx, foot, { size: 28, weight: 500, color: soft });
    foot -= 51;
  }
  const base = sy + size + (story ? 136 : 122);
  const title = bigTitle(song.title, { size: 104, weight: 620, w: 112, color: ink }, tw - 80, [104, 64, 52], widthIn(k));
  const two = title.lines.length > 1;
  const lead = title.type.size * 1.02;
  const first = base - (title.lines.length > 2 ? (story ? 62 : 66) : two ? (story ? 44 : 50) : 0);
  title.lines.forEach((text, i) => write(k, text, 37, first + i * lead, title.type));
  line(k, song.artist, 40, first + (two ? lead * (title.lines.length - 1) + (title.lines.length > 2 ? 46 : 54) : 58), { size: title.lines.length > 2 ? 36 : 42, weight: 480, color: ink }, tw - 80, 0.6);

  // El talón. Sin un lugar confirmado no hay destino que prometer: dice dónde suena.
  const matrix = codeFor(song.link);
  const room = tw - 80 - (matrix ? 270 : 0);
  const place = song.city ?? song.country;
  write(k, place ? 'Destino' : 'Suena en', 40, cut + 64, { size: 29, weight: 500, color: soft });
  // Sin ciudad, la bandera va junto al nombre del país: sola en su renglón quedaba suelta.
  const beside = song.flag && !song.city ? 92 : 0;
  const goal = oneLine(place ?? 'YouTube Music', { size: 84, weight: 640, color: ink }, room - beside, widthIn(k), 0.6);
  write(k, goal.text, 38, cut + 146, goal.type);
  if (song.flag && beside) flag(k, song.flag, 38 + widthIn(k)(goal.text, goal.type) + 24, cut + 146 - goal.type.size * 0.67, goal.type.size * 0.6);
  if (song.city && song.country) placeLine(k, song.flag, song.country, 40, cut + 211, { size: 40, weight: 520, color: ink }, room);
  if (matrix) {
    write(k, 'Escanéalo con otro teléfono', 40, cut + 268, { size: 29, weight: 500, color: soft });
    // Cuadros de píxeles enteros: con bordes a medias, algunas cámaras no lo leen.
    const q = Math.floor(240 / matrix.length);
    const at = tw - 40 - q * matrix.length;
    k.fillStyle = ink;
    matrix.forEach((row, j) => row.forEach((on, i) => on && k.fillRect(at + i * q, cut + 34 + j * q, q, q)));
  }
  grain(k, 0, 0, tw, th, 0.045, 'multiply');
  k.restore();
  // El corte.
  k.globalCompositeOperation = 'destination-out';
  for (const nx of [0, tw]) {
    disc(k, nx, cut, 25);
    k.fill();
  }
  for (let i = 46; i < tw - 36; i += 21) {
    disc(k, i, cut, 4);
    k.fill();
  }
  shadow(c, 80, 36, 0.6, () => c.drawImage(ticket, x, y));
  drop(ticket);
  grain(c, 0, 0, W, H, 0.05);
};

const DRAWS: Record<SongStyle, Draw> = { sleeve: drawSleeve, obi: drawObi, eclipse: drawEclipse, label: drawLabel, boarding: drawBoarding };

/** Lo que comparten los cinco estilos de una canción: se prepara una vez. */
export function songScene(song: SongPrint, cover: HTMLImageElement | null, flagImage: HTMLImageElement | null): Scene {
  const art = cover ? squared(cover) : printedSleeve(song.artist, song.key, song.code);
  return { ...song, place: [song.city, song.country, song.year].filter(Boolean).join(', '), cover: art, flag: flagImage, tones: tonesFrom(art) };
}
export function drawSong(style: SongStyle, format: PictureFormat, scene: Scene): HTMLCanvasElement {
  const { width, height } = PICTURE_SIZE[format];
  const [canvas, c] = sheet(width, height);
  DRAWS[style](c, width, height, format === '9:16', scene);
  return canvas;
}
