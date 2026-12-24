import { describe, expect, it } from 'vitest';
import { CENTRE_PX, centreOf, onSpindle } from '@/lib/discCentre';

/** Un disco dibujado: surcos, etiqueta con texto a un lado y el agujero corrido. */
function disc(dx: number, dy: number): number[] {
  const middle = (CENTRE_PX - 1) / 2;
  return Array.from({ length: CENTRE_PX ** 2 }, (_, i) => {
    const [x, y] = [i % CENTRE_PX, Math.floor(i / CENTRE_PX)];
    const r = Math.hypot(x - middle - dx, y - middle - dy);
    if (r > 34) return r > 56 ? 90 : 24 + 8 * Math.sin(r);
    const words = y > middle + 8 && y % 5 < 2 && x % 4 < 3 && r < 26;
    return words ? 40 : r > 30 ? 120 : 210;
  });
}

describe('centreOf', () => {
  it('encuentra el agujero aunque la foto venga corrida', () => {
    for (const [dx, dy] of [[0, 0], [-2, 5], [4, -3]]) {
      const found = centreOf(disc(dx, dy));
      expect(found).not.toBeNull();
      expect(Math.abs(found!.x * CENTRE_PX - dx)).toBeLessThan(1);
      expect(Math.abs(found!.y * CENTRE_PX - dy)).toBeLessThan(1);
    }
  });
  it('deja en su sitio un disco liso y bien centrado', () => {
    const middle = (CENTRE_PX - 1) / 2;
    const flat = Array.from({ length: CENTRE_PX ** 2 }, (_, i) => {
      const r = Math.hypot((i % CENTRE_PX) - middle, Math.floor(i / CENTRE_PX) - middle) / CENTRE_PX;
      return r < 0.11 ? 30 : r < 0.31 ? 220 : 90;
    });
    expect(Math.abs(centreOf(flat)!.x)).toBeLessThan(0.005);
    expect(Math.abs(centreOf(flat)!.y)).toBeLessThan(0.005);
  });
  it('no inventa un centro donde no hay disco', () => {
    expect(centreOf(new Array(CENTRE_PX ** 2).fill(30))).toBeNull();
    expect(centreOf(Array.from({ length: CENTRE_PX ** 2 }, (_, i) => (Math.floor((i % CENTRE_PX) / 9) % 2 ? 200 : 20)))).toBeNull();
  });
});

describe('onSpindle', () => {
  it('corre la foto y la agranda lo justo para llenar el círculo', () => {
    expect(onSpindle({ x: 0.05, y: 0 }).transform).toBe('scale(1.1111) translate(-5.00%, 0.00%)');
    expect(onSpindle(null, 1.06).transform).toBe('scale(1.0600) translate(0.00%, 0.00%)');
  });
});
