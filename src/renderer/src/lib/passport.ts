import type { Track } from '@shared/types';
import { countryByCode, type ContinentCode } from '@/data/countries';
import { plural } from './format';
import { loadCover, POSTCARD_SIZE, type Measure, type PostcardFormat, type TextBlock, type TextStyle } from './postcard';
import { SHAPES } from './worldGeometry';

/**
 * Pasaporte Sonoro exportable (4:5 y 9:16): el mapa del mundo con los países escuchados iluminados
 * por intensidad, métricas globales y el podio de los tres países más oídos con sus portadas.
 * Comparte la estética oscura fija de `postcard.ts` para verse igual en cualquier pantalla.
 */

export interface PassportCountry {
  code: string;
  count: number;
  /** Pista representativa del país, usada para cargar su portada en el top 3. */
  coverTrack?: Track;
}

export interface PassportInput {
  /** Conteo de escuchas por país. */
  countries: PassportCountry[];
  /** Subtítulo opcional (por ejemplo, «2026» o el nombre del periodo). */
  period?: string;
}

export interface PassportTopCountry {
  code: string;
  name: string;
  count: number;
  coverTrack?: Track;
}

export interface PassportMetrics {
  countriesCount: number;
  continentsCount: number;
  continents: ContinentCode[];
  totalPlays: number;
  topCountries: PassportTopCountry[];
}

export interface PassportCoverSlot {
  code: string;
  name: string;
  count: number;
  x: number;
  y: number;
  size: number;
}

export interface PassportLayout {
  width: number;
  height: number;
  margin: number;
  metrics: PassportMetrics;
  brand: TextBlock;
  title: TextBlock;
  subtitle: TextBlock;
  map: { x: number; y: number; width: number; height: number };
  stats: TextBlock;
  topHeading: TextBlock;
  topSlots: PassportCoverSlot[];
  /** Intensidad normalizada (0..1) por código ISO-2. */
  intensity: Record<string, number>;
}

const PAPER = '#0a0d10';
const SURFACE = '#11161a';
const INK = '#f0f1ed';
const INK_2 = '#b3babb';
const PLACE = '#8ec5ff';
const ACCENT = '#ffc46b';
const FAMILY = '"Archivo Variable", Archivo, system-ui, sans-serif';

