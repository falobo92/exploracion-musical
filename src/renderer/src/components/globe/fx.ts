import { axesOf, project, smooth, type Camera, type MusicRoute } from '@/lib/globe';
import type { Vec } from '@/lib/worldGeometry';
import { rgbOf } from './color';

/**
 * El aro con el que empieza una canción y el vuelo de una a otra, en un
 * lienzo propio: así moverlos no obliga a pintar de nuevo el globo. El aro mide en píxeles, para que
 * de lejos no tape un continente.
 */

interface Ring {
  at: Vec;
  born: number;
  lasts: number;
  /** Radio final, en radianes. */
  reach: number;
  power: number;
}

export interface Scene2d {
  camera: Camera;
  width: number;
  height: number;
  now: number;
  /** Sube un punto hasta donde está dibujado el terreno. */
  raise: (at: Vec) => Vec;
  color: string;
  /** Hay una ruta dibujada en el suelo: el avión va por ella, no en paralelo. */
  low?: boolean;
}

/** Lo que la cola de la estela va por detrás del avión. Al aterrizar sigue su camino y se recoge en el destino. */
const lagOf = ({ start, end }: MusicRoute) => Math.min(620, (end - start) * 0.36);
/** Más corto que esto en pantalla, el avión sería un parpadeo: basta con el aro. */
export const SHORTEST = 28;
const TAIL_POINTS = 36;
interface JetPosition {
  x: number;
  y: number;
  heading: number;
  opacity: number;
  scale: number;
}
interface Spot {
  x: number;
  y: number;
}

/** La estela, de una pieza: una cinta que nace en nada y se ensancha hasta el avión. Por tramos se verían las costuras. */
function ribbon(ctx: CanvasRenderingContext2D, spots: Array<Spot | null>, width: number) {
  let run: Array<Spot & { half: number }> = [];
  const close = () => {
    if (run.length > 1) {
      const side = (sign: number) => run.map(({ x, y, half }, i) => {
        const a = run[Math.max(0, i - 1)];
        const b = run[Math.min(run.length - 1, i + 1)];
        const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return [x - (sign * half * (b.y - a.y)) / long, y + (sign * half * (b.x - a.x)) / long] as const;
      });
      ctx.beginPath();
      [...side(1), ...side(-1).reverse()].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.fill();
    }
    run = [];
  };
  spots.forEach((spot, i) => {
    if (spot) run.push({ x: spot.x, y: spot.y, half: (width / 2) * (i / (spots.length - 1)) });
    else close();
  });
  close();
}

const unit = ([x, y, z]: Vec): Vec => {
  const m = Math.hypot(x, y, z) || 1;
  return [x / m, y / m, z / m];
};

