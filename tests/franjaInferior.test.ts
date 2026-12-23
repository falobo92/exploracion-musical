import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/platform/device', () => ({ isTouch: true, inPhoneApp: false }));
import { missingStrip } from '@/hooks/useViewport';
import { phoneDisc } from '@/lib/atlasLayout';

function phone(innerWidth: number, innerHeight: number, standalone = true, screen = { width: 414, height: 896 }) {
  vi.stubGlobal('navigator', { standalone });
  vi.stubGlobal('screen', screen);
  vi.stubGlobal('innerWidth', innerWidth);
  vi.stubGlobal('innerHeight', innerHeight);
  return missingStrip();
}
afterEach(() => vi.unstubAllGlobals());

describe('la franja que iOS le quita a la app instalada', () => {
  it('mide lo que falta en un iPhone 11, de pie y acostado', () => {
    expect(phone(414, 848)).toBe(48);
    expect(phone(896, 366)).toBe(48);
  });
  it('no inventa una franja si iOS entrega la pantalla entera', () => {
    expect(phone(414, 896)).toBe(0);
    expect(phone(896, 414)).toBe(0);
  });
  it('no la confunde con Safari, el teclado ni una ventana dividida', () => {
    expect(phone(414, 720, false)).toBe(0);
    expect(phone(414, 550)).toBe(0);
    expect(phone(320, 1000, true, { width: 820, height: 1050 })).toBe(0);
  });
});

describe('el tamaño del mundo en el teléfono', () => {
  it('con la hoja abajo llena el alto libre', () => {
    const disc = phoneDisc(414, 560) * 2;
    expect(disc).toBeGreaterThan(414);
    expect(disc).toBeLessThan(560);
  });
  it('a media pantalla cabe a lo ancho', () => {
    expect(phoneDisc(414, 300) * 2).toBeLessThan(414);
  });
  it('en horizontal no se sale del alto más que un poco', () => {
    expect(phoneDisc(385, 230) * 2).toBeLessThan(260);
  });
});
