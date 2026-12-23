export type Rgb = [number, number, number];

/** De «#rrggbb» o «#rgb» a 0..1. Al compilar, `#ffffff` se acorta a `#fff`: leído como seis cifras era azul. */
export function rgbOf(hex: string): Rgb {
  const digits = hex.trim().slice(1);
  const n = parseInt(digits.length === 3 ? digits.replace(/./g, '$&$&') : digits, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
