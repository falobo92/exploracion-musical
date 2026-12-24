import { plural } from '@/lib/format';
import type { Passport, PassportStop } from '@/lib/passport';
import type { ContinentCode } from '@/data/countries';
import { CONTINENTS } from '@/data/countries';
import { toVec } from '@/lib/sphere';
import { AMBER, azimuthal, azimuthalLand, brand, centerOf, disc, drop, fade, grain, hue, INK, INK_2, lands, logo, mix, ORANGE, ortho, PAPER, RAD, ring, rng, shadow, sheen, sheet, silhouette, SKY, spindle, squared, TAU, vinyl } from './kit';
import { dayLabel, machineLines, othersLine, POSTER_MOST, posterRows, stampCells, yearTurn } from './passportLayout';
import { PICTURE_SIZE, type PassportStyle, type PictureFormat } from './styles';
import { arc, arcWithin, fit, font, oneLine, WIDTHS, widthIn, wrapLines, write, type Ctx, type Type } from './text';

export interface PassportScene extends Passport {
  /** Portadas de los países más oídos, por código. */
  covers: Record<string, HTMLCanvasElement>;
}
type Draw = (c: Ctx, W: number, H: number, story: boolean, passport: PassportScene) => void;

const continentName = (code: ContinentCode) => CONTINENTS.find((c) => c.code === code)?.label ?? '';
const countriesOf = (p: Passport) => plural(p.stops.length, 'país', 'países');
const playsOf = (p: Passport) => (p.recent ? `últimas ${plural(p.total, 'escucha', 'escuchas')}` : plural(p.total, 'escucha', 'escuchas'));

/** Una línea que se angosta, se achica y, si no hay más remedio, acaba en puntos. */
function line(c: Ctx, text: string, x: number, y: number, type: Type, room: number, least?: number): void {
  const fitted = oneLine(text, type, room, widthIn(c), least);
  write(c, fitted.text, x, y, fitted.type);
}

/* ─────────────── Libreta ─────────────── */

const VISA_INKS = ['#1d3f8c', '#8a1f3c', '#0f5b4b', '#50307f', '#93400f', '#1b2026'];
const [VISA_W, VISA_H] = [270, 236];

/** Un visado: forma, tinta y desgaste propios de cada país. */
function visa(stop: PassportStop, i: number): HTMLCanvasElement {
  const scale = 2.4;
  const [canvas, c] = sheet(VISA_W * scale, VISA_H * scale);
  c.scale(scale, scale);
  const ink = VISA_INKS[(i * 5 + stop.code.charCodeAt(0)) % VISA_INKS.length];
  c.strokeStyle = c.fillStyle = ink;
  c.lineJoin = 'round';
  const [x, y] = [VISA_W / 2, VISA_H / 2];
  const name = (size: number, room: number, at: number, w = 100) => line(c, stop.name, x, at, { size, weight: 750, w, track: -0.01, align: 'center' }, room, 0.45);
  /** Lo primero que se lea entero en ese hueco: un estilo larguísimo saldría en letra de hormiga. */
  const under = (room: number, size: number, ...texts: Array<string | undefined>) => texts.find((text) => text && oneLine(text, { size, weight: 600, track: 0.01 }, room, widthIn(c), 0.95).text === text) ?? '';
  const place = continentName(stop.continent);
  const small = (text: string, at: number, size = 18, weight = 600, room = 170) => line(c, text, x, at, { size, weight, align: 'center', track: 0.01 }, room, 0.7);
  const outline = (draw: (k: number) => void) => {
    c.lineWidth = 4;
    draw(0);
    c.stroke();
    c.lineWidth = 1.4;
    draw(1);
    c.stroke();
  };
  const shape = i % 6 === 4 ? silhouette(stop.code, 24, 22, VISA_W - 48, 140) : undefined;
  const kind = i % 6 === 4 && !shape ? 2 : i % 6;
  if (kind === 0) {
    outline((k) => disc(c, x, y, k ? 98 : 106));
    ring(c, x, y, 66, ink, 1.6);
    arcWithin(c, stop.name, x, y, 73, -Math.PI / 2, { size: 25, weight: 750, track: 0.04 }, 3.4);
    arcWithin(c, under(90 * 2.5, 21, stop.style, stop.city, place), x, y, 91, Math.PI / 2, { size: 21, weight: 600, track: 0.03 }, 2.6, true);
    write(c, dayLabel(stop.first, false), x, y + 9, { size: 32, weight: 780, w: 87, align: 'center' });
    small(String(new Date(stop.first).getFullYear()), y + 34, 19);
    logo(c, x, y - 33, 25, ink, '#eef0ea');
  } else if (kind === 1) {
    outline((k) => {
      c.beginPath();
      c.roundRect(14 + k * 7, 40 + k * 7, VISA_W - 28 - k * 14, 156 - k * 14, 10 - k * 4);
    });
    name(46, VISA_W - 66, 98, 112);
    c.fillRect(21, 113, VISA_W - 42, 38);
    c.save();
    c.globalCompositeOperation = 'destination-out';
    write(c, dayLabel(stop.first), x, 141, { size: 25, weight: 700, align: 'center' });
    c.restore();
    small(under(VISA_W - 66, 22, stop.style, stop.city, place), 178, 22, 600, VISA_W - 66);
  } else if (kind === 2) {
    outline((k) => {
      c.beginPath();
      c.ellipse(x, y, 126 - k * 8, 88 - k * 8, 0, 0, TAU);
    });
    name(42, 190, y + 2);
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x - 92, y + 14);
    c.lineTo(x + 92, y + 14);
    c.stroke();
    small(dayLabel(stop.first), y + 40, 24, 700);
    small(under(150, 21, stop.city, stop.style, place), y - 41, 21, 600, 150);
  } else if (kind === 3) {
    outline((k) => {
      const r = k ? 103 : 112;
      c.beginPath();
      for (let n = 0; n < 6; n++) c.lineTo(x + Math.cos(n * 60 * RAD) * r * 1.13, y + Math.sin(n * 60 * RAD) * r);
      c.closePath();
    });
    name(42, 176, y + 14);
    small(under(170, 21, stop.style, stop.city, place), y - 34, 21);
    small(dayLabel(stop.first), y + 50, 23, 700);
  } else if (kind === 4 && shape) {
    // La silueta del país, hecha de surcos.
    c.save();
    c.clip(shape.path, 'evenodd');
    for (let r = 4; r < 260; r += 5.2) ring(c, x + 20, 95, r, ink, 2.3);
    c.restore();
    c.lineWidth = 1.8;
    c.stroke(shape.path);
    name(34, VISA_W - 40, 194);
    small(dayLabel(stop.first), 219, 21, 700);
  } else {
    outline((k) => {
      const r = k ? 0.88 : 0.98;
      c.beginPath();
      c.moveTo(x, y - 118 * r + 8);
      c.lineTo(x + 130 * r, y + 92 * r + 8);
      c.lineTo(x - 130 * r, y + 92 * r + 8);
      c.closePath();
    });
    logo(c, x, y - 42, 32, ink, '#eef0ea');
    name(36, 132, y + 30);
    small(dayLabel(stop.first), y + 60, 21, 700);
    small(under(186, 19, stop.style, stop.city, place), y + 84, 19, 600, 186);
  }
  // La tinta no agarra igual en todo el papel.
  const random = rng(stop.plays * 31 + i);
  c.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 420; k++) {
    c.fillStyle = `rgba(0,0,0,${random() * 0.6})`;
    disc(c, random() * VISA_W, random() * VISA_H, random() * random() * 1.8);
    c.fill();
  }
  const worn = c.createLinearGradient(random() * VISA_W, 0, random() * VISA_W, VISA_H);
  worn.addColorStop(0, `rgba(0,0,0,${random() * 0.35})`);
  worn.addColorStop(0.5, 'rgba(0,0,0,0)');
  worn.addColorStop(1, `rgba(0,0,0,${random() * 0.4})`);
  c.fillStyle = worn;
  c.fillRect(0, 0, VISA_W, VISA_H);
  return canvas;
}

