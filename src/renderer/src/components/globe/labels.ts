import { REGION_SCENES, SCENES } from '@/data/scenes';
import { project, type Axes, type Camera } from '@/lib/globe';
import { PLACES, shapeOf, type Place, type Vec } from '@/lib/worldGeometry';

/**
 * Los estilos escritos sobre el globo. De lejos, uno por país y solo los que caben; al acercarte
 * aparecen los países chicos y el resto de los estilos de cada uno.
 */

export interface Label {
  place: Place;
  styles: string[];
  rank: number;
}

/** Los que se leen primero, repartidos por el mundo. El resto entra por tamaño. */
const FIRST = [
  'ET', 'BR', 'ML', 'JM', 'CO', 'JP', 'PE', 'NG', 'TR', 'rapa-nui', 'CU', 'IN', 'ZA', 'KR', 'TH', 'AR', 'ID', 'CD', 'CL', 'MX', 'GB', 'MA', 'AU', 'hawaii', 'US', 'GR', 'IR', 'NZ', 'PT',
  'tuva', 'MN', 'EG', 'DE', 'KE', 'CM', 'ZM', 'GH', 'SN', 'DZ', 'IS', 'NO', 'BO', 'TZ', 'PH', 'VN', 'CN', 'FR', 'IT', 'ES', 'CV', 'HT', 'TT', 'UY', 'VE', 'MG', 'AO', 'PK', 'GE', 'KZ', 'FI', 'CA', 'PG', 'RU',
];

export const LABELS: Label[] = PLACES.map((place): Label => {
  const styles = place.region ? REGION_SCENES[place.region] ?? [] : (SCENES[place.country] ?? []).map((s) => s.label);
  const at = FIRST.indexOf(place.id);
  const area = shapeOf(place.region ? null : place.country)?.area ?? 0;
  return { place, styles, rank: at >= 0 ? at : (styles.length ? 100 : 300) - Math.min(60, area * 6000) };
}).sort((a, b) => a.rank - b.rank);

export interface Line {
  text: string;
  /** Un estilo se escucha; un nombre abre el lugar. */
  style: boolean;
  /** Estilo destacado a escala mundial: se pulsa con más holgura. */
  marker?: boolean;
  x: number;
  y: number;
  width: number;
  size: number;
}
export interface Placed {
  label: Label;
  lines: Line[];
  align: 'center' | 'left';
  /** Caja completa, en píxeles. */
  box: [number, number, number, number];
}

export const FONT = "'Archivo Variable', 'Archivo', ui-sans-serif, sans-serif";
export const styleFont = (size: number) => `600 ${size}px ${FONT}`;
export const nameFont = (size: number) => `480 ${size}px ${FONT}`;