/** Resume países, continentes, top 3 e intensidad relativa sin tocar el DOM. */
export function computePassportMetrics(input: PassportInput): { metrics: PassportMetrics; intensity: Record<string, number> } {
  const byCode = new Map<string, PassportCountry>();
  for (const entry of input.countries) {
    const code = entry.code.toUpperCase();
    if (!countryByCode(code) || entry.count <= 0) continue;
    const prev = byCode.get(code);
    if (prev) {
      prev.count += entry.count;
      prev.coverTrack ??= entry.coverTrack;
    } else {
      byCode.set(code, { code, count: entry.count, coverTrack: entry.coverTrack });
    }
  }

  const list = [...byCode.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  const continents = [...new Set(list.map((c) => countryByCode(c.code)!.continent))].sort();
  const maxCount = list.reduce((m, c) => Math.max(m, c.count), 1);
  const intensity: Record<string, number> = {};
  for (const c of list) {
    // Raíz cuadrada para que un país con 100 escuchas no apague por completo a uno con 3.
    intensity[c.code] = Math.min(1, Math.max(0.18, Math.sqrt(c.count / maxCount)));
  }

  const topCountries: PassportTopCountry[] = list.slice(0, 3).map((entry) => ({
    code: entry.code,
    name: countryByCode(entry.code)!.name,
    count: entry.count,
    coverTrack: entry.coverTrack,
  }));

  const totalPlays = list.reduce((sum, c) => sum + c.count, 0);

  return {
    metrics: {
      countriesCount: list.length,
      continentsCount: continents.length,
      continents,
      totalPlays,
      topCountries,
    },
    intensity,
  };
}

function clip(text: string, style: TextStyle, width: number, measure: Measure): string {
  if (measure(text, style) <= width) return text;
  const letters = [...text];
  while (letters.length && measure(`${letters.join('').trimEnd()}…`, style) > width) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** Maquetación pura del pasaporte: se puede probar en Node pasando una función `measure` determinista. */
export function layoutPassport(input: PassportInput, format: PostcardFormat, measure: Measure): PassportLayout {
  const { width, height } = POSTCARD_SIZE[format];
  const story = format === '9:16';
  const margin = 80;
  const room = width - margin * 2;
  const top = story ? 170 : margin;
  const bottom = story ? height - 180 : height - 76;

  const { metrics, intensity } = computePassportMetrics(input);
  const line = (text: string, style: TextStyle, y: number): TextBlock => ({
    lines: text ? [clip(text, style, room, measure)] : [],
    style,
    x: margin,
    baselines: text ? [y] : [],
  });

  const brand = line('Atlas Sónico', { size: 26, weight: 600, stretch: 'semi-expanded' }, top + 24);
  const title = line('Tu mapa musical', { size: story ? 86 : 76, weight: 580, stretch: 'semi-condensed' }, top + (story ? 132 : 116));
  const subtitle = line(input.period?.trim() ?? '', { size: 30, weight: 420, stretch: 'normal' }, top + (story ? 186 : 164));

  const mapTop = (input.period?.trim() ? subtitle.baselines[0] : title.baselines[0]) + (story ? 76 : 56);
  // En 4:5 el mapa cede alto: con más, las portadas tapaban su rótulo.
  const mapHeight = Math.round(room * (story ? 0.56 : 0.46));
  const map = { x: margin, y: mapTop, width: room, height: mapHeight };

  const statsY = map.y + map.height + (story ? 116 : 80);
  const statsText = metrics.countriesCount
    ? `${plural(metrics.countriesCount, 'país', 'países')} · ${plural(metrics.continentsCount, 'continente', 'continentes')}`
    : 'Aún sin países escuchados';
  const stats = line(statsText, { size: story ? 54 : 46, weight: 560, stretch: 'normal' }, statsY);

  const gap = 28;
  const slotSize = Math.floor((room - gap * 2) / 3);
  const topHeadingY = statsY + (story ? 130 : 72);
  const topHeading = line(metrics.topCountries.length ? 'Más escuchados' : '', { size: 30, weight: 500, stretch: 'normal' }, topHeadingY);

  const slotTop = Math.min(bottom - slotSize - 68, topHeadingY + 34);
  const topSlots: PassportCoverSlot[] = metrics.topCountries.map((country, i) => ({
    code: country.code,
    name: country.name,
    count: country.count,
    x: margin + i * (slotSize + gap),
    y: slotTop,
    size: slotSize,
  }));

  return { width, height, margin, metrics, brand, title, subtitle, map, stats, topHeading, topSlots, intensity };
}

function setStyle(ctx: CanvasRenderingContext2D, { size, weight, stretch }: TextStyle): void {
  ctx.font = `${weight} ${size}px ${FAMILY}`;
  ctx.fontStretch = stretch;
  ctx.letterSpacing = `${size >= 50 ? -(size * 0.024).toFixed(2) : 0}px`;
}

function write(ctx: CanvasRenderingContext2D, block: TextBlock, color: string): void {
  setStyle(ctx, block.style);
  ctx.fillStyle = color;
  block.lines.forEach((line, i) => ctx.fillText(line, block.x, block.baselines[i]));
}

/** Proyección equirectangular recortada (sin Antártida) para que todos los continentes entren juntos. */
function projectMap(lng: number, lat: number, box: PassportLayout['map']): [number, number] {
  const minLat = -56;
  const maxLat = 80;
  const x = box.x + ((lng + 180) / 360) * box.width;
  const y = box.y + ((maxLat - Math.max(minLat, Math.min(maxLat, lat))) / (maxLat - minLat)) * box.height;
  return [x, y];
}

function drawWorldMap(ctx: CanvasRenderingContext2D, box: PassportLayout['map'], intensity: Record<string, number>): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, 18);
  ctx.fillStyle = SURFACE;
  ctx.fill();
  ctx.strokeStyle = 'rgba(214,232,240,0.12)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.clip();

  // Meridianos y paralelos muy sutiles para leer el plano como un atlas.
  ctx.strokeStyle = 'rgba(214,232,240,0.06)';
  ctx.lineWidth = 1;
  for (const lat of [-30, 0, 30, 60]) {
    const [, y] = projectMap(0, lat, box);
    ctx.beginPath();
    ctx.moveTo(box.x, y);
    ctx.lineTo(box.x + box.width, y);
    ctx.stroke();
  }

  for (const shape of SHAPES) {
    if (!shape.code) continue;
    const country = countryByCode(shape.code);
    if (!country || country.continent === 'AN') continue;
    const strength = intensity[shape.code.toUpperCase()] ?? 0;

    ctx.beginPath();
    for (const polygon of shape.polygons) {
      for (const ring of polygon) {
        for (let i = 0; i < ring.length; i++) {
          const [lng, lat] = ring[i];
          const [x, y] = projectMap(lng, lat, box);
          // Evita trazos horizontales falsos cuando un polígono cruza el antimeridiano.
          if (i === 0 || Math.abs(lng - ring[i - 1][0]) > 180) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
    }

    if (strength > 0) {
      const alpha = (0.3 + strength * 0.65).toFixed(3);
      ctx.fillStyle = strength >= 0.72 ? `rgba(255,196,107,${alpha})` : `rgba(142,197,255,${alpha})`;
      ctx.fill('evenodd');
      ctx.strokeStyle = strength >= 0.72 ? ACCENT : PLACE;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#1f2930';
      ctx.fill('evenodd');
      ctx.strokeStyle = 'rgba(214,232,240,0.08)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export interface PassportScene {
  /** Portadas cargadas indexadas por código ISO-2 en mayúsculas. */
  covers?: Record<string, HTMLImageElement | null>;
}

/** Dibuja el pasaporte sobre un canvas 2D usando una maquetación ya calculada. */
export function drawPassport(ctx: CanvasRenderingContext2D, layout: PassportLayout, scene: PassportScene = {}): void {
  const { width, height } = layout;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  write(ctx, layout.brand, INK_2);
  write(ctx, layout.title, INK);
  if (layout.subtitle.lines.length) write(ctx, layout.subtitle, INK_2);

  drawWorldMap(ctx, layout.map, layout.intensity);

  write(ctx, layout.stats, INK);
  if (layout.topHeading.lines.length) write(ctx, layout.topHeading, INK_2);

  for (const slot of layout.topSlots) {
    const cover = scene.covers?.[slot.code];
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(slot.x, slot.y, slot.size, slot.size, 10);
    ctx.fillStyle = SURFACE;
    ctx.fill();
    ctx.clip();
    if (cover) {
      const side = Math.min(cover.naturalWidth, cover.naturalHeight);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cover, (cover.naturalWidth - side) / 2, (cover.naturalHeight - side) / 2, side, side, slot.x, slot.y, slot.size, slot.size);
    } else {
      ctx.fillStyle = '#1c252c';
      ctx.fillRect(slot.x, slot.y, slot.size, slot.size);
      setStyle(ctx, { size: 54, weight: 600, stretch: 'semi-expanded' });
      ctx.fillStyle = PLACE;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(slot.code, slot.x + slot.size / 2, slot.y + slot.size / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();

    ctx.strokeStyle = 'rgba(214,232,240,0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(slot.x + 0.75, slot.y + 0.75, slot.size - 1.5, slot.size - 1.5, 9);
    ctx.stroke();

    setStyle(ctx, { size: 26, weight: 520, stretch: 'normal' });
    ctx.fillStyle = INK;
    ctx.fillText(slot.name, slot.x, slot.y + slot.size + 34, slot.size);

    setStyle(ctx, { size: 22, weight: 420, stretch: 'normal' });
    ctx.fillStyle = INK_2;
    ctx.fillText(plural(slot.count, 'escucha', 'escuchas'), slot.x, slot.y + slot.size + 62, slot.size);
  }
}

/** Renderiza el Pasaporte Sonoro como PNG descargable en 4:5 o 9:16. */
export async function renderPassport(input: PassportInput, format: PostcardFormat): Promise<Blob> {
  const { metrics } = computePassportMetrics(input);
  const sampleText = `Atlas Sónico Tu mapa musical Más escuchados ${metrics.topCountries.map((c) => c.name).join(' ')} ${input.period ?? ''}…`;
  await Promise.all([420, 520, 580, 600].map((w) => document.fonts.load(`${w} 40px "Archivo Variable"`, sampleText))).catch(() => {});
  await document.fonts.ready;

  const covers: Record<string, HTMLImageElement | null> = {};
  await Promise.all(
    metrics.topCountries.map(async (entry) => {
      covers[entry.code] = entry.coverTrack ? await loadCover(entry.coverTrack) : null;
    }),
  );

  const canvas = document.createElement('canvas');
  Object.assign(canvas, POSTCARD_SIZE[format]);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No pude preparar la imagen.');

  const measure: Measure = (value, style) => {
    setStyle(ctx, style);
    return ctx.measureText(value).width;
  };
  const layout = layoutPassport(input, format, measure);
  drawPassport(ctx, layout, { covers });

  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('No pude preparar la imagen.'))), 'image/png'));
}
