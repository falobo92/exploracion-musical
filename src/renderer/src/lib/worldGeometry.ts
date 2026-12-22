import { feature, mesh, neighbors } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/countries-50m.json';
import { REGIONS } from '@shared/regions';
import { COUNTRIES, countryByCode, countryByName, countryByNumeric, type ContinentCode } from '@/data/countries';

/**
 * La geometría del globo, sin nada de pantalla: qué trozo de tierra es de cada país, dónde va su
 * nombre, qué se encuadra al elegirlo y quiénes son sus vecinos. Todo sobre la esfera: así no hay
 * corte del mundo, y Rapa Nui, Fiyi o Chukotka quedan donde están.
 */

const RAD = Math.PI / 180;

export type Vec = [number, number, number];

export const toVec = (lat: number, lng: number): Vec => {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lng * RAD), c * Math.sin(lng * RAD), Math.sin(lat * RAD)];
};
export const toLatLng = ([x, y, z]: Vec): { lat: number; lng: number } => ({ lat: Math.asin(Math.max(-1, Math.min(1, z))) / RAD, lng: Math.atan2(y, x) / RAD });
export const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Ángulo entre dos puntos de la esfera, en radianes. */
export const angle = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const unit = (v: Vec): Vec => {
  const m = Math.hypot(...v) || 1;
  return [v[0] / m, v[1] / m, v[2] / m];
};

/** Diferencia de longitudes, entre −180 y 180. */
export const turn = (lng: number, from: number) => ((((lng - from + 180) % 360) + 360) % 360) - 180;

/* ─────────────── De quién es cada trozo ─────────────── */

const NAME_FIXES: Record<string, string> = { Somaliland: 'SO', 'N. Cyprus': 'CY', Kosovo: 'XK', 'Indian Ocean Ter.': 'AU', 'Siachen Glacier': 'IN', 'Ashmore and Cartier Is.': 'AU' };

type World = Topology<{ countries: GeometryCollection<{ name: string }> }>;
type Land = Feature<Geometry, { name: string }>;
const topology = world as unknown as World;
const landsOf = (t: World) => (feature(t, t.objects.countries) as FeatureCollection<Geometry, { name: string }>).features;
const codeOf = (f: Land) => countryByNumeric(f.id as string)?.code ?? NAME_FIXES[f.properties.name] ?? countryByName(f.properties.name)?.code;
const polygonsOf = (g: Geometry): Position[][][] => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []);

const LANDS = landsOf(topology);
const CODES = LANDS.map(codeOf);

/** El casquete que cubre unos puntos: su centro y su radio, en radianes. */
interface Cap {
  center: Vec;
  radius: number;
}
function capOf(points: Vec[]): Cap {
  const center = unit(points.reduce<Vec>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]));
  return { center, radius: points.reduce((r, p) => Math.max(r, angle(center, p)), 0) };
}
/** El casquete más justo (Bădoiu–Clarkson): el centro se corre hacia el punto más lejano, cada vez menos. */
function tightCap(points: Vec[]): Cap {
  let { center } = capOf(points);
  for (let i = 1; i <= 60; i++) {
    const far = points.reduce((a, p) => (dot(center, p) < dot(center, a) ? p : a));
    center = unit([0, 1, 2].map((k) => center[k] + (far[k] - center[k]) / (i + 1)) as Vec);
  }
  return { center, radius: points.reduce((r, p) => Math.max(r, angle(center, p)), 0) };
}
const vecsOf = (ring: Position[], every = 1) => ring.filter((_, i) => i % every === 0).map(([lng, lat]) => toVec(lat, lng));

export interface Shape {
  /** ISO de dos letras; sin él, el trozo no es de ningún país de la app (Antártida, zonas en disputa). */
  code?: string;
  name: string;
  /** Polígonos en [longitud, latitud], con todo el detalle: para saber qué hay bajo el puntero. */
  polygons: Position[][][];
  /** Por cada polígono, el casquete que lo cubre y su superficie. */
  caps: Array<Cap & { area: number }>;
  /** La parte principal del país, sin sus islas lejanas: lo que se encuadra. */
  main: Cap;
  /** Superficie, en fracción de la esfera. */
  area: number;
  /** El punto más interior: ahí va el nombre. `room` son los radianes que hay hasta el borde. */
  label: { lat: number; lng: number; room: number };
}

