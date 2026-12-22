/**
 * El mapa plano y esquemático, en Canvas 2D: tintas lisas, costas nítidas, fronteras finas y una
 * retícula discreta, con la misma cámara que el relieve. Es la vista liviana, la que se ve mientras
 * el relieve se prepara y la que queda sin WebGL.
 */

import { axesOf, type Axes, type Camera } from '@/lib/globe';
import { SHAPES, detailFor, toVec, type Trace, type Vec } from '@/lib/worldGeometry';
import type { Palette } from './paint';

/** El borde del país que suena, en píxeles: la línea y la sombra que la despega del desierto o de la nieve. */
export const SOUND_LINE = 1.6;
export const SOUND_CASE = 4;
/** De lejos, los islotes y fiordos son una maraña: se trazan los que ocupan algo en pantalla (y siempre el mayor). */
export function worthTracing<T>(parts: T[], radiusOf: (part: T) => number, cameraRadius: number): T[] {
  const most = Math.max(...parts.map(radiusOf));
  return parts.filter((part) => radiusOf(part) === most || radiusOf(part) * cameraRadius > 24);
}

export interface FlatPicture {
  camera: Camera;
  width: number;
  height: number;
  palette: Palette;
  heat: Map<string, number>;
  lit: Set<string>;
  found: Set<string>;
  hover: string | null;
  playing?: string | null;
}

/** Meridianos y paralelos cada 30°. */
const GRATICULE: Float32Array[] = [
  ...Array.from({ length: 12 }, (_, i) => Array.from({ length: 81 }, (_, j) => toVec(-80 + j * 2, -180 + i * 30))),
  ...[-60, -30, 0, 30, 60].map((lat) => Array.from({ length: 181 }, (_, j) => toVec(lat, -180 + j * 2))),
].map((line) => Float32Array.from(line.flat()));

/** Lo que del mundo se ve desde la cámara: proyecta deprisa y sabe dónde está el horizonte. */
function lens(camera: Camera, axes: Axes) {
  const { right, up, front, eye, sin, cos, d } = axes;
  const far = Math.hypot(...eye);
  const [nx, ny, nz] = [eye[0] / far, eye[1] / far, eye[2] / far];
  /* El horizonte es un círculo de centro n/far y radio `rim`. */
  const near = 1 / far;
  const rim = Math.sqrt(1 - near * near);
  const k = camera.radius * d;
  const out = { x: 0, y: 0, hidden: false };
  return {
    out,
    n: [nx, ny, nz] as Vec,
    /** Ángulo desde el centro de la vista hasta el horizonte. */
    reach: Math.acos(near),
    /** Proyecta un punto de la superficie; si está detrás del horizonte, lo lleva a su borde. */
    at(x: number, y: number, z: number) {
      const along = x * nx + y * ny + z * nz;
      out.hidden = along < near;
      if (out.hidden) {
        const [vx, vy, vz] = [x - nx * along, y - ny * along, z - nz * along];
        const s = rim / (Math.hypot(vx, vy, vz) || 1);
        x = nx * near + vx * s;
        y = ny * near + vy * s;
        z = nz * near + vz * s;
      }
      const rx = right[0] * x + right[1] * y + right[2] * z;
      const ry = up[0] * x + up[1] * y + up[2] * z;
      const rz = front[0] * x + front[1] * y + front[2] * z - 1;
      const scale = k / Math.max(d * 0.04, d + ry * sin - rz * cos);
      out.x = camera.x + rx * scale;
      out.y = camera.y - (ry * cos + rz * sin) * scale;
      return out;
    },
    /** El contorno del disco. */
    disc(ctx: CanvasRenderingContext2D) {
      const side = Math.hypot(ny, nx) || 1;
      const a: Vec = [-ny / side, nx / side, 0];
      const b: Vec = [ny * a[2] - nz * a[1], nz * a[0] - nx * a[2], nx * a[1] - ny * a[0]];
      ctx.beginPath();
      for (let i = 0; i <= 180; i++) {
        const [c, s] = [Math.cos((i / 90) * Math.PI) * rim, Math.sin((i / 90) * Math.PI) * rim];
        const p = this.at(nx * near + a[0] * c + b[0] * s, ny * near + a[1] * c + b[1] * s, nz * near + a[2] * c + b[2] * s);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      }
    },
  };
}

type Lens = ReturnType<typeof lens>;

/** Añade un contorno cerrado, saltando los puntos que caen en el mismo píxel. */
function outline(ctx: CanvasRenderingContext2D, { points }: Trace, view: Lens) {
  let lx = -1e9;
  let ly = -1e9;
  for (let i = 0; i < points.length; i += 3) {
    const p = view.at(points[i], points[i + 1], points[i + 2]);
    if (i && Math.abs(p.x - lx) + Math.abs(p.y - ly) < 0.8) continue;
    if (i) ctx.lineTo(p.x, p.y);
    else ctx.moveTo(p.x, p.y);
    lx = p.x;
    ly = p.y;
  }
  ctx.closePath();
}