/** Si la esfera tapa un punto visto desde la cámara. */
function hidden(eye: Vec, p: Vec): boolean {
  const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  const t = Math.max(0, Math.min(1, -(eye[0] * d[0] + eye[1] * d[1] + eye[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
  return Math.hypot(eye[0] + d[0] * t, eye[1] + d[1] * t, eye[2] + d[2] * t) < 0.997;
}

export function createFx() {
  let rings: Ring[] = [];
  let arc: MusicRoute | null = null;

  return {
    get alive() {
      return rings.length > 0 || arc !== null;
    },
    /** Un solo aro que se abre desde el lugar al empezar una canción. */
    wave(at: Vec, radius: number, now: number) {
      rings = [{ at, born: now, lasts: 950, reach: 34 / Math.max(1, radius), power: 0.5 }];
    },
    get route() { return arc; },
    travel(route: MusicRoute | null) { arc = route; },
    /** Al pausar, conserva el punto de vuelo, sin mantener el bucle de animación. */
    still(now?: number) {
      const position = arc && now !== undefined && now < arc.end ? arc.point(arc.progress(now)) : undefined;
      rings = [];
      arc = null;
      return position;
    },

    draw(ctx: CanvasRenderingContext2D, { camera, width, height, now, raise, color, low }: Scene2d) {
      ctx.clearRect(0, 0, width, height);
      rings = rings.filter((r) => now - r.born < r.lasts);
      if (arc && now >= arc.end + lagOf(arc)) arc = null;
      const axes = axesOf(camera);
      const at = (p: Vec) => (hidden(axes.eye, p) ? null : project(camera, axes, p));
      const path = (points: Array<Vec>) => {
        let down = false;
        ctx.beginPath();
        for (const p of points) {
          const spot = at(p);
          if (spot && down) ctx.lineTo(spot.x, spot.y);
          else if (spot) ctx.moveTo(spot.x, spot.y);
          down = spot !== null;
        }
      };
      const stroke = (alpha: number, thin: number) => {
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha * 0.2;
        ctx.lineWidth = thin * 3.6;
        ctx.stroke();
        ctx.globalAlpha = alpha;
        ctx.lineWidth = thin;
        ctx.stroke();
      };
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const ring of rings) {
        const t = (now - ring.born) / ring.lasts;
        if (t < 0) continue;
        const r = ring.reach * (1 - (1 - t) ** 2);
        const [x, y, z] = ring.at;
        const east = unit(Math.abs(z) > 0.99 ? [1, 0, 0] : [-y, x, 0]);
        const north: Vec = [y * east[2] - z * east[1], z * east[0] - x * east[2], x * east[1] - y * east[0]];
        const [c, s] = [Math.cos(r), Math.sin(r)];
        path(Array.from({ length: 65 }, (_, i) => {
          const a = (i / 64) * Math.PI * 2;
          return raise([0, 1, 2].map((k) => ring.at[k] * c + (east[k] * Math.cos(a) + north[k] * Math.sin(a)) * s) as Vec);
        }));
        stroke(ring.power * Math.min(1, t * 6) * (1 - t) ** 1.5, 1.2);
      }

      let jet: JetPosition | null = null;
      if (arc && arc.distance * camera.radius >= SHORTEST) {
        const route = arc;
        const head = route.progress(now);
        const tail = route.progress(now - lagOf(route));
        // La altitud se reduce al acercar el mapa. Nunca quedamos por encima de la cámara.
        const high = low ? 0 : Math.min(0.07, route.distance * 0.1, 60 / camera.radius);
        const point = (t: number): Vec => {
          const p = route.point(t);
          const lift = Math.sin(Math.PI * t);
          const r = 1 + lift * high + (1 - lift) * (Math.hypot(...raise(p)) - 1);
          return [p[0] * r, p[1] * r, p[2] * r];
        };
        const spots = Array.from({ length: TAIL_POINTS }, (_, i) => at(point(tail + ((head - tail) * i) / (TAIL_POINTS - 1))));
        const first = spots.find(Boolean);
        const last = spots.findLast(Boolean);
        if (first && last && head > tail) {
          const fade = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
          // El mismo color sin opacidad: hacia `transparent`, que es negro, la cola se agrisa sobre un mapa claro.
          fade.addColorStop(0, `rgb(${rgbOf(color).map((c) => Math.round(c * 255)).join(' ')} / 0)`);
          fade.addColorStop(1, color);
          ctx.fillStyle = fade;
          ctx.globalAlpha = 0.22;
          ribbon(ctx, spots, 7);
          ctx.globalAlpha = 1;
          ribbon(ctx, spots, 2.2);
        }
        const tip = at(point(head));
        if (tip && head < 1) {
          const before = project(camera, axes, point(Math.max(0, head - 0.004)));
          const after = project(camera, axes, point(Math.min(1, head + 0.004)));
          // Crece al despegar y mengua al posarse: así se lee la altura sin dibujarle una sombra.
          const near = smooth(Math.min((now - route.start) / 240, (route.end - now) / 280));
          const lift = Math.sin(Math.PI * head) * Math.min(1, route.distance);
          jet = { x: tip.x, y: tip.y, heading: Math.atan2(after.y - before.y, after.x - before.x), opacity: near, scale: 0.5 + near * 0.5 + lift * 0.15 };
        }
      }

      ctx.globalAlpha = 1;
      return jet;
    },
  };
}