/**
 * Los territorios que el atlas dibuja como parte de otro país (Guayana Francesa, Reunión, Tokelau)
 * tienen su propia música: su trozo de mapa es suyo. Devuelve, por cada polígono, de qué forma es.
 */
const { parts, ownerOf } = (() => {
  const drawn = new Set(CODES.filter(Boolean));
  const orphans = COUNTRIES.filter((c) => !drawn.has(c.code) && c.continent !== 'AN');
  const list: Array<{ code?: string; name: string; polygons: Position[][][] }> = [];
  const index = new Map<string, number>();
  const owner = LANDS.map((f, i) => {
    const code = CODES[i];
    const home = countryByCode(code);
    return polygonsOf(f.geometry).map((polygon) => {
      const at = toLatLng(capOf(polygon[0].map(([lng, lat]) => toVec(lat, lng))).center);
      const near = (c: { lat: number; lng: number }, degrees: number) => Math.abs(turn(at.lng, c.lng)) < degrees && Math.abs(at.lat - c.lat) < degrees;
      const gap = (c: { lat: number; lng: number }) => Math.hypot(turn(at.lng, c.lng), at.lat - c.lat);
      const own = home && !near(home, 15) ? orphans.filter((c) => near(c, 3)).sort((a, b) => gap(a) - gap(b))[0] : undefined;
      const id = own?.code ?? code ?? f.properties.name;
      if (!index.has(id)) index.set(id, list.push({ code: own?.code ?? code, name: own?.name ?? home?.name ?? f.properties.name, polygons: [] }) - 1);
      const at_ = index.get(id)!;
      list[at_].polygons.push(polygon);
      return at_;
    });
  });
  return { parts: list, ownerOf: owner };
})();

/* ─────────────── Superficie, centro y sitio para el nombre ─────────────── */

/** Superficie de un anillo sobre la esfera, en fracción del total. */
function areaOf(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [a, b] = [ring[i], ring[i + 1]];
    sum += turn(b[0], a[0]) * RAD * (2 + Math.sin(a[1] * RAD) + Math.sin(b[1] * RAD));
  }
  const area = Math.abs(sum / 2) / (4 * Math.PI);
  // Un anillo que rodea el polo encierra el resto.
  return Math.min(area, 1 - area);
}

function insideFlat(x: number, y: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    if (pts[i][1] > y !== pts[j][1] > y && x < ((pts[j][0] - pts[i][0]) * (y - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) inside = !inside;
  }
  return inside;
}

/** El punto interior más alejado del borde, buscado en una rejilla sobre el plano tangente. */
function roomiest(ring: Position[], { center }: Cap): Shape['label'] {
  const home = toLatLng(center);
  const k = Math.cos(home.lat * RAD) || 1;
  const flat = ring.map(([lng, lat]): [number, number] => [turn(lng, home.lng) * k, lat - home.lat]);
  // En contornos muy detallados basta con uno de cada varios puntos.
  const every = Math.max(1, Math.floor(flat.length / 160));
  const edge = flat.filter((_, i) => i % every === 0);
  const xs = edge.map((p) => p[0]);
  const ys = edge.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const steps = 14;
  let best = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, room: 0 };
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * j) / steps;
      if (!insideFlat(x, y, edge)) continue;
      let room = Infinity;
      // Un nombre es ancho y bajo: la distancia vertical importa menos.
      for (const [px, py] of edge) room = Math.min(room, Math.hypot(px - x, (py - y) * 2.2));
      if (room > best.room) best = { x, y, room };
    }
  }
  return { lat: best.y + home.lat, lng: turn(best.x / k + home.lng, 0), room: best.room * RAD };
}

export const SHAPES: Shape[] = parts.map(({ code, name, polygons }) => {
  const caps = polygons.map(([ring]) => ({ ...capOf(vecsOf(ring)), area: areaOf(ring) }));
  const lead = caps.reduce((a, c, i) => (c.area > caps[a].area ? i : a), 0);
  // Solo lo grande: Francia es Francia, no Francia con sus islas; Estados Unidos, sin Alaska.
  const main = tightCap(polygons.filter((_, i) => caps[i].area >= caps[lead].area * 0.2).flatMap(([ring]) => vecsOf(ring, Math.ceil(ring.length / 300))));
  return { code, name, polygons, caps, main, area: caps.reduce((sum, c) => sum + c.area, 0), label: roomiest(polygons[lead][0], caps[lead]) };
});

const byCode = new Map(SHAPES.map((s, i) => [s.code, i]));
export const shapeOf = (code?: string | null): Shape | undefined => (code ? SHAPES[byCode.get(code) ?? -1] : undefined);

