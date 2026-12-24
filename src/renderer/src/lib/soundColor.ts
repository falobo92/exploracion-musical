/**
 * La app no tiene color propio: lo pone la carátula que está sonando. De ella solo se toma el matiz; la luz se
 * fija aquí, así que cualquier portada da un color que se lee sobre los tres fondos (WCAG 1.4.3).
 */
export interface SoundColor {
  accent: string;
  strong: string;
  ink: string;
}

type Rgb = [number, number, number];
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Matiz (en radianes) y croma OKLCH. */
function hueOf([r, g, b]: Rgb): { hue: number; chroma: number } {
  const [lr, lg, lb] = [r, g, b].map((v) => linear(v / 255));
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { hue: Math.atan2(bb, a), chroma: Math.hypot(a, bb) };
}

function fromOklch(L: number, chroma: number, hue: number): Rgb {
  // Lo que la pantalla no puede mostrar se apaga, sin cambiar de matiz.
  for (let c = chroma; ; c -= 0.005) {
    const [a, b] = [Math.cos(hue) * Math.max(0, c), Math.sin(hue) * Math.max(0, c)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (c <= 0 || rgb.every((v) => v >= -0.001 && v <= 1.001)) return rgb.map((v) => Math.round(gamma(Math.max(0, Math.min(1, v))) * 255)) as Rgb;
  }
}

const hex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export function soundColor(tint: string, light: boolean): SoundColor | null {
  const rgb = tint.match(/\d+/g)?.slice(0, 3).map(Number) as Rgb | undefined;
  if (rgb?.length !== 3) return null;
  const { hue, chroma } = hueOf(rgb);
  // Una portada casi gris no tiene color que prestar: se queda el de reposo.
  if (chroma < 0.03) return null;
  return colorAt(hue, Math.max(0.07, Math.min(0.16, chroma)), light);
}

/** Ese matiz con la luz que toca en cada tema. */
export function colorAt(hue: number, c: number, light: boolean): SoundColor {
  return light
    ? { accent: hex(fromOklch(0.46, c, hue)), strong: hex(fromOklch(0.4, c, hue)), ink: '#ffffff' }
    : { accent: hex(fromOklch(0.78, c, hue)), strong: hex(fromOklch(0.85, c * 0.8, hue)), ink: hex(fromOklch(0.2, 0.03, hue)) };
}
