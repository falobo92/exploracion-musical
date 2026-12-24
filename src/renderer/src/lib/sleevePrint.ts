/** Las tintas de la funda propia: la que se dibuja cuando no hay carátula, en pantalla y en las imágenes. */
const PRINTS: Array<[ink: string, accent: string]> = [
  ['#15334c', '#64e2cb'], ['#591e33', '#ffa255'], ['#33224c', '#d5afff'],
  ['#173e36', '#e6e064'], ['#26345c', '#ff8473'], ['#4a273a', '#ff9fbe'],
];

/** Siempre la misma para la misma canción. */
export function sleeveInks(key: string): { seed: number; ink: string; accent: string } {
  const seed = [...key].reduce((total, c) => (total * 31 + c.charCodeAt(0)) >>> 0, 0);
  const [ink, accent] = PRINTS[seed % PRINTS.length];
  return { seed, ink, accent };
}

export const initialsOf = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