/** Qué país hay en un punto del globo. */
export function shapeAt(lat: number, lng: number): Shape | undefined {
  const at = toVec(lat, lng);
  // Visto desde el propio punto: así ningún contorno queda partido por el antimeridiano.
  const holds = (ring: Position[]) => insideFlat(0, lat, ring.map(([x, y]) => [turn(x, lng), y]));
  return SHAPES.find((shape) => shape.polygons.some((rings, i) => angle(at, shape.caps[i].center) <= shape.caps[i].radius + 0.001 && holds(rings[0]) && !rings.slice(1).some(holds)));
}

/* ─────────────── Lo que se dibuja, con menos detalle de lejos ─────────────── */

export interface Trace extends Cap {
  /** x, y, z de cada punto, seguidos. */
  points: Float32Array;
}
export interface Detail {
  /** Error máximo, en grados. */
  tolerance: number;
  /** Contornos de cada forma, en el mismo orden que SHAPES. */
  lands: Trace[][];
  borders: Trace[];
}

function trace(line: Position[]): Trace {
  const vecs = line.map(([lng, lat]) => toVec(lat, lng));
  const points = new Float32Array(vecs.length * 3);
  vecs.forEach((v, i) => points.set(v, i * 3));
  return { points, ...capOf(vecs) };
}

/** Quita los puntos que no cambian la línea (Douglas–Peucker). Los extremos se quedan: las fronteras siguen cosidas. */
function simplify(line: Position[], tolerance: number): Position[] {
  if (line.length < 5) return line;
  const keep = new Uint8Array(line.length);
  const last = line.length - 1;
  keep[0] = keep[last] = 1;
  const closed = line[0][0] === line[last][0] && line[0][1] === line[last][1];
  const stack: Array<[number, number]> = [];
  if (closed) {
    // Una isla: se parte por su punto más lejano, o quedaría en nada.
    let far = 1;
    let most = 0;
    line.forEach((p, i) => {
      const d = (p[0] - line[0][0]) ** 2 + (p[1] - line[0][1]) ** 2;
      if (d > most) [most, far] = [d, i];
    });
    keep[far] = keep[Math.floor(far / 2)] = keep[Math.floor((far + last) / 2)] = 1;
    stack.push([0, far], [far, last]);
  } else stack.push([0, last]);
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const k = Math.cos(((line[a][1] + line[b][1]) / 2) * RAD);
    const dx = (line[b][0] - line[a][0]) * k;
    const dy = line[b][1] - line[a][1];
    const length = Math.hypot(dx, dy) || 1e-9;
    let most = 0;
    let at = 0;
    for (let i = a + 1; i < b; i++) {
      const px = (line[i][0] - line[a][0]) * k;
      const py = line[i][1] - line[a][1];
      const along = Math.max(0, Math.min(1, (px * dx + py * dy) / (length * length)));
      const d = Math.hypot(px - along * dx, py - along * dy);
      if (d > most) [most, at] = [d, i];
    }
    if (most > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/** Los arcos del atlas vienen en enteros y diferencias; aquí, en grados. */
const ARCS: Position[][] = (() => {
  const { scale, translate } = topology.transform!;
  return topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map((p) => [(x += p[0]) * scale[0] + translate[0], (y += p[1]) * scale[1] + translate[1]]);
  });
})();

const TOLERANCES = [0.22, 0.09, 0.03, 0];
const details = new Map<number, Detail>();

function buildDetail(tolerance: number): Detail {
  const light = { ...topology, transform: undefined, arcs: tolerance ? ARCS.map((a) => simplify(a, tolerance)) : ARCS } as unknown as World;
  const lands: Trace[][] = SHAPES.map(() => []);
  landsOf(light).forEach((f, i) => polygonsOf(f.geometry).forEach((polygon, j) => lands[ownerOf[i][j]].push(...polygon.map(trace))));
  const lines = mesh(light, light.objects.countries, (a, b) => a !== b).coordinates;
  return { tolerance, lands, borders: lines.map(trace) };
}

/** El detalle justo para un globo de ese radio en píxeles: que el error no pase de un píxel. */
export function detailFor(radius: number): Detail {
  const most = 1 / (radius * RAD);
  const tolerance = TOLERANCES.find((t) => t <= most) ?? 0;
  let detail = details.get(tolerance);
  if (!detail) details.set(tolerance, (detail = buildDetail(tolerance)));
  return detail;
}

