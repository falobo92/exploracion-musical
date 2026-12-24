import { dot, toLatLng, toVec, turn, type Vec, type View } from './worldGeometry';

/**
 * La cámara del globo, en perspectiva: mira un punto de la superficie (lat, lng), que cae en (x, y)
 * de la pantalla, desde una distancia de focal/radius radios, inclinada `tilt` hacia el horizonte.
 */
export interface Camera {
  lat: number;
  lng: number;
  /** Píxeles por radián en el punto enfocado. De lejos, el disco se ve algo menor (ver `discOf`). */
  radius: number;
  x: number;
  y: number;
  /** Inclinación en radianes: 0 mira de frente. */
  tilt: number;
  /** Distancia focal en píxeles. */
  focal: number;
}

/** Lo que se calcula una vez por cuadro. */
export interface Axes {
  /** Los tres ejes del punto enfocado: este, norte y hacia fuera. */
  right: Vec;
  up: Vec;
  front: Vec;
  /** Dónde está la cámara, en radios. */
  eye: Vec;
  sin: number;
  cos: number;
  /** Distancia de la cámara al punto enfocado. */
  d: number;
}

const RAD = Math.PI / 180;

export function axesOf({ lat, lng, tilt, focal, radius }: Camera): Axes {
  const [sa, ca, sg, cg] = [Math.sin(lat * RAD), Math.cos(lat * RAD), Math.sin(lng * RAD), Math.cos(lng * RAD)];
  const right: Vec = [-sg, cg, 0];
  const up: Vec = [-sa * cg, -sa * sg, ca];
  const front: Vec = [ca * cg, ca * sg, sa];
  const [sin, cos] = [Math.sin(tilt), Math.cos(tilt)];
  const d = focal / radius;
  const eye = [0, 1, 2].map((i) => front[i] * (1 + d * cos) - up[i] * d * sin) as Vec;
  return { right, up, front, eye, sin, cos, d };
}

/**
 * Punto del espacio (en radios) → pantalla. `depth` es 1 de frente, 0 en el horizonte y negativo
 * por detrás.
 */
export function project(camera: Camera, { right, up, front, eye, sin, cos, d }: Axes, point: ArrayLike<number>): { x: number; y: number; depth: number } {
  const rx = dot(right, point);
  const ry = dot(up, point);
  const rz = dot(front, point) - 1;
  // Lo que quedara detrás de la cámara se manda lejos, en su dirección.
  const scale = (camera.radius * d) / Math.max(d * 0.04, d + ry * sin - rz * cos);
  return { x: camera.x + rx * scale, y: camera.y - (ry * cos + rz * sin) * scale, depth: (dot(eye, point) - 1) / (Math.hypot(...eye) - 1) };
}

/** Pantalla → latitud y longitud. Fuera del globo, nada. */
export function unproject(camera: Camera, x: number, y: number): { lat: number; lng: number } | null {
  const { right, up, front, eye, sin, cos } = axesOf(camera);
  const u = (x - camera.x) / camera.focal;
  const v = (camera.y - y) / camera.focal;
  const ray = [0, 1, 2].map((i) => right[i] * u + up[i] * (v * cos + sin) + front[i] * (v * sin - cos));
  const a = dot(ray, ray);
  const b = dot(eye, ray);
  const rest = b * b - a * (dot(eye, eye) - 1);
  if (rest < 0) return null;
  const s = (-b - Math.sqrt(rest)) / a;
  return s < 0 ? null : toLatLng([0, 1, 2].map((i) => eye[i] + ray[i] * s) as Vec);
}

export const clampLat = (lat: number) => Math.max(-82, Math.min(82, lat));
const wrap = (lng: number) => turn(lng, 0);
export const smooth = (t: number) => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};

/** El radio en pantalla del disco entero, visto de frente. */
export const discOf = ({ radius, focal }: Pick<Camera, 'radius' | 'focal'>) => radius * Math.sqrt(focal / (focal + 2 * radius));
/** Y al revés: el radio de cámara con el que el disco mide eso. */
export const radiusForDisc = (disc: number, focal: number) => (disc * (disc + Math.hypot(disc, focal))) / focal;

/** El horizonte se mantiene casi de frente, incluso a la escala de una ciudad. */
export const tiltFor = (radius: number, world: number) => 9 * RAD * smooth(Math.log(radius / world / 1.18) / Math.log(3));

/** Cambia el tamaño dejando quieto lo que hay bajo el puntero (o llevándolo a `to`, si los dedos también se corrieron). */
export function zoomAt(camera: Camera, radius: number, x: number, y: number, tilt = camera.tilt, to = { x, y }): Camera {
  const held = unproject(camera, x, y);
  const plain = { ...camera, radius, tilt };
  if (!held) return plain;
  let next = plain;
  for (let i = 0; i < 6; i++) {
    const now = unproject(next, to.x, to.y);
    // Cerca del borde o de los polos la cuenta no converge: mejor no corregir que dar un salto.
    if (!now) return plain;
    next = { ...next, lat: clampLat(next.lat + held.lat - now.lat), lng: wrap(next.lng + turn(held.lng, now.lng)) };
  }
  const moved = Math.hypot(next.lat - camera.lat, turn(next.lng, camera.lng) * Math.cos(camera.lat * RAD));
  const fair = 8 + (Math.hypot(to.x - x, to.y - y) + Math.hypot(x - camera.x, y - camera.y) * Math.abs(radius / camera.radius - 1)) * 3 / (Math.min(radius, camera.radius) * RAD);
  return moved > fair ? plain : next;
}

