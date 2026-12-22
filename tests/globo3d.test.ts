import { beforeAll, describe, expect, it } from 'vitest';
import type { Position } from 'geojson';
import { axesOf, discOf, flight, project, radiusForDisc, tiltFor, unproject, zoomAt, type Camera } from '@/lib/globe';
import { toVec, type Vec } from '@/lib/worldGeometry';
import { bakeTerrain } from '@/components/globe/bake';
import { CITIES, cityNear, loadCities, musicians } from '@/components/globe/cities';
import { coastDistance, heightAt, heightsFrom } from '@/components/globe/field';
import { joined } from '@/components/globe/outlines';
import { rasterLand } from '@/components/globe/raster';
import { reliefFor } from '@/components/globe/scene';
import { viewBasis } from '@/components/globe/view';

beforeAll(loadCities);

describe('cámara del relieve', () => {
  const height = 930;

  it('el rayo que el sombreador lanza por el píxel de un punto pasa por ese punto', () => {
    const cases: Camera[] = [
      { lat: 12, lng: -30, radius: 520, x: 860, y: 440, tilt: 0, focal: height * 1.5 },
      { lat: -33.4, lng: -70.7, radius: 1450, x: 920, y: 480, tilt: 0.55, focal: height * 1.5 },
      { lat: 55.9, lng: 175, radius: 980, x: 740, y: 465, tilt: 0.38, focal: 1200 },
    ];
    // El último va por encima de la superficie.
    const points: Vec[] = [toVec(12, -30), toVec(-33.4, -70.7), toVec(56, 178), toVec(-30, -68).map((v) => v * 1.02) as Vec];
    for (const cam of cases) {
      const { eye, right, up, back } = viewBasis(cam);
      for (const point of points) {
        const spot = project(cam, axesOf(cam), point);
        if (spot.depth <= 0.05) continue;
        const [u, v] = [(spot.x - cam.x) / cam.focal, (cam.y - spot.y) / cam.focal];
        const ray = [0, 1, 2].map((i) => right[i] * u + up[i] * v - back[i]);
        const to = [0, 1, 2].map((i) => point[i] - eye[i]);
        const cross = Math.hypot(ray[1] * to[2] - ray[2] * to[1], ray[2] * to[0] - ray[0] * to[2], ray[0] * to[1] - ray[1] * to[0]);
        expect(cross / (Math.hypot(...ray) * Math.hypot(...to))).toBeLessThan(1e-9);
      }
    }
  });

  it('ida y vuelta con inclinación, zoomAt con inclinación, disco y vuelo sobre el antimeridiano', () => {
    const tilted: Camera = { lat: -18, lng: -68, radius: 1200, x: 880, y: 460, tilt: 0.5, focal: 1350 };
    const axes = axesOf(tilted);
    for (const [lat, lng] of [[-18, -68], [-25, -60], [-10, -75], [-30, -70]]) {
      const p = project(tilted, axes, toVec(lat, lng));
      expect(p.depth).toBeGreaterThan(0);
      const back = unproject(tilted, p.x, p.y)!;
      expect(back.lat).toBeCloseTo(lat, 5);
      expect(back.lng).toBeCloseTo(lng, 5);
    }

    const before = unproject(tilted, 940, 410)!;
    const after = unproject(zoomAt(tilted, 1800, 940, 410, 0.58), 940, 410)!;
    expect(after.lat).toBeCloseTo(before.lat, 1);
    expect(after.lng).toBeCloseTo(before.lng, 1);

    const focal = 1400;
    expect(discOf({ radius: radiusForDisc(380, focal), focal })).toBeCloseTo(380, 6);
    expect(tiltFor(400, 400)).toBe(0);
    expect(tiltFor(1200, 400)).toBeGreaterThan(0);
    expect(tiltFor(1200, 400)).toBeLessThan(9 * Math.PI / 180);
    expect(tiltFor(12000, 400)).toBeCloseTo(9 * Math.PI / 180);

    const from: Camera = { lat: -18, lng: 170, radius: 700, x: 700, y: 450, tilt: 0.1, focal };
    const to: Camera = { lat: -18, lng: -170, radius: 900, x: 700, y: 450, tilt: 0.3, focal };
    const mid = flight(from, to)(0.5);
    expect(Math.abs(mid.lng)).toBeGreaterThan(175);
    expect(mid.tilt).toBeGreaterThan(0.1);
    expect(mid.tilt).toBeLessThanOrEqual((from.tilt + to.tilt) / 2);
  });
});

