import { axesOf, project, type Camera, type MusicRoute } from '@/lib/globe';
import type { Vec } from '@/lib/worldGeometry';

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
  shade: string;
}

const TRAIL_MS = 680;
interface JetPosition {
  x: number;
  y: number;
  heading: number;
  opacity: number;
}

/** La sombra, en el suelo: separa al avión del mapa y deja ver a qué altura va. */
function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, { heading, opacity }: JetPosition, tone: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.strokeStyle = tone;
  // Dos pasadas, la ancha más tenue: un borde blando sin el coste de un desenfoque.
  for (const [wide, alpha] of [[5, 0.16], [2.6, 0.3]]) {
    ctx.lineWidth = wide;
    ctx.globalAlpha = opacity * alpha;
    ctx.beginPath();
    ctx.moveTo(-9, 0);
    ctx.lineTo(9, 0);
    ctx.moveTo(-4, -10);
    ctx.lineTo(1, 0);
    ctx.lineTo(-4, 10);
    ctx.stroke();
  }
  ctx.restore();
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
      rings = [{ at, born: now, lasts: 1100, reach: 34 / Math.max(1, radius), power: 0.5 }];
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

    draw(ctx: CanvasRenderingContext2D, { camera, width, height, now, raise, color, shade }: Scene2d) {
      ctx.clearRect(0, 0, width, height);
      rings = rings.filter((r) => now - r.born < r.lasts);
      if (arc && now >= arc.end + TRAIL_MS) arc = null;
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
      // A tope: con puntas redondas, cada tramo de la estela se monta sobre el anterior y deja un nudo.
      ctx.lineCap = 'butt';
      if (arc) {
        const route = arc;
        const head = route.progress(now);
        const fade = Math.min(1, 1 - (now - route.end) / TRAIL_MS);
        // La altitud se reduce al acercar el mapa. Nunca quedamos por encima de la cámara.
        const high = Math.min(0.085, route.distance * 0.12, 70 / camera.radius);
        const point = (t: number): Vec => {
          const p = route.point(t);
          const lift = Math.sin(Math.PI * t);
          const r = 1 + lift * high + (1 - lift) * (Math.hypot(...raise(p)) - 1);
          return [p[0] * r, p[1] * r, p[2] * r];
        };
        const pieces = 12;
        for (let i = 0; i < pieces; i++) {
          const a = head * i / pieces;
          path(Array.from({ length: 7 }, (_, k) => point(a + head * k / (6 * pieces))));
          // Nace fina y tenue, y llega al avión con todo su color.
          const near = (i + 1) / pieces;
          stroke((0.14 + 0.8 * near ** 2) * fade, 0.8 + near);
        }
        const tip = at(point(head));
        if (tip && head < 1) {
          const before = project(camera, axes, point(Math.max(0, head - 0.002)));
          const after = project(camera, axes, point(Math.min(1, head + 0.002)));
          const heading = Math.atan2(after.y - before.y, after.x - before.x);
          const opacity = Math.max(0, Math.min(1, (now - route.start) / 140, (route.end - now) / 170));
          jet = { x: tip.x, y: tip.y, heading, opacity };
          const ground = at(raise(route.point(head)));
          if (ground) shadow(ctx, ground.x + 2, ground.y + 5, jet, shade);
        }
      }

      ctx.globalAlpha = 1;
      return jet;
    },
  };
}