/** Cuánta longitud gira por píxel según la latitud que se tomó: fijo durante todo el gesto, no se acelera al acercarse a un polo. */
export const gripOf = (lat: number) => Math.max(0.45, Math.cos(lat * RAD));

/** Gira arrastrando: el globo sigue al dedo. */
export function drag(camera: Camera, dx: number, dy: number, grip = gripOf(camera.lat)): Camera {
  const degrees = 1 / (camera.radius * RAD);
  return { ...camera, lat: clampLat(camera.lat + (dy * degrees) / Math.cos(camera.tilt)), lng: wrap(camera.lng - (dx * degrees) / grip) };
}

/** La velocidad con que se soltó, en px/ms: se mide en los últimos toques. iOS entrega varios en el mismo instante y entre dos sueltos salía cualquier cosa. */
export function fling(points: Array<{ x: number; y: number; at: number }>, released: number): { dx: number; dy: number } | null {
  const last = points.at(-1);
  if (!last || released - last.at > 60) return null;
  const first = points.find((p) => last.at - p.at <= 90)!;
  const time = last.at - first.at;
  if (time < 12) return null;
  const [dx, dy] = [(last.x - first.x) / time, (last.y - first.y) / time];
  const speed = Math.hypot(dx, dy);
  if (speed < 0.08) return null;
  const most = Math.min(1, 1.7 / speed);
  return { dx: dx * most, dy: dy * most };
}

/** Radio con el que un encuadre llena un hueco de ese tamaño. */
export function radiusFor(view: View, width: number, height: number, focal = height * 1.5): number {
  const half = Math.min(width, height) / 2;
  const angle = Math.min(view.radius, Math.PI / 2);
  return focal / Math.max(0.02, (focal * Math.sin(angle)) / half - (1 - Math.cos(angle)));
}

/** Arco menor de la esfera. También hay rumbo definido si los destinos son antípodas. */
export function greatCircle(from: Vec, to: Vec) {
  const cos = Math.min(1, Math.max(-1, dot(from, to)));
  const distance = Math.acos(cos);
  let tangent: Vec = [to[0] - cos * from[0], to[1] - cos * from[1], to[2] - cos * from[2]];
  if (Math.hypot(...tangent) < 1e-9) {
    tangent = Math.abs(from[2]) < 0.95 ? [-from[1], from[0], 0] : [0, -from[2], from[1]];
  }
  const length = Math.hypot(...tangent);
  const point = (t: number): Vec => {
    if (t <= 0) return from;
    if (t >= 1) return to;
    const a = Math.cos(t * distance);
    const b = Math.sin(t * distance) / length;
    return [from[0] * a + tangent[0] * b, from[1] * a + tangent[1] * b, from[2] * a + tangent[2] * b];
  };
  return { distance, point };
}

/** Avión y cámara comparten reloj y recorrido, también al cruzar el meridiano de 180°. */
export function musicRoute(from: Vec, to: Vec, start: number, lasts?: number) {
  const { distance, point } = greatCircle(from, to);
  if (distance < 1e-5) return null;
  const duration = lasts ?? Math.min(2800, 1000 + 1100 * Math.sqrt(distance));
  const end = start + duration;
  // Sale y llega sin tirones: la cámara, cuando lo acompaña, lleva este mismo ritmo.
  const progress = (now: number) => smooth((now - start) / duration);
  return { distance, point, start, end, progress };
}

export type MusicRoute = NonNullable<ReturnType<typeof musicRoute>>;

/** Camino entre dos cámaras, con un leve alejamiento en los viajes largos. */
export function flight(from: Camera, to: Camera): (t: number) => Camera {
  const a = toVec(from.lat, from.lng);
  const b = toVec(to.lat, to.lng);
  const { distance: way, point } = greatCircle(a, b);
  const far = Math.min(1, way / 1.4);
  const low = Math.min(from.radius, to.radius);
  return (t) => {
    const at = toLatLng(point(t));
    const zoom = Math.exp(Math.log(from.radius) * (1 - t) + Math.log(to.radius) * t);
    const dip = Math.sin(Math.PI * t) * far * 0.35;
    const mix = (p: number, q: number) => p + (q - p) * t;
    return {
      lat: at.lat,
      lng: at.lng,
      radius: zoom + (Math.min(zoom, low) * 0.8 - zoom) * dip,
      x: mix(from.x, to.x),
      y: mix(from.y, to.y),
      tilt: mix(from.tilt, to.tilt) * (1 - dip),
      focal: to.focal,
    };
  };
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Al enganchar la cámara en pleno vuelo, alcanza al avión sin saltar al aeropuerto de salida. */
export function trackFlight(route: MusicRoute, from: Camera, to: Camera, start: number) {
  const catchUp = Math.max(1, Math.min(700, route.end - start));
  const origin = toVec(from.lat, from.lng);
  return (now: number): Camera => {
    if (now >= route.end) return to;
    const progress = route.progress(now);
    const position = route.point(progress);
    const k = smooth((now - start) / catchUp);
    const { lat, lng } = toLatLng(k === 1 ? position : greatCircle(origin, position).point(k));
    const lift = Math.sin(progress * Math.PI) * Math.min(1, route.distance);
    return {
      ...to, lat: clampLat(lat), lng,
      radius: from.radius * (1 - k) + to.radius * (1 - lift * 0.35) * k,
      tilt: from.tilt * (1 - k) + to.tilt * (1 - lift) * k,
    };
  };
}