const sync = <T>(work: Generator<void, T>): T => {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
};

describe('rejillas de relieve y costa', () => {
  it('lee alturas, interpola, guarda la pendiente y mide la distancia cruzando el antimeridiano', () => {
    const w = 16;
    const h = 8;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) rgba[(j * w + i) * 4] = i === 0 ? 124 : i === 1 ? 248 : 0;
    }
    const grid = heightsFrom(rgba, w, h);
    expect(heightAt(grid, 0, -165)).toBeGreaterThan(0.4);
    expect(heightAt(grid, 0, 0)).toBe(0);
    const terrain = sync(bakeTerrain(grid));
    // Al oeste de la sierra el terreno sube hacia el este; al otro lado, baja.
    expect(terrain[4 * w * 4 + 1]).toBeGreaterThan(128);
    expect(terrain[(4 * w + 2) * 4 + 1]).toBeLessThan(128);

    const mask = new Uint8Array(w * h);
    mask[4 * w + 0] = 1; // celda junto al borde oeste (antimeridiano)
    const dist = sync(coastDistance(mask, w, h));
    expect(dist.data[4 * w + 0]).toBe(0);
    // El borde este (x = w - 1) queda a una sola celda por el antimeridiano.
    expect(dist.data[4 * w + (w - 1)]).toBeCloseTo(dist.data[4 * w + 1], 4);
  });
});

describe('la tierra en la rejilla y los contornos', () => {
  const square = (west: number, east: number, south = -20, north = 20): Position[][] => [[[west, south], [east, south], [east, north], [west, north], [west, south]]];

  it('cubre la casilla de la frontera, cruza el antimeridiano y no pierde las islas diminutas', () => {
    const [w, h] = [36, 18];
    // Casillas de 10°: la frontera de los dos primeros cae al 30 % de una.
    const shapes = [{ polygons: [square(-40, 3)] }, { polygons: [square(3, 45)] }, { polygons: [square(170, -170)] }, { polygons: [square(100, 101, 50, 51)] }];
    const land = sync(rasterLand(shapes, w, h));
    const at = (lat: number, lng: number) => land[Math.floor((90 - lat) / 10) * w + Math.floor((lng + 180) / 10)] / 255;
    expect(at(5, -15)).toBe(1);
    expect(at(5, 5)).toBeCloseTo(1, 1);
    expect(at(5, 45)).toBeCloseTo(0.5, 1);
    expect(at(5, 175)).toBe(1);
    expect(at(5, -175)).toBe(1);
    expect(at(55, 105)).toBeGreaterThan(0.5);
    expect(at(-60, 0)).toBe(0);
  });

  it('une los tramos seguidos sin tocar los originales', () => {
    const spans: Array<[number, number]> = [[0, 4], [4, 6], [12, 3], [15, 0], [15, 2]];
    expect(joined(spans)).toEqual([[0, 10], [12, 5]]);
    expect(spans[0]).toEqual([0, 4]);
  });
});

describe('ciudades y exageración del relieve', () => {
  it('carga las ciudades del catálogo y encuentra las cercanas', () => {
    expect(CITIES.length).toBeGreaterThan(15_000);
    const sample = CITIES.find((c) => c.code === 'CL')!;
    const hit = cityNear(sample.at, 0.05);
    expect(hit).toBeDefined();
    expect(musicians(1)).toBe('1 músico en el catálogo');
    expect(musicians(12)).toBe('12 músicos en el catálogo');
    // Punto en medio del Pacífico sur, lejos de cualquier ciudad.
    expect(cityNear(toVec(-40, -140), 0.02)).toBeUndefined();
    expect(reliefFor(500)).toBeGreaterThan(0);
    expect(reliefFor(4000) * 4000).toBeLessThanOrEqual(80.01);
  });
});