/** Roseta de papel de seguridad: una misma curva, girada muchas veces. */
function rosette(c: Ctx, x: number, y: number, r: number, turns: number, a: string, b: string, alpha: number): void {
  c.save();
  c.translate(x, y);
  c.lineWidth = 0.8;
  c.globalAlpha = alpha;
  for (let k = 0; k < turns; k++) {
    c.strokeStyle = mix(a, b, k / turns);
    const phase = (k / turns) * TAU;
    c.beginPath();
    for (let i = 0; i <= 360; i++) {
      const t = i * RAD;
      const q = r * (0.62 + 0.24 * Math.cos(12 * t + phase) + 0.13 * Math.cos(25 * t - phase * 2));
      c[i ? 'lineTo' : 'moveTo'](Math.cos(t) * q, Math.sin(t) * q);
    }
    c.closePath();
    c.stroke();
  }
  c.restore();
}
function waves(c: Ctx, x: number, y: number, w: number, h: number, a: string, b: string, alpha: number): void {
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.lineWidth = 0.75;
  c.globalAlpha = alpha;
  for (let k = -8; k < h / 7 + 8; k++) {
    c.strokeStyle = mix(a, b, Math.max(0, Math.min(1, (k * 7) / h)));
    c.beginPath();
    for (let i = 0; i <= w; i += 6) c[i ? 'lineTo' : 'moveTo'](x + i, y + k * 7 + Math.sin(i / 47 + k * 0.23) * 9 + Math.sin(i / 19 - k * 0.31) * 3.4);
    c.stroke();
  }
  c.restore();
}

/** El retrato: el planeta grabado a buril, a dos tintas, del lado de donde más se escucha. */
function engraving(c: Ctx, x: number, y: number, r: number, stops: PassportStop[]): void {
  const n = Math.ceil(r * 2);
  const [mask, m] = sheet(n, n);
  const heard = new Set(stops.map((stop) => stop.code));
  const project = ortho(Math.max(-22, Math.min(28, stops[0].lat * 0.6)), stops[0].lng, r, r, r);
  for (const land of lands(project, 700)) {
    m.fillStyle = land.code && heard.has(land.code) ? '#f00' : '#0f0';
    m.fill(land.path, 'evenodd');
  }
  const { data } = m.getImageData(0, 0, n, n);
  drop(mask);
  const [navy, rust] = ['#1d3557', '#b8431b'];
  for (let j = -r - 30; j < r + 30; j += 3.4) {
    for (let u = -r; u < r; u += 1.2) {
      const v = j + ((r * r - u * u) / r) * 0.16;
      const q = Math.hypot(u, v) / r;
      if (q >= 0.995) continue;
      const i = (Math.min(n - 1, Math.round(v + r)) * n + Math.min(n - 1, Math.round(u + r))) * 4;
      const kind = data[i + 3] < 90 ? 'sea' : data[i] > data[i + 1] ? 'heard' : 'land';
      const tone = 1 - Math.max(0, Math.min(1, (-u * 0.45 - v * 0.55) / r + Math.sqrt(1 - q * q) * 0.75));
      const thick = kind === 'heard' ? 1.5 + tone * 1.5 : kind === 'land' ? 0.9 + tone * 1.9 : 0.25 + tone * 1.25;
      c.fillStyle = kind === 'heard' ? rust : navy;
      c.fillRect(x + u, y + v - thick / 2, 1.35, thick);
    }
  }
  ring(c, x, y, r, navy, 1.6);
}

function hologram(c: Ctx, x: number, y: number, r: number): void {
  c.save();
  c.translate(x, y);
  c.globalAlpha = 0.62;
  const foil = c.createConicGradient(0.4, 0, 0);
  ['#9ad7ff', '#c9b8ff', '#ffc3dc', '#ffe3a8', '#b9f2cf', '#9ad7ff', '#cfd8ff', '#ffd0c2', '#fff0b8', '#a9ecdf', '#9ad7ff'].forEach((color, i, all) => foil.addColorStop(i / (all.length - 1), color));
  c.fillStyle = foil;
  c.beginPath();
  c.arc(0, 0, r, 0, TAU);
  c.arc(0, 0, r * 0.07, 0, TAU, true);
  c.fill();
  c.globalAlpha = 0.5;
  for (let q = r * 0.36; q < r; q += 3) ring(c, 0, 0, q, q % 2 > 1 ? 'rgba(255,255,255,.9)' : 'rgba(40,70,120,.35)', 0.8);
  c.globalAlpha = 0.9;
  sheen(c, r, 0.3, '#ffffff', 1.7);
  c.globalAlpha = 0.75;
  for (const q of [r, r * 0.33, r * 0.07]) ring(c, 0, 0, q, 'rgba(40,70,120,.5)', 1.2);
  arc(c, 'Atlas Sónico', 0, 0, r * 0.2, -Math.PI / 2, { size: r * 0.105, weight: 700, color: 'rgba(30,55,100,.85)' });
  c.restore();
}

