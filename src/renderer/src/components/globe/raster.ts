/**
 * La tierra pintada en plano sobre una rejilla equirectangular, con cobertura parcial en los bordes:
 * dice qué parte de la foto es tierra y qué parte mar. Lo que se ve de costas y fronteras lo dibuja
 * `outlines.ts`. Sin nada de pantalla.
 */

import type { Position } from 'geojson';
import { turn } from '@/lib/worldGeometry';

type Polygon = Position[][];
type Ring = Array<[number, number]>;

/** Un anillo en casillas. Los que cruzan el antimeridiano se siguen de largo. */
function unroll(ring: Position[], width: number, height: number): Ring {
  let last = ring[0][0];
  const points: Ring = ring.map(([lng, lat]) => {
    last += turn(lng, last);
    return [((last + 180) / 360) * width, ((90 - lat) / 180) * height];
  });
  const start = points[0];
  const end = points[points.length - 1];
  // Al rodear un polo, el primer y el último punto se separan una vuelta entera
  // en el plano. Se cierra por el borde correspondiente, no a través del continente.
  if (Math.abs(end[0] - start[0]) > width / 2) {
    const pole = ring.reduce((sum, [, lat]) => sum + lat, 0) > 0 ? 0 : height;
    points.push([end[0], pole], [start[0], pole]);
  }
  return points;
}

/** Natural Earth puede representar el continente polar como un borde degenerado
 * en el polo y un segundo anillo con su costa, que es el contorno a rellenar. */
const poleBoundary = (ring: Position[]) =>
  ring.every(([, lat]) => Math.abs(lat) > 89.99 && Math.sign(lat) === Math.sign(ring[0][1]));

/** Líneas de barrido por fila. En horizontal la cobertura es exacta. */
const SUB = 4;

/** Llama a `put` con lo que un polígono (con sus agujeros) cubre de cada casilla, de 0 a 1. */
function cover(rings: Ring[], height: number, put: (x: number, row: number, part: number) => void) {
  const lines = new Map<number, number[]>();
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [[x0, y0], [x1, y1]] = ring[j][1] < ring[i][1] ? [ring[j], ring[i]] : [ring[i], ring[j]];
      for (let line = Math.max(0, Math.ceil(y0 * SUB - 0.5)); line < Math.min(height * SUB, y1 * SUB - 0.5); line++) {
        const x = x0 + ((x1 - x0) * ((line + 0.5) / SUB - y0)) / (y1 - y0);
        const list = lines.get(line);
        if (list) list.push(x);
        else lines.set(line, [x]);
      }
    }
  }
  const outer = rings[0];
  let [left, right] = [Infinity, -Infinity];
  for (const [x] of outer) [left, right] = [Math.min(left, x), Math.max(right, x)];
  left = Math.floor(left);
  const parts = new Float32Array(Math.ceil(right) - left + 1);
  const rows = new Set([...lines.keys()].map((line) => Math.floor(line / SUB)));
  for (const row of rows) {
    parts.fill(0);
    for (let s = 0; s < SUB; s++) {
      const list = lines.get(row * SUB + s);
      if (!list) continue;
      list.sort((a, b) => a - b);
      for (let k = 0; k + 1 < list.length; k += 2) {
        for (let x = Math.floor(list[k]); x < list[k + 1]; x++) parts[x - left] += (Math.min(x + 1, list[k + 1]) - Math.max(x, list[k])) / SUB;
      }
    }
    for (let i = 0; i < parts.length; i++) if (parts[i] > 0) put(left + i, row, Math.min(1, parts[i]));
  }
}

/** Las islas que no llegan a una casilla se quedarían sin dibujo: se marcan con un punto. */
function speck(ring: Ring): Ring | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  if (right - left >= 2 || bottom - top >= 2) return null;
  return Array.from({ length: 12 }, (_, i): [number, number] => [(left + right) / 2 + Math.cos((i / 12) * Math.PI * 2) * 1.3, (top + bottom) / 2 + Math.sin((i / 12) * Math.PI * 2) * 1.3]);
}

/** Cuánta tierra hay en cada casilla, de 0 a 255. */
export function* rasterLand(shapes: Array<{ polygons: Polygon[] }>, width: number, height: number): Generator<void, Uint8Array> {
  const land = new Uint8Array(width * height);
  const put = (x: number, row: number, part: number) => {
    const at = row * width + (((x % width) + width) % width);
    land[at] = Math.min(255, land[at] + Math.round(part * 255));
  };
  for (const shape of shapes) {
    for (const polygon of shape.polygons) {
      const boundary = polygon.length > 1 && poleBoundary(polygon[0]) ? polygon.slice(1) : polygon;
      const rings = boundary.map((ring) => unroll(ring, width, height));
      cover(rings, height, put);
      const dot = speck(rings[0]);
      if (dot) cover([dot], height, put);
      yield;
    }
  }
  return land;
}