/* ─────────────── Lugares ─────────────── */

/** Un lugar con nombre: un país, un territorio o una región con música propia. */
export interface Place {
  id: string;
  name: string;
  /** País que se abre al pulsarlo, o al que pertenece la región. */
  country: string;
  region?: string;
  continent: ContinentCode;
  /** Dónde va su nombre. */
  at: Vec;
  /** Radianes libres alrededor del nombre (0 en islas diminutas y regiones: llevan un punto). */
  room: number;
}

export const PLACES: Place[] = [
  ...COUNTRIES.filter((c) => c.continent !== 'AN').map((c): Place => {
    const label = shapeOf(c.code)?.label;
    const at = label && label.room > 0.004 ? label : { lat: c.lat, lng: c.lng, room: 0 };
    return { id: c.code, name: c.name, country: c.code, continent: c.continent, at: toVec(at.lat, at.lng), room: at.room };
  }),
  ...REGIONS.map((r): Place => ({ id: r.id, name: r.label, country: r.country, region: r.id, continent: r.continent ?? countryByCode(r.country)!.continent, at: toVec(r.lat, r.lng), room: 0 })),
];
const byId = new Map(PLACES.map((p) => [p.id, p]));
export const placeById = (id?: string | null) => (id ? byId.get(id) : undefined);

/** Hacia dónde mirar y cuánto abarcar, en radianes. */
export interface View {
  center: Vec;
  radius: number;
}

/** Cada continente, visto de frente. */
export const CONTINENT_VIEWS: Record<Exclude<ContinentCode, 'AN'>, View> = {
  AF: { center: toVec(3, 19), radius: 38 * RAD },
  EU: { center: toVec(52, 15), radius: 22 * RAD },
  AS: { center: toVec(28, 88), radius: 42 * RAD },
  NA: { center: toVec(34, -92), radius: 38 * RAD },
  SA: { center: toVec(-20, -61), radius: 36 * RAD },
  // De Australia a Rapa Nui.
  OC: { center: toVec(-20, -178), radius: 66 * RAD },
};

const contexts = new Map<string, number>();

/** Hasta dónde hay que abrir para ver una costa conocida: una isla sola en el mar no dice dónde está. */
function reachOf(place: Place): number {
  let reach = contexts.get(place.id);
  if (reach === undefined) {
    reach = Infinity;
    for (const shape of SHAPES) {
      shape.polygons.forEach(([ring], i) => {
        // Una costa de referencia es grande: ni la propia isla ni sus vecinas pequeñas.
        if (shape.caps[i].area < 0.0006 || !shape.code) return;
        for (let k = 0; k < ring.length; k += 4) reach = Math.min(reach!, angle(place.at, toVec(ring[k][1], ring[k][0])));
      });
    }
    contexts.set(place.id, reach);
  }
  return reach;
}

/** Lo que se encuadra al elegir un país o una región: con sus vecinos alrededor. */
export function viewOf(place: Place): View {
  const main = place.region ? undefined : shapeOf(place.country)?.main;
  const least = Math.min(34 * RAD, Math.max(9 * RAD, reachOf(place) * 1.15));
  if (!main) return { center: place.at, radius: least };
  return { center: main.center, radius: Math.min(48 * RAD, Math.max(main.radius * 1.12 + 3 * RAD, least)) };
}

/* ─────────────── Vecinos ─────────────── */

const LINKS = neighbors(topology.objects.countries.geometries);

/** Países con frontera terrestre; en una isla, los más cercanos por mar. */
export function neighborsOf(code: string): { codes: string[]; land: boolean } {
  const land = new Set<string>();
  CODES.forEach((c, i) => {
    if (c === code) for (const j of LINKS[i]) if (CODES[j] && CODES[j] !== code) land.add(CODES[j]!);
  });
  if (land.size) return { codes: [...land].sort((a, b) => countryByCode(a)!.name.localeCompare(countryByCode(b)!.name, 'es')), land: true };
  const home = countryByCode(code);
  if (!home) return { codes: [], land: false };
  const from = toVec(home.lat, home.lng);
  const distance = (c: { lat: number; lng: number }) => angle(from, toVec(c.lat, c.lng));
  return { codes: COUNTRIES.filter((c) => c.code !== code && c.continent !== 'AN').sort((a, b) => distance(a) - distance(b)).slice(0, 5).map((c) => c.code), land: false };
}
