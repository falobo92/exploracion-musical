import { describe, expect, it } from 'vitest';
import { bakeSea, type Photo, type Tones } from '@/components/globe/bake';
import { rgbOf } from '@/components/globe/color';
import { SHAPES } from '@/lib/worldGeometry';
import { rasterLand } from '@/components/globe/raster';

function sync<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

describe('cobertura de los polos', () => {
  it('cubre la Antártida hasta el último paralelo', () => {
    const width = 720;
    const height = 360;
    const cover = sync(rasterLand(SHAPES, width, height));
    for (const latitude of [-86, -88, -89.9]) {
      const row = Math.floor((90 - latitude) / 180 * height);
      const cells = cover.slice(row * width, (row + 1) * width);
      expect(cells.every((value) => value > 240)).toBe(true);
    }
    expect(cover.slice(0, width).every((value) => value === 0)).toBe(true);
  });

  it('cierra los anillos que rodean cada polo sin rellenar el resto del planeta', () => {
    const width = 72;
    const height = 36;
    for (const pole of [-1, 1]) {
      const ring = [-180, -90, 0, 90, 180, -180].map((longitude) => [longitude * pole, 80 * pole]);
      const cover = sync(rasterLand([{ polygons: [[ring]] }], width, height));
      const row = pole > 0 ? 0 : height - 1;
      expect(cover.slice(row * width, (row + 1) * width).every((value) => value === 255)).toBe(true);
      expect(cover.slice(width * 6, width * (height - 6)).every((value) => value === 0)).toBe(true);
    }
  });
});

describe('color del océano', () => {
  it.each([
    { light: false, seaLit: [0.047, 0.133, 0.235], shelf: [0.106, 0.302, 0.388] },
    { light: true, seaLit: [0.725, 0.815, 0.886], shelf: [0.651, 0.811, 0.858] },
  ] satisfies Array<Pick<Tones, 'light' | 'seaLit' | 'shelf'>>)('conserva la batimetría y la orilla del tema ($light)', ({ light, seaLit, shelf }) => {
    const width = 12;
    const photo: Photo = { width, height: 4, data: new Uint8ClampedArray(width * 4 * 4), cover: new Uint8Array(width * 4) };
    for (let j = 0; j < photo.height; j++) {
      for (let x = 0; x < width; x++) {
        const i = j * width + x;
        const rgb = x < 4 ? [3, 5, 20] : [25, 100, 140];
        photo.data.set([...rgb, 255], i * 4);
      }
    }
    const tones: Tones = { light, seaLit, shelf, seaDeep: [0, 0, 0], low: [0, 0, 0], mid: [0.5, 0.5, 0.5], high: [1, 1, 1] };
    const sea = sync(bakeSea(photo, { width: 3, height: 1, data: new Float32Array([0.2, 0.2, 0]) }, tones));
    expect(sea[1]).toBeLessThan(sea[5]);
    expect(sea[3]).toBe(0);
    expect(sea[7]).toBe(0);
    expect(sea[11]).toBe(255);
    // Una muestra de costa totalmente cubierta por tierra no se contamina
    // con el blanco de un glaciar.
    photo.cover.fill(255, 0, 4);
    photo.data.fill(255, 0, 16);
    const masked = sync(bakeSea(photo, { width: 3, height: 1, data: new Float32Array([0.2, 0.2, 0]) }, tones));
    expect(masked.slice(0, 4)).toEqual(sea.slice(0, 4));
  });
});

describe('colores que llegan de la hoja de estilos', () => {
  it('lee igual el color entero y el que el compilador acorta', () => {
    expect(rgbOf(' #fff')).toEqual([1, 1, 1]);
    expect(rgbOf('#f60')).toEqual(rgbOf('#ff6600'));
  });
});
