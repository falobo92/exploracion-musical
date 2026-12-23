import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pixelRatio, surface } from '@/components/globe/surface';

/** Un lienzo como el del navegador: cambiar el tamaño o perder el contexto devuelve la escala a 1. */
function fakeCanvas() {
  let [width, height] = [300, 150];
  const state = { scale: [1, 0, 0, 1, 0, 0], allocations: 0 };
  const wipe = () => { state.scale = [1, 0, 0, 1, 0, 0]; };
  const ctx = { setTransform: (...m: number[]) => { state.scale = m; } };
  const canvas = {
    get width() { return width; },
    set width(v: number) { width = v; state.allocations++; wipe(); },
    get height() { return height; },
    set height(v: number) { height = v; state.allocations++; wipe(); },
    getContext: () => ctx,
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, state, wipe };
}

afterEach(() => vi.unstubAllGlobals());

describe('las capas 2D quedan alineadas con la Tierra', () => {
  it('reserva los píxeles de la pantalla y dibuja en píxeles CSS', () => {
    const { canvas, state } = fakeCanvas();
    surface(canvas, 414, 803, 2);
    expect([canvas.width, canvas.height]).toEqual([828, 1606]);
    expect(state.scale).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it('repone la escala si el contexto se vació sin cambiar de tamaño (iOS en segundo plano)', () => {
    const { canvas, state, wipe } = fakeCanvas();
    surface(canvas, 414, 803, 2);
    const allocated = state.allocations;
    wipe();
    surface(canvas, 414, 803, 2);
    expect(state.scale).toEqual([2, 0, 0, 2, 0, 0]);
    expect(state.allocations).toBe(allocated);
  });

  it('sigue al tamaño y a la densidad de la pantalla', () => {
    const { canvas, state } = fakeCanvas();
    surface(canvas, 414, 803, 2);
    surface(canvas, 414, 400, 1);
    expect([canvas.width, canvas.height]).toEqual([414, 400]);
    expect(state.scale).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('limita la densidad a 2 y supone 1 si no se conoce', () => {
    for (const [given, used] of [[3, 2], [1.5, 1.5], [0, 1]]) {
      vi.stubGlobal('window', { devicePixelRatio: given });
      expect(pixelRatio()).toBe(used);
    }
  });

  it('el globo solo pinta sus capas a través de surface y se repinta al volver', () => {
    const source = readFileSync(new URL('../src/renderer/src/components/globe/Globe.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/parts\.(canvas|effects)\.current\??\.getContext/);
    for (const event of ['visibilitychange', 'pageshow', 'contextrestored']) expect(source).toContain(`'${event}'`);
  });
});
