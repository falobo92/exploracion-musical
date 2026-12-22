import { describe, expect, it } from 'vitest';
import { PHONE_HEADER, phoneLayout } from '@/lib/atlasLayout';

describe('El mapa y el contenido en el teléfono', () => {
  it.each([764, 703, 662, 601, 493])('reserva espacio real para una lista en un área de 414 × %i', (height) => {
    const home = phoneLayout(414, height, false);
    const results = phoneLayout(414, height, true);
    expect(home.split).toBe(false);
    expect(home.mapWidth).toBe(414);
    expect(home.mapHeight).toBeGreaterThanOrEqual(results.mapHeight);
    expect(height - results.mapHeight).toBeGreaterThanOrEqual(265);
    if (results.fits) expect(results.mapHeight - PHONE_HEADER).toBeGreaterThanOrEqual(144);
  });
  it('libera el espacio si el teclado impide mostrar el mapa y la lista a la vez', () => {
    expect(phoneLayout(414, 348, false).fits).toBe(false);
    expect(phoneLayout(414, 348, true).fits).toBe(false);
    expect(phoneLayout(0, 0, false).fits).toBe(false);
  });
  it('comparte el ancho al girar el iPhone sin quitarle altura a la lista', () => {
    const layout = phoneLayout(896 - 2 * 44, 414 - 21 - 45 - 61, true);
    expect(layout).toMatchObject({ fits: true, split: true, mapHeight: 287 });
    expect(808 - layout.mapWidth).toBeGreaterThanOrEqual(414);
  });
});
