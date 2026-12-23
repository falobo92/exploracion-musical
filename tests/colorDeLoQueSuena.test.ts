import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { soundColor } from '@/lib/soundColor';
import { widthOfName } from '@/lib/nameWidth';

const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const light = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => sum + w * channel(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255), 0);
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const css = readFileSync('src/renderer/src/tokens.css', 'utf8');
const grounds = (from: string) => ['paper', 'surface', 'sunken'].map((name) => new RegExp(`--${name}: (#\\w{6})`).exec(css.slice(css.indexOf(from)))![1]);
/** El arcoíris entero, como sale de las carátulas. */
const TINTS = Array.from({ length: 72 }, (_, i) => {
  const h = i / 12;
  const f = (n: number) => { const k = (n + h * 2) % 12; return Math.round(190 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return `rgb(${f(0)} ${f(8)} ${f(4)})`;
});

it('el color de cualquier carátula se lee sobre los tres fondos, en los dos temas', () => {
  for (const [day, from] of [[false, ':root {'], [true, ":root[data-theme='light']"]] as const) {
    for (const tint of TINTS) {
      const color = soundColor(tint, day)!;
      for (const ground of grounds(from)) expect(contrast(color.accent, ground), `${tint} sobre ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color.ink, color.accent), `tinta sobre ${tint}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color.ink, color.strong), `tinta sobre ${tint} intenso`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it('dos carátulas de distinto color no se confunden', () => {
  expect(soundColor('rgb(190 40 30)', false)!.accent).not.toBe(soundColor('rgb(30 90 190)', false)!.accent);
});

it('una carátula casi gris deja el color de reposo', () => {
  expect(soundColor('rgb(190 186 184)', false)).toBeNull();
});

it('los nombres cortos se escriben anchos y los largos angostos, sin pasarse', () => {
  expect(widthOfName('Locura')).toBeGreaterThan(widthOfName('Chant du soir de la vallée haute'));
  expect(widthOfName('x'.repeat(200))).toBe(74);
});
