import { axesOf, project, type Camera } from '@/lib/globe';
import { PLACES, angle, type Vec } from '@/lib/worldGeometry';
import { CITY_CODES } from './cities';
import { paintFlat } from './flat';
import { nameFont, styleFont, type Line, type Placed } from './labels';

/** Los colores del globo, leídos de las variables de la hoja de estilos. */
export interface Palette {
  accent: string;
  paper: string;
  /** Los del mapa plano. */
  sea: string;
  land: string;
  coast: string;
  border: string;
  grid: string;
  rim: string;
  light: string;
  halo: string;
  ink: string;
  soft: string;
  shade: string;
  /** El borde del país que suena. */
  playing: string;
}

/** `relief`: sobre arena y nieve el gris no se lee, así que todos los nombres van en tinta y con más halo. */
export function readPalette(el: Element, relief = false): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    accent: v('--accent'), paper: v('--paper'),
    sea: v('--globe-flat-sea'), land: v('--globe-flat-land'), coast: v('--globe-flat-coast'), border: v('--globe-flat-border'), grid: v('--globe-flat-grid'), rim: v('--globe-flat-rim'),
    light: v('--globe-light'), halo: v(relief ? '--globe-halo-relief' : '--globe-halo'), ink: v('--ink'), soft: v(relief ? '--ink' : '--ink-2'), shade: v('--globe-shade'), playing: v('--globe-playing'),
  };
}

/** Una ciudad que se puede tocar: con canciones de la búsqueda o con músicos de su país. */
export interface Spot {
  id: string;
  name: string;
  /** País, para encenderlo al pasar por encima. */
  place: string;
  at: Vec;
  count: number;
  /** Tamaño del nombre, si es la ciudad elegida. */
  size?: number;
}
export interface ShownSpot {
  spot: Spot;
  x: number;
  y: number;
  r: number;
  /** Es de donde viene lo que suena. */
  sounding?: boolean;
  /** Dónde va su nombre, si cabe. */
  name?: { x: number; size: number; width: number };
}
/** El punto crece con lo que hay en la ciudad, pero poco: el dato exacto lo da la etiqueta. */
export const spotSize = (count: number) => Math.min(8.5, 3.6 + Math.sqrt(Math.max(0, count - 1)) * 1.15);

export interface Picture {
  camera: Camera;
  width: number;
  height: number;
  palette: Palette;
  /** Cuánto escuchas cada país, de 0 a 1. */
  heat: Map<string, number>;
  /** Encendidos: el elegido o los de los resultados. */
  lit: Set<string>;
  found: Set<string>;
  hover: string | null;
  playing?: string | null;
  /** En «Lo que escucho» solo brillan los lugares escuchados. */
  quiet?: boolean;
  /** Sin ningún punto: los lugares ya llevan su marcador. */
  bare?: boolean;
  labels: Array<{ placed: Placed; alpha: number }>;
  /** Ciudades con canciones o músicos: se tocan. */
  spots: ShownSpot[];
  hoverSpot: string | null;
  hoverLine: Line | null;
  /** Solo la capa superior (puntos y etiquetas): debajo ya pinta una escena WebGL. */
  overlay?: boolean;
  /** La escena trae sus luces de ciudad: solo se marcan los lugares sin ciudades. */
  lights?: boolean;
  /** Paradas en orden, unidas por el camino más corto. */
  route?: Vec[];
  /** Sube cada punto hasta el relieve. */
  raise?: (at: Vec) => Vec;
}