/** Añade una línea abierta, cortada en el horizonte. */
function line(ctx: CanvasRenderingContext2D, points: Float32Array, view: Lens) {
  let down = false;
  let lx = 0;
  let ly = 0;
  for (let i = 0; i < points.length; i += 3) {
    const p = view.at(points[i], points[i + 1], points[i + 2]);
    if (p.hidden) {
      down = false;
      continue;
    }
    if (down && i < points.length - 3 && Math.abs(p.x - lx) + Math.abs(p.y - ly) < 0.8) continue;
    if (down) ctx.lineTo(p.x, p.y);
    else ctx.moveTo(p.x, p.y);
    down = true;
    lx = p.x;
    ly = p.y;
  }
}

/** Cómo se rellena un país marcado: el elegido se aclara, lo escuchado se entibia. */
export function markOf(palette: Palette, on: boolean, warm: number, over: boolean, some = false): [tone: string, alpha: number] {
  if (on) return [palette.ink, 0.2];
  // Lo que suena ahora manda sobre los demás resultados.
  if (some && warm < 0.33) return [palette.ink, over ? 0.2 : 0.13];
  if (warm) return [palette.accent, Math.min(0.55, warm * 0.55) + (over ? 0.1 : 0)];
  return [palette.ink, 0.08];
}

export function paintFlat(ctx: CanvasRenderingContext2D, { camera, width, height, palette, heat, lit, found, hover, playing }: FlatPicture) {
  const view = lens(camera, axesOf(camera));
  // Con dos píxeles de error basta para un mapa esquemático, y son la mitad de puntos.
  const detail = detailFor(camera.radius * 0.5);
  /** Lo que está por detrás del horizonte o fuera de la pantalla ni se proyecta. */
  const seen = ({ center, radius }: Trace) => {
    if (center[0] * view.n[0] + center[1] * view.n[1] + center[2] * view.n[2] < Math.cos(Math.min(Math.PI, view.reach + radius))) return false;
    const p = view.at(center[0], center[1], center[2]);
    const room = camera.radius * radius * 1.6 + 4;
    return p.x > -room && p.x < width + room && p.y > -room && p.y < height + room;
  };
  const stroke = (color: string, size: number, alpha = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.globalAlpha = alpha;
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  ctx.lineJoin = 'round';

  view.disc(ctx);
  ctx.fillStyle = palette.sea;
  ctx.fill();

  ctx.beginPath();
  for (const points of GRATICULE) line(ctx, points, view);
  stroke(palette.grid, 1, 0.16);

  const visible = detail.lands.map((traces) => traces.filter(seen));
  /* Los cientos de islotes cuestan más que los continentes: van como puntos. */
  const specks: Trace[] = [];
  ctx.beginPath();
  for (const traces of visible) {
    for (const t of traces) {
      if (t.radius * camera.radius < 2.5) specks.push(t);
      else outline(ctx, t, view);
    }
  }
  ctx.fillStyle = palette.land;
  ctx.fill();
  stroke(palette.coast, 0.9);
  ctx.fillStyle = palette.coast;
  for (const { center, radius } of specks) {
    const p = view.at(center[0], center[1], center[2]);
    const size = Math.max(1, radius * camera.radius);
    if (!p.hidden) ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
  }

  /* Lo escuchado, lo señalado y lo elegido, que va al final para que mande. */
  const marked = SHAPES.map((shape, i) => ({ i, on: lit.has(shape.code ?? ''), some: found.has(shape.code ?? ''), warm: heat.get(shape.code ?? '') ?? 0, over: hover === shape.code }))
    .filter((m) => SHAPES[m.i].code && visible[m.i].length && (m.on || m.some || m.warm || m.over))
    .sort((a, b) => Number(a.on) - Number(b.on));
  for (const { i, on, some, warm, over } of marked) {
    ctx.beginPath();
    for (const t of visible[i]) outline(ctx, t, view);
    [ctx.fillStyle, ctx.globalAlpha] = markOf(palette, on, warm, over, some);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.beginPath();
  for (const t of detail.borders) if (seen(t)) line(ctx, t.points, view);
  stroke(palette.border, 0.9);
  for (const { i, on, some } of marked) {
    if ((!on && !some) || SHAPES[i].code === playing) continue;
    ctx.beginPath();
    for (const t of visible[i]) outline(ctx, t, view);
    stroke(palette.ink, on ? 1.7 : 1, on ? 1 : 0.55);
  }

  const heard = playing ? SHAPES.findIndex((shape) => shape.code === playing) : -1;
  if (heard >= 0) {
    ctx.beginPath();
    for (const t of worthTracing(visible[heard], (part) => part.radius, camera.radius)) outline(ctx, t, view);
    stroke(palette.shade, SOUND_CASE, 0.55);
    stroke(palette.playing, SOUND_LINE);
  }

  view.disc(ctx);
  stroke(palette.rim, 1);
}
