import { describe, expect, it } from 'vitest';
import { PHONE_HEADER, phoneLayout, settle, stretch } from '@/lib/atlasLayout';

const TOP = 48 + PHONE_HEADER;

describe('El mundo y la hoja en el teléfono', () => {
  it.each([[414, 809], [414, 748], [375, 560], [390, 700], [320, 480]])('en %i × %i caben un país reconocible y una lista', (width, height) => {
    const phone = phoneLayout(width, height, TOP);
    expect(phone).toMatchObject({ split: false, floats: true, mapWidth: width, full: height - TOP });
    expect(phone.half).toBeGreaterThanOrEqual(200);
    expect(phone.full - phone.half).toBeGreaterThanOrEqual(150);
  });
  it('si solo cabe la lista, la hoja no flota y ocupa todo', () => {
    for (const height of [0, 348]) {
      const phone = phoneLayout(414, height, TOP);
      expect(phone.floats).toBe(false);
      expect(phone.half).toBe(phone.full);
    }
  });
  it('al girar el iPhone van lado a lado, sin quitarle alto a la lista', () => {
    const phone = phoneLayout(896 - 2 * 44, 414 - 21 - 45 - 61, PHONE_HEADER);
    expect(phone).toMatchObject({ split: true, floats: false, full: 287 - PHONE_HEADER });
    expect(808 - phone.mapWidth).toBeGreaterThanOrEqual(414);
  });
});

describe('Soltar la hoja', () => {
  const at = { peek: 100, half: 400, full: 700 };
  it('sin impulso va a la altura más cercana', () => {
    expect([130, 260, 540, 560].map((height) => settle(height, 0, at))).toEqual(['peek', 'half', 'half', 'full']);
  });
  it('un gesto rápido la lleva a la siguiente aunque se haya movido poco', () => {
    expect(settle(440, 0.9, at)).toBe('full');
    expect(settle(360, -0.9, at)).toBe('peek');
  });
  it('cede un poco más allá de los topes', () => {
    expect(stretch(500, at)).toBe(500);
    expect(stretch(800, at)).toBeGreaterThan(700);
    expect(stretch(800, at)).toBeLessThan(720);
    expect(stretch(60, at)).toBe(90);
  });
});
