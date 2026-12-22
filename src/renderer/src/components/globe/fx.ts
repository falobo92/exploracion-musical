import { axesOf, project, type Camera } from '@/lib/globe';
import { angle, type Vec } from '@/lib/worldGeometry';

/**
 * El punto del lugar que suena, el aro con el que empieza y el arco de una canción a otra, en un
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
  core: string;
  shade: string;
  /** El punto exacto de lo que suena: queda marcado, quieto, aunque esté en pausa. */
  place?: Vec;
}

const ARC_MS = 2600;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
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
  let arc: { from: Vec; to: Vec; born: number } | null = null;

  return {
    get alive() {
      return rings.length > 0 || arc !== null;
    },
    /** Un solo aro que se abre desde el lugar al empezar una canción. */
    wave(at: Vec, radius: number, now: number) {
      rings = [{ at, born: now, lasts: 1100, reach: 34 / Math.max(1, radius), power: 0.5 }];
    },
    arc(from: Vec, to: Vec, now: number) {
      const way = angle(from, to);
      if (way > 0.02 && way < 3.1) arc = { from, to, born: now };
    },
    /** En pausa nada se mueve. */
    still() {
      rings = [];
      arc = null;
    },

    draw(ctx: CanvasRenderingContext2D, { camera, width, height, now, raise, color, core, shade, place }: Scene2d) {
      ctx.clearRect(0, 0, width, height);
      rings = rings.filter((r) => now - r.born < r.lasts);
      if (arc && now - arc.born >= ARC_MS) arc = null;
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

      if (arc) {
        const age = now - arc.born;
        const head = ease(Math.min(1, age / 1250));
        const fade = Math.max(0, Math.min(1, (ARC_MS - age) / 900));
        const way = angle(arc.from, arc.to);
        const high = Math.min(0.24, way * 0.17);
        const { from, to } = arc;
        const point = (t: number): Vec => {
          const r = (1.008 + Math.sin(Math.PI * t) * high) / Math.sin(way);
          return [0, 1, 2].map((k) => (Math.sin((1 - t) * way) * from[k] + Math.sin(t * way) * to[k]) * r) as Vec;
        };
        // Por tramos, para que la cola se apague.
        const pieces = 12;
        for (let i = 0; i < pieces; i++) {
          const [a, b] = [(head * i) / pieces, (head * (i + 1)) / pieces];
          path([0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => point(a + ((b - a) * k) / 8)));
          stroke((0.15 + 0.85 * ((i + 1) / pieces) ** 2) * fade, 1.6);
        }
        const tip = at(point(head));
        if (tip && head < 1) {
          ctx.globalAlpha = fade;
          ctx.fillStyle = core;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const mark = place && at(raise(place));
      if (mark && mark.depth > 0.1) {
        for (const [size, tone] of [[8.5, shade], [6.5, core], [4.8, color]] as const) {
          ctx.fillStyle = tone;
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(mark.x, mark.y, size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },
  };
}