/** La ruta entre paradas: un trazo claro con su sombra, para que se lea igual sobre arena que sobre mar. */
function paintRoute(ctx: CanvasRenderingContext2D, { camera, palette }: Picture, stops: Vec[]) {
  const axes = axesOf(camera);
  ctx.beginPath();
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]];
    const far = angle(a, b);
    if (far < 1e-4) continue;
    const steps = Math.max(8, Math.ceil(far * 40));
    let down = false;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [p, q] = [Math.sin((1 - t) * far) / Math.sin(far), Math.sin(t * far) / Math.sin(far)];
      // Se levanta un poco a mitad de camino: es un vuelo, no una frontera.
      const lift = 1 + Math.sin(Math.PI * t) * Math.min(0.07, far * 0.09);
      const at = project(camera, axes, [0, 1, 2].map((n) => (a[n] * p + b[n] * q) * lift) as Vec);
      const seen = at.depth > 0.06;
      if (seen && down) ctx.lineTo(at.x, at.y);
      else if (seen) ctx.moveTo(at.x, at.y);
      down = seen;
    }
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.shade;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = palette.ink;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export function paint(ctx: CanvasRenderingContext2D, picture: Picture) {
  const { camera, width, height, palette, heat, lit, found, hover, playing, quiet, bare, labels, spots, hoverSpot, hoverLine, overlay, lights, route, raise } = picture;
  const { radius } = camera;
  const axes = axesOf(camera);
  const whole = Math.PI * 2;
  ctx.clearRect(0, 0, width, height);
  if (!overlay) paintFlat(ctx, { camera, width, height, palette, heat, lit, found, hover, playing });

  if (route && route.length > 1) paintRoute(ctx, picture, route);

  // Un punto por lugar. En el relieve las ciudades ya brillan solas: solo quedan regiones e islas sin ciudad.
  const glow = Math.min(1, 0.45 + radius / 900);
  // En un globo chico, como el del teléfono, los puntos se achican para no taparlo.
  const small = Math.max(0.45, Math.min(1, radius / 450));
  const named = new Set(labels.filter((l) => l.placed.align === 'center' && l.alpha > 0.4).map((l) => l.placed.label.place.id));
  for (const place of bare ? [] : PLACES) {
    if (named.has(place.id)) continue;
    if (lights && !place.region && CITY_CODES.has(place.country)) continue;
    const p = project(camera, axes, raise ? raise(place.at) : place.at);
    if (p.depth < 0.08 || p.x < -9 || p.x > width + 9 || p.y < -9 || p.y > height + 9) continue;
    const on = lit.has(place.id);
    if (on && place.room * radius > 9) continue;
    const strong = on || hover === place.id || (heat.get(place.id) ?? 0) > 0;
    if (quiet && !strong && place.room * radius > 9) continue;
    ctx.fillStyle = on || hover === place.id ? palette.ink : palette.light;
    // Sobre el relieve cada luz tiene su halo; en el plano son puntos limpios.
    if (lights) {
      ctx.globalAlpha = (quiet && !strong ? 0 : 0.16) * Math.min(1, p.depth * 2);
      ctx.beginPath();
      ctx.arc(p.x, p.y, on ? 15 : (strong ? 9 : 6.5) * glow, 0, whole);
      ctx.fill();
    }
    ctx.globalAlpha = Math.min(1, 0.35 + p.depth) * (quiet && !strong ? 0.4 : 1);
    ctx.beginPath();
    ctx.arc(p.x, p.y, on ? 5.5 : strong ? 3 : (1.4 + 0.5 * glow) * small, 0, whole);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // De menor a mayor: donde se juntan, manda la que más tiene.
  for (let i = spots.length - 1; i >= 0; i--) {
    const { spot, x, y, r, sounding } = spots[i];
    // La que suena ya lleva su propio punto, en la capa de abajo.
    if (sounding) continue;
    const over = hoverSpot === spot.id;
    ctx.fillStyle = palette.shade;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.arc(x, y, r + 2, 0, whole);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.ink;
    ctx.beginPath();
    ctx.arc(x, y, over ? r + 1.5 : r, 0, whole);
    ctx.fill();
  }
  ctx.textAlign = 'left';
  for (const { spot, y, name } of spots) {
    if (!name) continue;
    ctx.font = styleFont(name.size);
    ctx.strokeStyle = palette.halo;
    ctx.lineWidth = 3.4;
    ctx.strokeText(spot.name, name.x, y);
    ctx.fillStyle = palette.ink;
    ctx.fillText(spot.name, name.x, y);
  }
  for (const { placed, alpha } of labels) {
    if (alpha < 0.02 || placed.box[0] < 2 || placed.box[2] > width - 2) continue;
    ctx.textAlign = placed.align;
    // Con una búsqueda en el mapa, los estilos de otros países acompañan; los que mandan son los resultados.
    const share = found.size > 0 && !found.has(placed.label.place.id) && !found.has(placed.label.place.country) ? 0.62 : 1;
    const inside = placed.align === 'center' && lit.has(placed.label.place.id);
    for (const line of placed.lines) {
      const over = hoverLine !== null && hoverLine.text === line.text && Math.abs(hoverLine.y - line.y) < 2 && Math.abs(hoverLine.x - line.x) < 2;
      const strong = (line.style || inside || over ? alpha : alpha * 0.96) * (over ? 1 : share);
      ctx.font = line.style ? styleFont(line.size) : nameFont(line.size);
      // Dos trazos en vez de una sombra difusa: se lee igual sobre el relieve y cuesta mucho menos.
      ctx.strokeStyle = palette.halo;
      ctx.globalAlpha = strong * 0.62;
      ctx.lineWidth = 6;
      ctx.strokeText(line.text, line.x, line.y);
      ctx.globalAlpha = strong;
      ctx.lineWidth = 3;
      ctx.strokeText(line.text, line.x, line.y);
      ctx.fillStyle = over || line.style || inside ? palette.ink : palette.soft;
      ctx.fillText(line.text, line.x, line.y);
      if (over && line.style) {
        const left = placed.align === 'left' ? line.x : line.x - line.width / 2;
        ctx.fillRect(left, line.y + line.size * 0.56, line.width, 1.5);
      }
    }
  }
  ctx.globalAlpha = 1;
}
