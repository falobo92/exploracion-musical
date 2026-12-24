import { colorAt, type SoundColor } from './soundColor';

/**
 * El color de Sobremesa. De fábrica lo pone la carátula, como en el resto de la app; aquí además se puede fijar uno,
 * porque esta vista se deja puesta en la sala. Solo se guarda el matiz: la luz la pone `colorAt`, así que cualquiera
 * se lee en oscuro y en claro.
 */
export const ACCENTS = [
  { id: 'amber', name: 'Ámbar', hue: 72, chroma: 0.14 },
  { id: 'coral', name: 'Coral', hue: 32, chroma: 0.15 },
  { id: 'rose', name: 'Rosa', hue: 358, chroma: 0.14 },
  { id: 'violet', name: 'Violeta', hue: 300, chroma: 0.14 },
  { id: 'blue', name: 'Azul', hue: 250, chroma: 0.13 },
  { id: 'teal', name: 'Turquesa', hue: 195, chroma: 0.1 },
  { id: 'green', name: 'Verde', hue: 148, chroma: 0.13 },
] as const;

export type TabletopAccent = 'cover' | (typeof ACCENTS)[number]['id'];
export const isAccent = (value: unknown): value is TabletopAccent => value === 'cover' || ACCENTS.some((a) => a.id === value);

/** Tonos de reposo (mismos que `--accent` en `tokens.css`) para inicializar el LED del tocadiscos 3D. */
export const defaultAccentHex = (light: boolean): string => (light ? '#865000' : '#ffc46b');

/** Sin color propio (el del disco), nada: vale el que ya tiene la app. */
export function tabletopColor(id: TabletopAccent, light: boolean): SoundColor | null {
  const accent = ACCENTS.find((a) => a.id === id);
  return accent ? colorAt((accent.hue * Math.PI) / 180, accent.chroma, light) : null;
}
