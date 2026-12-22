import { angle, dot, toLatLng, toVec, turn, type Vec, type View } from './worldGeometry';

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
const smooth = (t: number) => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};

/** El radio en pantalla del disco entero, visto de frente. */
export const discOf = ({ radius, focal }: Pick<Camera, 'radius' | 'focal'>) => radius * Math.sqrt(focal / (focal + 2 * radius));
/** Y al revés: el radio de cámara con el que el disco mide eso. */
export const radiusForDisc = (disc: number, focal: number) => (disc * (disc + Math.hypot(disc, focal))) / focal;

/** De lejos se mira de frente; al acercarse a un país la cámara se tumba y aparece el horizonte. */
export const tiltFor = (radius: number, world: number) => 34 * RAD * smooth(Math.log(radius / world / 1.08) / Math.log(2.1));

/** Cambia el tamaño dejando quieto lo que hay bajo el puntero. */
export function zoomAt(camera: Camera, radius: number, x: number, y: number, tilt = camera.tilt): Camera {
  const held = unproject(camera, x, y);
  let next = { ...camera, radius, tilt };
  if (!held) return next;
  for (let i = 0; i < 6; i++) {
    const now = unproject(next, x, y);
    if (!now) break;
    next = { ...next, lat: clampLat(next.lat + held.lat - now.lat), lng: wrap(next.lng + turn(held.lng, now.lng)) };
  }
  return next;
}

/** Gira arrastrando: el globo sigue al dedo. */
export function drag(camera: Camera, dx: number, dy: number): Camera {
  const degrees = 1 / (camera.radius * RAD);
  return { ...camera, lat: clampLat(camera.lat + (dy * degrees) / Math.cos(camera.tilt)), lng: wrap(camera.lng - (dx * degrees) / Math.max(0.35, Math.cos(camera.lat * RAD))) };
}

/** Radio con el que un encuadre llena un hueco de ese tamaño. */
export function radiusFor(view: View, width: number, height: number, focal = height * 1.5): number {
  const half = Math.min(width, height) / 2;
  const angle = Math.min(view.radius, Math.PI / 2);
  return focal / Math.max(0.02, (focal * Math.sin(angle)) / half - (1 - Math.cos(angle)));
}

/** Camino entre dos cámaras: por el círculo máximo y, si es largo, alejándose e inclinándose a mitad de viaje. */
export function flight(from: Camera, to: Camera): (t: number) => Camera {
  const a = toVec(from.lat, from.lng);
  const b = toVec(to.lat, to.lng);
  const way = angle(a, b);
  const far = Math.min(1, way / 1.4);
  const low = Math.min(from.radius, to.radius);
  return (t) => {
    const at = way < 1e-6 ? { lat: to.lat, lng: to.lng } : toLatLng([0, 1, 2].map((i) => (Math.sin((1 - t) * way) * a[i] + Math.sin(t * way) * b[i]) / Math.sin(way || 1)) as Vec);
    const zoom = Math.exp(Math.log(from.radius) * (1 - t) + Math.log(to.radius) * t);
    const dip = Math.sin(Math.PI * t) * far * 0.35;
    const mix = (p: number, q: number) => p + (q - p) * t;
    return {
      lat: at.lat,
      lng: at.lng,
      radius: zoom + (Math.min(zoom, low) * 0.8 - zoom) * dip,
      x: mix(from.x, to.x),
      y: mix(from.y, to.y),
      tilt: mix(from.tilt, to.tilt) + Math.sin(Math.PI * t) * far * 0.2,
      focal: to.focal,
    };
  };
}

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