let ruler: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();
export function widthOf(text: string, font: string): number {
  const key = `${font}|${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    ruler ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!ruler) return text.length * 7;
    ruler.font = font;
    widths.set(key, (width = ruler.measureText(text).width));
  }
  return width;
}
/** Al llegar la fuente, lo medido con la de reserva ya no vale. */
export const forgetWidths = () => widths.clear();

type Box = [number, number, number, number];
export const clash = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
/** Junto a una búsqueda, cuántos países ajenos muestran sus estilos. */
const STYLED_BESIDE_RESULTS = 5;

export interface LabelOptions {
  /** Zonas donde no se escribe: los paneles, las portadas, el nombre grande. */
  blocked: Box[];
  width: number;
  height: number;
  /** Radio de la vista inicial, independiente del tamaño de los paneles. */
  world?: number;
  /** Siempre se nombra. */
  forced: Set<string>;
  /** Ya tiene su nombre en grande: no se repite. */
  hidden: Set<string>;
  /** Los que ya están a la vista tienen preferencia: al girar no parpadean. */
  shown: Set<string>;
  /** Hay resultados en el mapa: con el mundo a la vista, solo se nombran ellos; de cerca, los demás ubican y poco más. */
  results?: boolean;
  /** Solo nombres de país, sin estilos (en «Lo que escucho»). */
  names?: boolean;
  /** Cuántos nombres, como mucho, con el mundo a la vista. */
  most?: number;
  /** Solo estas escenas, por lugar: las que existían en un año. Quien no tenga ninguna no se nombra. */
  only?: Map<string, string[]>;
  /** Sube cada punto hasta el relieve (y el país levantado) cuando está activo el 3D. */
  raise?: (at: Vec) => Vec;
}

export function placeLabels(camera: Camera, axes: Axes, { blocked, width, height, world, forced, hidden, shown, results, names, only, raise, most: limit = 11 }: LabelOptions): Placed[] {
  const taken: Box[] = [...blocked];
  const out: Placed[] = [];
  let styled = 0;
  const near = camera.radius / (world ?? Math.max(300, Math.min(width, height) * 0.62));
  const worldView = near < 1.35;
  const weight = (l: Label) => (forced.has(l.place.id) ? -1000 : 0) + l.rank - (shown.has(l.place.id) ? 25 : 0);
  for (const label of [...LABELS].sort((a, b) => weight(a) - weight(b))) {
    const { place } = label;
    const styles = only ? only.get(place.id) ?? [] : label.styles;
    if (hidden.has(place.id)) continue;
    const must = forced.has(place.id);
    if (only && !must && !styles.length) continue;
    if (!must && worldView && (results || out.length >= limit)) break;
    const at = project(camera, axes, raise ? raise(place.at) : place.at);
    // Se conservan un poco más los que ya están visibles, sin dejar texto semitransparente en el borde.
    const minDepth = shown.has(place.id) ? 0.21 : 0.26;
    if (at.depth < minDepth || at.x < 0 || at.x > width || at.y < 0 || at.y > height) continue;
    if (!must && names && near < 1.5 && label.rank > 90) continue;
    const room = place.room * camera.radius;
    const dotted = room < 9;
    // Los que no tienen escena propia esperan a que te acerques; las islas, solo donde sobra mar.
    if (!must && !names && !styles.length && near < (dotted ? 1.05 : 1.7)) continue;
    const size = Math.round(
      names
        ? Math.min(16, Math.max(worldView ? 13 : 14, room * 0.28))
        : worldView
          ? Math.min(17, Math.max(width < 768 ? 13 : 15, room * 0.27))
          : Math.min(results && !must ? 15 : 21, Math.max(14, room * 0.3)),
    );
    // Pasados cinco países con estilos, el resto solo dice su nombre: hace falta saber qué rodea a los resultados.
    const plain = names || (results && !must && styled >= STYLED_BESIDE_RESULTS);
    const small = names ? size - 1 : width < 768 ? 11.5 : 13;
    // De lejos, un solo estilo por país y aire generoso para que respire el globo. Al acercarte salen los demás.
    const most = must ? 5 : near > 2.4 ? 5 : near >= 1.35 ? 3 : worldView ? 1 : room > 62 ? 2 : 1;
    const count = plain || !styles.length ? 0 : Math.max(1, Math.min(styles.length, must && dotted ? 3 : Math.floor((room * 1.1) / 24), most));
    const texts = styles.slice(0, count);
    const marker = worldView && width >= 768 && texts.length === 1;
    const lineHeight = marker ? 30 : size * 1.28;
    const all = Math.max(...texts.map((t) => widthOf(t, styleFont(size)) + (marker ? 32 : 0)), widthOf(place.name, nameFont(small)));
    const tall = texts.length * lineHeight + small * 1.25;
    const align = dotted && !marker ? 'left' : 'center';
    const left = align === 'left' ? at.x + 9 : at.x - all / 2;
    const top = align === 'left' ? at.y - (texts.length ? lineHeight * 0.52 : small * 0.65) : at.y - tall / 2;
    const air = worldView ? (width < 768 ? 8 : 10) : near < 2.2 ? 10 : 6;
    const box: Box = [left - air, top - air * 0.6, left + all + air, top + tall + air * 0.6];
    if (box[0] < 6 || box[2] > width - 6 || box[1] < 4 || box[3] > height - 4) continue;
    if (taken.some((b) => clash(b, box))) continue;
    taken.push(box);
    if (texts.length && !must) styled++;
    const x = align === 'left' ? left : at.x;
    const lines: Line[] = texts.map((text, i) => ({ text, style: true, marker, x, y: top + lineHeight * (i + 0.5), width: widthOf(text, styleFont(size)), size }));
    lines.push({ text: place.name, style: false, x, y: top + texts.length * lineHeight + small * 0.62, width: widthOf(place.name, nameFont(small)), size: small });
    out.push({ label, lines, align, box });
  }
  return out;
}

/** La línea que hay bajo el puntero. */
export function lineAt(placed: Placed[], x: number, y: number): { placed: Placed; line: Line } | undefined {
  for (const p of placed) {
    if (x < p.box[0] || x > p.box[2] || y < p.box[1] || y > p.box[3]) continue;
    for (const line of p.lines) {
      const left = p.align === 'left' ? line.x : line.x - line.width / 2;
      const margin = line.marker ? 16 : 6;
      const reach = line.marker ? 14 : line.size * 0.62 + 1;
      if (x >= left - margin && x <= left + line.width + margin && Math.abs(y - line.y) <= reach) return { placed: p, line };
    }
  }
  return undefined;
}
