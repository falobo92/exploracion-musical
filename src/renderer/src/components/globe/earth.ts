/**
 * Todo lo que el globo necesita calcular antes de dibujarse: dónde hay tierra, el relieve y el color
 * ya graduado para un tema. Son ~1,3 s de cuentas, así que corren en otro hilo (`earth.worker.ts`);
 * donde no se pueda, en tandas cortas en este mismo.
 */

import type { Position } from 'geojson';
import { bakeLand, bakeSea, bakeTerrain, type Land, type Tones } from './bake';
import { coastDistance, heightsFrom, type Grid } from './field';
import { rasterLand } from './raster';

export interface EarthJob {
  relief: ImageBitmap;
  albedo: ImageBitmap;
  shapes: Array<{ polygons: Position[][][] }>;
  tones: Tones;
}

export interface Earth {
  grid: Grid;
  terrain: Uint8Array<ArrayBuffer>;
  land: Land & { width: number; height: number };
  sea: { data: Uint8Array<ArrayBuffer>; width: number; height: number };
}

/** Avanza un cálculo largo; `pause` devuelve el hilo cada tanto, si hace falta. */
export type Run = <T>(work: Generator<void, T>) => Promise<T>;

function pixels(image: ImageBitmap): Uint8ClampedArray {
  const { width, height } = image;
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);
  image.close();
  return data;
}

export async function buildEarth({ relief, albedo, shapes, tones }: EarthJob, run: Run): Promise<Earth> {
  const { width, height } = albedo;
  const [across, down] = [relief.width, relief.height];
  const grid = heightsFrom(pixels(relief), across, down);
  const data = pixels(albedo);
  const cover = await run(rasterLand(shapes, width, height));
  const photo = { width, height, data, cover };
  const terrain = await run(bakeTerrain(grid));
  const land = await run(bakeLand(photo, grid, tones));
  const coast = await run(coastDistance(await run(solidOf(cover, width, height)), width / 4, height / 4));
  const sea = await run(bakeSea(photo, coast, tones));
  return { grid, terrain, land: { ...land, width, height }, sea: { data: sea, width: coast.width, height: coast.height } };
}

/** Qué es tierra, a un cuarto: la distancia a la costa solo tiñe el mar, que es suave. */
function* solidOf(cover: Uint8Array, width: number, height: number): Generator<void, Uint8Array> {
  const [across, down] = [width / 4, height / 4];
  const solid = new Uint8Array(across * down);
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      let sum = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) sum += cover[(j * 4 + y) * width + i * 4 + x];
      solid[j * across + i] = sum > 110 * 16 ? 1 : 0;
    }
    if (j % 64 === 63) yield;
  }
  return solid;
}