function booklet(c: Ctx, x: number, y: number, p: PassportScene): void {
  const [W, page] = [960, 612];
  const H = page * 2;
  const byFirst = [...p.stops].sort((a, b) => a.first - b.first);
  const [first, last, top] = [byFirst[0], byFirst[byFirst.length - 1], p.stops[0]];
  c.save();
  c.translate(x, y);
  // Tapa de tela, y las hojas encima.
  c.fillStyle = '#132a3d';
  shadow(c, 90, 40, 0.8, () => {
    c.beginPath();
    c.roundRect(-14, -14, W + 28, H + 28, 30);
    c.fill();
  });
  c.strokeStyle = 'rgba(255,255,255,.13)';
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(-13, -13, W + 26, H + 26, 29);
  c.stroke();
  for (let k = 3; k > 0; k--) {
    c.fillStyle = mix('#cfd3cc', '#eceee8', 1 - k / 4);
    c.beginPath();
    c.roundRect(-k * 2, -k * 2, W + k * 4, H + k * 4, 22 + k);
    c.fill();
  }
  c.beginPath();
  c.roundRect(0, 0, W, H, 20);
  c.clip();
  const paper = c.createLinearGradient(0, 0, W, H);
  for (const [at, color] of [[0, '#e3eef3'], [0.45, '#f3f3ec'], [0.75, '#f7ecd9'], [1, '#f1e1da']] as const) paper.addColorStop(at, color);
  c.fillStyle = paper;
  c.fillRect(0, 0, W, H);
  waves(c, 0, 0, W, page, '#5f9bc6', '#c98a5a', 0.3);
  rosette(c, W / 2, page / 2, 290, 72, '#4f93c4', '#d08a4c', 0.15);
  waves(c, 0, page, W, page, '#c98a5a', '#5f9bc6', 0.24);
  rosette(c, W - 118, page + 372, 230, 64, '#d08a4c', '#6b7fc0', 0.17);

  // Página de visados: los últimos países, en el orden en que llegaron. Con pocos, sellos más grandes.
  const visas = byFirst.slice(-9);
  const columns = visas.length <= 4 ? 2 : 3;
  const [w, h] = columns === 2 ? [310, 271] : [250, 218];
  const random = rng(42);
  c.save();
  c.beginPath();
  c.rect(0, 0, W, page);
  c.clip();
  visas.forEach((stop, i) => {
    const [column, row] = [i % columns, Math.floor(i / columns)];
    const [jitter, tilt, lift] = [random() - 0.5, random() - 0.5, random() - 0.5];
    const mark = visa(stop, i);
    c.save();
    c.globalCompositeOperation = 'multiply';
    c.globalAlpha = 0.9;
    if (columns === 2) c.translate(250 + column * 450 + jitter * 40, 158 + row * 288 + tilt * 10);
    else c.translate(172 + column * 308 + jitter * 16, 108 + row * 197 + tilt * 4);
    c.rotate(lift * 0.2);
    c.drawImage(mark, -w / 2, -h / 2, w, h);
    c.restore();
    drop(mark);
  });
  c.restore();

  // Página de datos.
  const o = page;
  const [dark, soft] = ['#16273b', '#4d6072'];
  write(c, 'Pasaporte sonoro', 44, o + 74, { size: 46, weight: 650, w: 112, color: dark });
  brand(c, W - 44, o + 72, dark, '#f3f0e6', 26, 'right');
  c.fillStyle = 'rgba(255,255,255,.42)';
  c.fillRect(44, o + 104, 292, 352);
  c.strokeStyle = 'rgba(22,39,59,.35)';
  c.lineWidth = 1.2;
  c.strokeRect(44, o + 104, 292, 352);
  engraving(c, 190, o + 280, 134, p.stops);
  const width = widthIn(c);
  /** `tail` es la fecha o la cuenta: si no cabe todo, se recorta el nombre y nunca el dato. */
  const field = (label: string, value: string, fx: number, fy: number, room: number, tail = '', size = 35) => {
    write(c, label, fx, fy, { size: 25, weight: 500, color: soft });
    const type: Type = { size, weight: 650, track: -0.015, color: dark };
    const end = tail && `, ${tail}`;
    const whole = oneLine(value + end, type, room, width, 0.85);
    if (whole.text === value + end) return write(c, whole.text, fx, fy + size + 5, whole.type);
    const name = oneLine(value, type, room - width(end, type), width, 0.85);
    write(c, name.text, fx, fy + size + 5, name.type);
    write(c, end, fx + width(name.text, name.type), fy + size + 5, type);
  };
  field('Países', String(p.stops.length), 376, o + 122, 130, '', 64);
  field('Continentes', String(p.continents.length), 530, o + 122, 180, '', 64);
  field(p.recent ? 'Recientes' : 'Escuchas', String(p.total), 740, o + 122, 176, '', 64);
  // Si falta lo más viejo no se sabe cuál fue la primera ni la última en llegar: solo desde cuándo hay registro.
  if (p.recent) field('Registro desde', dayLabel(first.first), 376, o + 240, 540);
  else field('Primera escala', first.name, 376, o + 240, 540, dayLabel(first.first, p.years.length > 1));
  const two = !p.recent && last !== first;
  // El holograma está a la derecha: estas dos líneas acaban antes.
  if (two) field('Última escala', last.name, 376, o + 325, 372, dayLabel(last.first, p.years.length > 1));
  field('Donde más escucha', top.name, 376, o + (two ? 410 : 325), 356, plural(top.plays, 'vez', 'veces'));
  hologram(c, W - 118, o + 372, 84);
  // La franja que leen las máquinas dice de verdad los países y sus escuchas.
  c.fillStyle = 'rgba(255,255,255,.5)';
  c.fillRect(0, o + 484, W, page - 484);
  machineLines(p.stops, p.years).forEach((text, j) => [...text].forEach((letter, i) => {
    const [lx, ly] = [55 + i * 21.8, o + 535 + j * 44];
    write(c, letter, lx, ly, { size: 31, weight: 560, color: dark, align: 'center' });
    // En una letra de ancho fijo la I lleva remates; Archivo no los trae.
    if (letter === 'I') for (const dy of [-21.5, -3.4]) c.fillRect(lx - 6.5, ly + dy, 13, 3.4);
  }));
  // El doblez y el hilo.
  const fold = c.createLinearGradient(0, page - 46, 0, page + 46);
  for (const [at, color] of [[0, 'rgba(20,30,45,0)'], [0.47, 'rgba(20,30,45,.2)'], [0.5, 'rgba(20,30,45,.42)'], [0.53, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']] as const) fold.addColorStop(at, color);
  c.fillStyle = fold;
  c.fillRect(0, page - 46, W, 92);
  c.fillStyle = 'rgba(150,60,40,.75)';
  for (let k = 0; k < 14; k++) c.fillRect(38 + k * 66, page - 1.2, 30, 2.4);
  grain(c, 0, 0, W, H, 0.08, 'multiply');
  c.restore();
}
const drawBooklet: Draw = (c, W, H, story, p) => {
  const night = c.createLinearGradient(0, 0, 0, H);
  night.addColorStop(0, '#0d1a24');
  night.addColorStop(1, PAPER);
  c.fillStyle = night;
  c.fillRect(0, 0, W, H);
  if (story) {
    write(c, countriesOf(p), 60, 262, { size: 112, weight: 580, w: 112, color: INK });
    write(c, `${p.stops.length === 1 ? 'sellado' : 'sellados'} en ${p.period}`, 62, 318, { size: 42, weight: 450, color: INK_2 });
  }
  booklet(c, 60, story ? 400 : 63, p);
  grain(c, 0, 0, W, H, 0.05);
};

/* ─────────────── Planisferio ─────────────── */

const EARTH_KM = 6371;
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ');

/** El mundo visto desde el país que más suena, con distancias de verdad. */
const drawPlanisphere: Draw = (c, W, H, story, p) => {
  const [cx, cy, r] = [W / 2, story ? 850 : 580, 400];
  const top = p.stops[0];
  const home = centerOf(top.code) ?? top;
  const bg = c.createRadialGradient(cx, cy, 0, cx, cy, H * 0.75);
  bg.addColorStop(0, '#112534');
  bg.addColorStop(0.55, '#0b161f');
  bg.addColorStop(1, '#070c11');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  // El limbo: grados como los de un instrumento.
  for (let a = 0; a < 360; a++) {
    const [alpha, length] = a % 10 === 0 ? [0.65, 13] : a % 5 === 0 ? [0.35, 9] : [0.18, 6];
    const [x, y] = [Math.cos(a * RAD), Math.sin(a * RAD)];
    c.strokeStyle = fade(SKY, alpha);
    c.lineWidth = a % 10 ? 1 : 1.6;
    c.beginPath();
    c.moveTo(cx + x * (r + 4), cy + y * (r + 4));
    c.lineTo(cx + x * (r + 4 + length), cy + y * (r + 4 + length));
    c.stroke();
  }
  const sea = c.createRadialGradient(cx - 90, cy - 110, 0, cx, cy, r);
  sea.addColorStop(0, '#1a3345');
  sea.addColorStop(1, '#0c1a25');
  c.fillStyle = sea;
  disc(c, cx, cy, r);
  c.fill();
  c.save();
  disc(c, cx, cy, r);
  c.clip();
  const share = (stop: PassportStop) => Math.sqrt(stop.plays / top.plays);
  const heard = new Map(p.stops.map((stop) => [stop.code, share(stop)]));
  const land = azimuthalLand(home.lat, home.lng, r * 3, (code) => {
    const k = heard.get(code ?? '');
    return k ? mix('#5b4f35', '#ffc061', 0.2 + k * 0.8) : '#365670';
  }, 'rgba(12,24,34,.8)');
  c.drawImage(land, cx - r, cy - r, r * 2, r * 2);
  drop(land);
  const edge = c.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
  edge.addColorStop(0, 'rgba(7,14,20,0)');
  edge.addColorStop(1, 'rgba(7,14,20,.6)');
  c.fillStyle = edge;
  c.fillRect(cx - r, cy - r, r * 2, r * 2);
  c.restore();
  c.setLineDash([3, 6]);
  for (const km of [5000, 10_000, 15_000]) ring(c, cx, cy, (km / (EARTH_KM * Math.PI)) * r, fade(SKY, 0.55), 1.3);
  c.setLineDash([]);
  ring(c, cx, cy, r, fade(SKY, 0.6), 1.5);

  const project = azimuthal(home.lat, home.lng, cx, cy, r);
  const far = p.stops.slice(1).map((stop) => {
    const at = centerOf(stop.code) ?? stop;
    return { stop, at: project(toVec(at.lat, at.lng)) };
  });
  for (const { stop, at } of far) {
    const k = share(stop);
    c.strokeStyle = fade(AMBER, 0.2 + k * 0.5);
    c.lineWidth = 0.9 + k * 1.9;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(at.x, at.y);
    c.stroke();
    const glow = c.createRadialGradient(at.x, at.y, 0, at.x, at.y, 9 + k * 20);
    glow.addColorStop(0, fade('#ffe1a8', 0.75));
    glow.addColorStop(1, fade(AMBER, 0));
    c.fillStyle = glow;
    disc(c, at.x, at.y, 9 + k * 20);
    c.fill();
    c.fillStyle = '#fff4dc';
    disc(c, at.x, at.y, 2.4 + k * 3.6);
    c.fill();
  }

  // Se escriben los diez que más suenan; el resto son luces. El que no encuentra sitio cerca, se aparta con una guía.
  const width = widthIn(c);
  const homeType: Type = { size: 38, weight: 720, color: '#fff' };
  const homeLine = oneLine(top.name, homeType, 330, width);
  const boxes: Array<[number, number, number, number]> = [[cx - 10, cy - 14, cx + 18 + width(homeLine.text, homeLine.type), cy + 46]];
  for (const o of far.slice(0, 9)) {
    const type: Type = { size: 25 + share(o.stop) * 11, weight: 680, w: 87, color: '#fff3dc' };
    const name = oneLine(o.stop.name, type, 250, width);
    const w = width(name.text, name.type);
    const h = type.size * 0.8;
    let spot: [number, number] | undefined;
    search: for (const d of [16, 30, 46, 64, 84, 106, 130, 156]) {
      for (const [ux, uy] of [[1, 0], [-1, 0], [0.8, 0.8], [0.8, -0.8], [0, 1], [0, -1], [-0.8, 0.8], [-0.8, -0.8]]) {
        const x = o.at.x + ux * d - (ux < 0 ? w : ux === 0 ? w / 2 : 0);
        const y = o.at.y + uy * d + h / 2;
        const inside = [[x, y - h], [x + w, y - h], [x, y], [x + w, y]].every(([a, b]) => Math.hypot(a - cx, b - cy) < r - 6);
        const free = boxes.every(([a, b, e, f]) => x + w + 8 < a || x - 8 > e || y + 7 < b || y - h - 7 > f)
          && far.every(({ at }) => at === o.at || at.x < x - 17 || at.x > x + w + 17 || at.y < y - h - 17 || at.y > y + 17);
        if (inside && free) {
          spot = [x, y];
          break search;
        }
      }
    }
    if (!spot) continue;
    const [x, y] = spot;
    boxes.push([x, y - h, x + w, y]);
    const [nx, ny] = [Math.max(x, Math.min(x + w, o.at.x)), Math.max(y - h, Math.min(y, o.at.y))];
    if (Math.hypot(nx - o.at.x, ny - o.at.y) > 19) {
      c.strokeStyle = 'rgba(255,240,214,.55)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(o.at.x, o.at.y);
      c.lineTo(nx, ny);
      c.stroke();
    }
    c.save();
    c.shadowColor = '#08131c';
    c.shadowBlur = 12;
    for (let k = 0; k < 3; k++) write(c, name.text, x, y, name.type);
    c.restore();
  }
  c.fillStyle = AMBER;
  disc(c, cx, cy, 9);
  c.fill();
  ring(c, cx, cy, 4, '#1b1206', 2.5);
  c.save();
  c.shadowColor = '#1b1206';
  c.shadowBlur = 8;
  write(c, homeLine.text, cx + 14, cy + 42, homeLine.type);
  c.restore();

  const head = story ? 240 : 78;
  brand(c, 60, head, INK, '#0a141c', 28);
  write(c, p.period, W - 60, head, { size: 28, weight: 500, color: INK_2, align: 'right' });
  const title = `Mi música viene de ${countriesOf(p)}`;
  const type: Type = { size: 80, weight: 580, w: 87, color: INK };
  const farthest = far.length ? far.reduce((a, b) => (b.at.angle > a.at.angle ? b : a)) : undefined;
  const km = farthest && Math.round((farthest.at.angle * EARTH_KM) / 100) * 100;
  const text = `El centro es ${top.name}, donde más escucho. Cada anillo son 5 000 km${farthest && km ? `, y lo más lejano es ${farthest.stop.name}, a ${thousands(km)} km` : ''}.`;
  const small: Type = { size: 29, weight: 430, color: INK_2 };
  // Una cifra y su unidad no se separan de renglón.
  const lines = wrapLines(text.replace(/(\d) (?=\d|km)/g, '$1\u00a0'), small, W - 120, width);
  const y = (story ? 1560 : 1200) - Math.max(0, lines.length - 2) * 38;
  write(c, title, 60, y, { ...type, size: fit(width, title, type, W - 120) });
  lines.forEach((row, i) => write(c, row, 60, y + 56 + i * 38, small));
  grain(c, 0, 0, W, H, 0.06);
};

/* ─────────────── Disco ─────────────── */

const CONTINENT_HUES: Record<string, string> = { SA: hue(75, 0.14), AF: hue(42, 0.15), AS: hue(8, 0.14), EU: hue(245, 0.12), NA: hue(165, 0.12), OC: hue(300, 0.12) };
const OTHERS = '#8b979f';

/** Cada surco es un país; cada luz, una escucha; la vuelta, doce meses. */
const drawDisc: Draw = (c, W, H, story, p) => {
  const [cx, cy, r] = [W / 2, story ? 850 : 570, 480];
  const width = widthIn(c);
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1b2228');
  bg.addColorStop(1, '#0d1115');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#000';
  shadow(c, 100, 40, 0.85, () => {
    disc(c, cx, cy, r);
    c.fill();
  });
  vinyl(c, cx, cy, r, { labelR: 0.3, turn: -1.5, shine: 0.5, gaps: [] });

  const turn = yearTurn(p.now);
  const played = p.stops.map((stop) => ({ stop, at: stop.at.filter((t) => t >= turn.from && t < turn.to) })).filter(({ at }) => at.length).sort((a, b) => b.at.length - a.at.length);
  // Un «Otros 1» sería ese país: solo se juntan de dos en adelante.
  const own = played.length > 10 ? 9 : 10;
  const rest = played.slice(own);
  const rows = [
    ...played.slice(0, own).map(({ stop, at }) => ({ name: stop.name, at, color: CONTINENT_HUES[stop.continent] ?? OTHERS, many: false })),
    ...(rest.length ? [{ name: `Otros ${rest.length}`, at: rest.flatMap(({ at }) => at), color: OTHERS, many: true }] : []),
  ];
  const [inner, outer] = [r * 0.345, r * 0.965];
  const weights = rows.map((row) => 9 + Math.sqrt(row.at.length));
  const sum = weights.reduce((a, b) => a + b, 0);
  const [from, span] = [-Math.PI / 2 + 0.02, TAU - 62 * RAD];
  const angleAt = (time: number) => from + ((time - turn.from) / (turn.to - turn.from)) * span;
  for (const { from: start } of turn.months) {
    const a = angleAt(start);
    c.strokeStyle = 'rgba(255,255,255,.2)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    c.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    c.stroke();
  }
  let q = outer;
  rows.forEach((row, i) => {
    // Con pocos países los surcos no engordan: el disco queda a medio grabar, como uno de verdad.
    const w = Math.min(52, (weights[i] / sum) * (outer - inner));
    const mid = q - w / 2;
    c.lineCap = 'butt';
    const stroke = (color: string, a: number, b: number) => {
      c.strokeStyle = color;
      c.beginPath();
      c.arc(cx, cy, mid, a, b);
      c.stroke();
    };
    c.lineWidth = w * 0.66;
    stroke('rgba(255,255,255,.055)', from, from + span);
    c.save();
    // Las luces que coinciden brillan más. En «Otros» son tantas que todo saldría blanco.
    if (!row.many) c.globalCompositeOperation = 'lighter';
    const half = 2.6 / mid;
    for (const time of row.at) {
      const a = angleAt(time);
      if (!row.many) stroke(fade(row.color, 0.16), a - half * 3, a + half * 3);
      stroke(fade(row.color, row.many ? 0.4 : 0.85), a - half, a + half);
    }
    c.restore();
    // El nombre va en el hueco que deja la vuelta, unos 62 grados.
    const size = Math.min(31, w * 1.02);
    const at = mid - size * 0.33;
    const name = oneLine(row.name, { size, weight: 620, w: 87, track: 0.005, color: row.color }, at * (62 * RAD - 0.1), width, 0.7);
    arc(c, name.text, cx, cy, at, from - 0.022 * (r / mid) - width(name.text, name.type) / at, name.type, false, 'start');
    q -= w;
  });
  for (const month of turn.months) {
    const a = angleAt((month.from + month.to) / 2);
    const below = Math.sin(a) > 0.05;
    arc(c, month.name, cx, cy, r + (below ? 34 : 14), a, { size: 27, weight: 520, color: '#a9b2b5' }, below);
  }

  // La galleta.
  const lr = r * 0.3;
  const label = '#260c02';
  c.save();
  c.translate(cx, cy);
  const wax = c.createRadialGradient(-40, -50, 0, 0, 0, lr);
  wax.addColorStop(0, '#ff8c58');
  wax.addColorStop(1, '#f0682f');
  c.fillStyle = wax;
  disc(c, 0, 0, lr);
  c.fill();
  ring(c, 0, 0, lr * 0.93, 'rgba(40,12,2,.5)', 1.3);
  const years = [...new Set([turn.months[0], turn.months[11]].map((month) => new Date(month.from).getFullYear()))];
  const date = years.length > 1 ? `${years[0]}/${String(years[1]).slice(2)}` : String(years[0]);
  line(c, date, 0, -42, { size: 78, weight: 680, w: 112, color: label, align: 'center' }, 220, 0.6);
  write(c, 'Atlas Sónico', 0, 66, { size: 26, weight: 650, w: 112, color: label, align: 'center' });
  write(c, plural(played.length, 'país', 'países'), 0, 100, { size: 24, weight: 520, color: label, align: 'center' });
  sheen(c, lr, -1.5, '#ffffff', 0.45);
  spindle(c, 0, 0, 12);
  c.restore();

  const y = story ? 1530 : 1196;
  const title = `${plural(played.reduce((n, { at }) => n + at.length, 0), 'escucha', 'escuchas')} en un disco`;
  const type: Type = { size: 80, weight: 580, w: 87, color: INK };
  write(c, title, 60, y, { ...type, size: fit(width, title, type, W - 120, 88) });
  write(c, 'Una vuelta son doce meses; cada surco, un país; cada luz, una escucha.', 60, y + 52, { size: 29, weight: 430, color: INK_2 });
  const shown = Object.keys(CONTINENT_HUES).filter((k) => played.slice(0, own).some(({ stop }) => stop.continent === k)).map((k) => ({ color: CONTINENT_HUES[k], name: k === 'NA' ? 'Norteamérica' : continentName(k as ContinentCode) }));
  const small: Type = { size: 29, weight: 500, color: INK };
  const long = shown.reduce((n, { name }) => n + 55 + width(name, small), -30);
  // Con los seis continentes la leyenda se achica: ninguno se queda sin nombre.
  small.size *= Math.min(1, (W - 120) / long);
  let x = 60;
  for (const { color, name } of shown) {
    c.fillStyle = color;
    disc(c, x + 8, y + 91, 8);
    c.fill();
    write(c, name, x + 25, y + 100, small);
    x += 52 + width(name, small);
  }
  if (story) brand(c, 60, 240, INK, '#1a2127', 30);
  grain(c, 0, 0, W, H, 0.05);
};

/* ─────────────── Sellos ─────────────── */

/** Fondo, figura y tinta de cada sello. */
const STAMP_INKS: Array<[string, string, string]> = [
  ['#f2b233', '#c2391f', '#31130a'], ['#17505c', '#f4c95d', '#fdf3d7'], ['#b93a20', '#f7d9a0', '#fff3dc'], ['#efe6d0', '#1f6f78', '#17323a'],
  ['#26346b', '#ef8354', '#f6ead2'], ['#e9a6a1', '#7a1f3d', '#4a0f23'], ['#2f6b4a', '#f0d58c', '#fbf2d6'], ['#efe6d0', '#d8482b', '#3a1510'],
  ['#7fb3c8', '#17395c', '#0f2740'], ['#5b2a4e', '#f2b233', '#fbe9c4'],
];
function stamp(stop: PassportStop, i: number, w: number, h: number, cover?: HTMLCanvasElement): HTMLCanvasElement {
  const scale = 1.5;
  const pad = 11;
  const [canvas, c] = sheet(w * scale, h * scale);
  c.scale(scale, scale);
  const width = widthIn(c);
  c.fillStyle = '#f7f3e9';
  c.fillRect(0, 0, w, h);
  const [bg, figure, ink] = STAMP_INKS[(i * 7 + 3) % STAMP_INKS.length];
  const [x, y, iw, ih] = [pad, pad, w - pad * 2, h - pad * 2];
  c.save();
  c.beginPath();
  c.rect(x, y, iw, ih);
  c.clip();
  c.fillStyle = bg;
  c.fillRect(x, y, iw, ih);
  const big = Math.min(w, h) > 300;
  // Los sellos de pocos países son enormes, y su letra crece con ellos.
  const u = big ? Math.min(1.7, Math.min(w, h) / 485) : 1;
  // Una portada solo va en un sello casi cuadrado: en uno apaisado se perdería media.
  const photo = big && w / h > 0.8 && w / h < 1.25 ? cover : undefined;
  const names: Type = { size: big ? 58 * u : 32, weight: 680, track: -0.02 };
  const genre: Type = { size: big ? 31 * u : 23, weight: 520, w: 87 };
  // Un estilo que solo cabría en letra diminuta no se imprime: el país basta.
  const style = stop.style && oneLine(stop.style, genre, iw - 24 * u, width, 0.8).text === stop.style ? stop.style : undefined;
  const digits: Type = { size: big ? 84 * u : 36, weight: 700, w: 87, align: 'right' };
  const count = String(stop.plays);
  let color = ink;
  if (photo) {
    const side = Math.max(iw, ih);
    c.drawImage(photo, x + (iw - side) / 2, y + (ih - side) / 2, side, side);
    const under = c.createLinearGradient(0, y + ih * 0.55, 0, y + ih);
    under.addColorStop(0, 'rgba(8,16,20,0)');
    under.addColorStop(1, 'rgba(8,16,20,.9)');
    c.fillStyle = under;
    c.fillRect(x, y, iw, ih);
    const over = c.createLinearGradient(0, y, 0, y + 150 * u);
    over.addColorStop(0, 'rgba(8,16,20,.7)');
    over.addColorStop(1, 'rgba(8,16,20,0)');
    c.fillStyle = over;
    c.fillRect(x, y, iw, 150 * u);
    color = '#fff8e8';
  } else {
    const foot = big ? (style ? 122 : 92) * u : style ? 72 : 48;
    const probe = silhouette(stop.code, 0, 0, 100, 100);
    const thin = (probe?.tall ?? 1) > 2.4;
    const head = big ? 100 * u : thin ? 12 : 40;
    const shape = probe && silhouette(stop.code, x + iw * 0.1, y + head, iw * 0.8, ih - head - foot - 6);
    const [mx, my] = [x + iw * (0.3 + ((i * 37) % 40) / 100), y + ih * 0.42];
    const mode = !shape || thin ? 0 : i % 3;
    c.fillStyle = figure;
    const rings = (step: number, line: number, tint: string) => {
      for (let q = step; q < Math.hypot(w, h); q += step) ring(c, mx, my, q, tint, line);
    };
    if (mode === 0) {
      // El país suena: ondas hacia fuera.
      c.globalAlpha = 0.5;
      rings(11 * u, 2 * u, figure);
      c.globalAlpha = 1;
      if (shape) {
        c.fill(shape.path, 'evenodd');
        c.lineJoin = 'round';
        c.strokeStyle = thin ? figure : bg;
        c.lineWidth = thin ? 5 : 3.5;
        c.stroke(shape.path);
      }
    } else if (mode === 1 && shape) {
      // El país es un disco.
      c.save();
      c.clip(shape.path, 'evenodd');
      c.fillRect(x, y, iw, ih);
      rings(6.4 * u, 1.7 * u, bg);
      c.restore();
    } else if (shape) {
      // Un sol de rayos.
      c.globalAlpha = 0.38;
      for (let k = 0; k < 28; k += 2) {
        c.beginPath();
        c.moveTo(mx, my);
        c.arc(mx, my, Math.hypot(w, h), (k * TAU) / 28, ((k + 1) * TAU) / 28);
        c.fill();
      }
      c.globalAlpha = 1;
      c.fill(shape.path, 'evenodd');
    }
    c.fillStyle = bg;
    c.fillRect(x, y + ih - foot, iw, foot);
    // La cifra se abre paso entre las ondas con el color del papel, sin recuadro.
    font(c, digits);
    c.strokeStyle = bg;
    c.lineJoin = 'round';
    c.lineWidth = digits.size * 0.3;
    c.textAlign = 'right';
    c.strokeText(count, x + iw - 10 * u, y + (big ? 74 * u : 34));
  }
  const base = y + ih - (style ? (big ? 50 * u : 36) : big ? 24 * u : 16);
  line(c, stop.name, x + 12 * u, base, { ...names, color }, iw - 24 * u, 0.5);
  if (style) line(c, style, x + 12 * u, y + ih - (big ? 16 * u : 11), { ...genre, color }, iw - 24 * u, 0.8);
  // El valor facial son las escuchas.
  write(c, count, x + iw - 10 * u, y + (big ? 74 * u : 34), { ...digits, color });
  if (big) logo(c, x + 36 * u, y + 38 * u, 46 * u, color, photo ? '#2a4a55' : bg);
  c.restore();
  // El dentado.
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  const [across, down] = [Math.round(w / 15.4), Math.round(h / 15.4)];
  const bite = (px: number, py: number) => {
    disc(c, px, py, 4.7);
    c.fill();
  };
  for (let k = 0; k <= across; k++) [0, h].forEach((py) => bite((k * w) / across, py));
  for (let k = 0; k <= down; k++) [0, w].forEach((px) => bite(px, (k * h) / down));
  return canvas;
}

function postmark(c: Ctx, x: number, y: number, r: number, now: number): void {
  const color = '#e9e2d2';
  c.save();
  c.translate(x, y);
  c.rotate(-0.12);
  c.globalAlpha = 0.86;
  ring(c, 0, 0, r, color, 3.4);
  ring(c, 0, 0, r * 0.62, color, 2);
  arc(c, 'Atlas Sónico', 0, 0, r * 0.71, -Math.PI / 2, { size: r * 0.23, weight: 720, w: 112, color });
  arc(c, 'Correo sonoro', 0, 0, r * 0.89, Math.PI / 2, { size: r * 0.2, weight: 600, color }, true);
  write(c, dayLabel(now, false), 0, 2, { size: r * 0.32, weight: 760, w: 87, align: 'center', color });
  write(c, String(new Date(now).getFullYear()), 0, r * 0.31, { size: r * 0.27, weight: 640, align: 'center', color });
  c.strokeStyle = color;
  c.lineWidth = 3;
  for (let k = -2; k <= 2; k++) {
    c.beginPath();
    for (let u = 0; u <= 118; u += 5) c[u ? 'lineTo' : 'moveTo'](r + 8 + u, k * r * 0.3 + Math.sin(u / 17) * 6);
    c.stroke();
  }
  c.restore();
}

/** Una hoja de sellos de correos: cuanto más suena un país, más grande el suyo. */
const drawStamps: Draw = (c, W, H, story, p) => {
  const [margin, gap] = [48, 14];
  const cw = (W - margin * 2 - gap * 3) / 4;
  const [top, ch] = story ? [388, 240] : [188, 258];
  const bg = '#12181c';
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  const cells = stampCells(p.stops.length, story ? 5 : 4);
  const random = rng(5);
  cells.forEach(([column, row, wide, high], i) => {
    const [w, h] = [cw * wide + gap * (wide - 1), ch * high + gap * (high - 1)];
    const stop = p.stops[i];
    const art = stamp(stop, i, w, h, p.covers[stop.code]);
    c.save();
    c.translate(margin + column * (cw + gap) + w / 2, top + row * (ch + gap) + h / 2);
    c.rotate((random() - 0.5) * 0.022);
    shadow(c, 16, 7, 0.65, () => c.drawImage(art, -w / 2, -h / 2, w, h));
    c.restore();
    drop(art);
  });
  const title = countriesOf(p);
  if (story) {
    brand(c, margin, 236, INK, bg, 28);
    write(c, title, margin, 338, { size: 104, weight: 580, color: INK });
    postmark(c, 640, 292, 66, p.now);
  } else {
    write(c, title, margin, 128, { size: 92, weight: 580, color: INK });
    brand(c, W - margin, 128, INK, bg, 28, 'right');
    postmark(c, 590, 100, 66, p.now);
  }
  line(c, othersLine(p.stops.slice(cells.length)), margin, story ? 1708 : 1312, { size: 28, weight: 450, color: INK_2 }, W - margin * 2, 0.9);
  grain(c, 0, 0, W, H, 0.1);
};

/* ─────────────── Cartel ─────────────── */

/** Solo nombres: cuanto más suena un país, más grande va el suyo. */
const drawPoster: Draw = (c, W, H, story, p) => {
  const [margin, ink, gap] = [54, '#1c0a03', 0.44];
  const room = W - margin * 2;
  const width = widthIn(c);
  c.fillStyle = ORANGE;
  c.fillRect(0, 0, W, H);
  const rows: PassportStop[][] = [];
  let used = 0;
  for (const n of posterRows(p.stops.length)) {
    rows.push(p.stops.slice(used, used + n));
    used += n;
  }
  const [top, bottom] = story ? [296, H - 330] : [122, H - 126];
  const shares = [2.2, 1.45, 1, 0.9, 0.8, 0.66, 0.6, 0.55].slice(0, rows.length);
  const sum = shares.reduce((a, b) => a + b, 0);
  let last = Infinity;
  const types = rows.map((row, i) => {
    const wanted = (shares[i] / sum) * (bottom - top) * 1.005;
    const all = WIDTHS.map((w) => {
      const type: Type = { size: 100, weight: 800 - i * 22, w, track: -0.03, color: ink };
      const sizes = row.map((stop) => width(stop.name, type));
      // Las letras traen aire a los lados: sin descontarlo, los renglones no llegan al mismo borde.
      font(c, type);
      const left = c.measureText(row[0].name).actualBoundingBoxLeft;
      const right = c.measureText(row[row.length - 1].name).actualBoundingBoxRight - sizes[sizes.length - 1];
      return { ...type, left: left / 100, size: (100 * room) / (sizes.reduce((a, b) => a + b, 0) + gap * 100 * (row.length - 1) + left + right) };
    });
    // Quien suena menos nunca sale más grande que quien suena más.
    const smaller = all.filter((type) => type.size < last * 0.97);
    const options = smaller.length ? smaller : [{ ...all[all.length - 1], size: last * 0.97 }];
    const best = options.reduce((a, b) => (Math.abs(b.size * 0.86 - wanted) < Math.abs(a.size * 0.86 - wanted) ? b : a));
    last = best.size;
    return best;
  });
  // Si los nombres piden más alto del que hay (uno solo y muy corto), se achican todos por igual.
  const tall = types.reduce((a, type) => a + type.size * 0.76, 0);
  // Lo que cuelga del último renglón («Etiopía») no puede pisar el pie.
  const space = bottom - top - Math.max(0, types[types.length - 1].size * 0.22 - 24);
  const shrink = Math.min(1, (space - (types.length - 1) * 22) / tall);
  // Con pocos países el bloque se apoya abajo y deja el papel libre arriba: repartidos, parecían sueltos.
  const air = types.length > 1 ? Math.min(64, (space - tall * shrink) / (types.length - 1)) : 0;
  let y = top + space - tall * shrink - air * (types.length - 1);
  types.forEach((type, i) => {
    const size = type.size * shrink;
    y += size * 0.76;
    let x = margin + type.left * size;
    for (const stop of rows[i]) {
      write(c, stop.name, x, y, { ...type, size });
      x += width(stop.name, { ...type, size }) + gap * size;
    }
    y += air;
  });
  line(c, `${countriesOf(p)}, ${playsOf(p)}, ${p.period}`, margin, story ? 232 : 84, { size: 30, weight: 560, color: ink }, 690);
  brand(c, W - margin, story ? 232 : 84, ink, ORANGE, 30, 'right');
  const left = p.stops.length - Math.min(p.stops.length, POSTER_MOST);
  const foot = p.stops.length > 1 ? `Cuanto más suena un país, más grande va su nombre.${left ? ` Y ${left} más.` : ''}` : 'El único por ahora.';
  write(c, foot, margin, story ? H - 236 : H - 52, { size: 30, weight: 480, color: ink });
  grain(c, 0, 0, W, H, 0.16, 'multiply');
};

const DRAWS: Record<PassportStyle, Draw> = { booklet: drawBooklet, planisphere: drawPlanisphere, disc: drawDisc, stamps: drawStamps, poster: drawPoster };

/** Los países que llevan su portada en la hoja de sellos. */
export const COVERED = 2;

/** En un sello o en un surco, el nombre corriente se lee mejor que el oficial cortado. */
const SHORT: Record<string, string> = {
  AE: 'Emiratos Árabes', BA: 'Bosnia', CD: 'R. D. del Congo', CF: 'Rep. Centroafricana', DO: 'Rep. Dominicana', GS: 'Georgias del Sur', IO: 'Océano Índico Británico', KN: 'San Cristóbal',
  MP: 'Marianas del Norte', SH: 'Santa Elena', SJ: 'Svalbard', TF: 'Tierras Australes', UM: 'Islas de EE. UU.', VA: 'Vaticano', VC: 'San Vicente', VG: 'Vírgenes Británicas', VI: 'Vírgenes de EE. UU.',
};

export function passportScene(passport: Passport, covers: Record<string, HTMLImageElement | null>): PassportScene {
  const stops = passport.stops.map((stop) => ({ ...stop, name: SHORT[stop.code] ?? stop.name }));
  return { ...passport, stops, covers: Object.fromEntries(Object.entries(covers).flatMap(([code, image]) => (image ? [[code, squared(image)]] : []))) };
}
export function drawPassport(style: PassportStyle, format: PictureFormat, scene: PassportScene): HTMLCanvasElement {
  const { width, height } = PICTURE_SIZE[format];
  const [canvas, c] = sheet(width, height);
  DRAWS[style](c, width, height, format === '9:16', scene);
  return canvas;
}
