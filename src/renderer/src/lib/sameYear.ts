import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { DECADES } from '@/data/styles';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { useExplore } from '@/stores/explore';
import { askFirst } from './askFirst';
import type { Criteria } from './discovery';
import { angle, toVec } from './sphere';

/** El mismo año, en otro lugar: de una canción a lo que sonaba entonces lejos de allí. */

/** Cuántos países elegidos se recuerdan para no repetirlos. */
export const RECENT_PLACES = 8;
/** Unos 3.800 km: menos no se siente «lejos», aunque cambie de continente (España y Marruecos). */
const FAR = 0.6;

export interface SameYear {
  criteria: Partial<Criteria> & { countryCode: string };
  /** «1975 en Turquía». */
  title: string;
}

export interface SameYearOptions {
  /** País de la canción; si no se da, el suyo. */
  from?: string;
  /** Países elegidos hace poco. */
  recent?: string[];
  random?: () => number;
  /** Año en curso: nada puede ser posterior. */
  now?: number;
}

/** Países con escena propia, en otro continente y lejos. */
function farFrom(code: string): string[] {
  const home = countryByCode(code);
  if (!home) return [];
  const at = toVec(home.lat, home.lng);
  return Object.keys(SCENES).filter((other) => {
    const c = countryByCode(other);
    return c && SCENES[other].length && c.continent !== home.continent && angle(at, toVec(c.lat, c.lng)) > FAR;
  });
}

export function sameYear(track: Track, { from = track.countryCode, recent = [], random = Math.random, now = new Date().getFullYear() }: SameYearOptions = {}): SameYear | null {
  const year = Number(track.year?.match(/^\d{4}\b/)?.[0]);
  if (!from || !(year >= 1900 && year <= now)) return null;
  const decade = String(Math.floor(year / 10) * 10);
  // Un año que solo estimó la IA no sostiene «ese año»: alcanza, como mucho, para la década.
  if (track.estimatedYear && !DECADES.includes(decade)) return null;
  const far = farFrom(from);
  const fresh = far.filter((code) => !recent.includes(code));
  const pool = fresh.length ? fresh : far;
  if (!pool.length) return null;
  const code = pool[Math.floor(random() * pool.length)];
  const name = countryByCode(code)!.name;
  const base = { countryCode: code, area: undefined, scene: '' };
  if (track.estimatedYear) {
    return { criteria: { ...base, text: '', decade }, title: `Años ${year < 2000 ? decade.slice(2) : decade} en ${name}` };
  }
  // El año va escrito: la década de los filtros no sabe pedir tres años.
  return { criteria: { ...base, text: `música de ${Math.max(1900, year - 1)} a ${Math.min(now, year + 1)}`, decade: '' }, title: `${year} en ${name}` };
}

let recent: string[] = [];

/** Abre la confirmación de la búsqueda (en el escritorio, sale directo). `false` si no hay con qué. */
export function askSameYear(track: Track): boolean {
  const found = sameYear(track, { from: countryOfTrack(track, useLibrary.getState().artistCountry), recent });
  if (!found) return false;
  recent = [found.criteria.countryCode, ...recent].slice(0, RECENT_PLACES);
  const { criteria, title } = found;
  const pinned = useExplore.getState().popularityPinned;
  askFirst(title, { ...criteria, ...(pinned ? {} : { popularity: 'any' as const }) }, {
    text: criteria.text || undefined,
    // Con el año ya escrito, ofrecer además una década sería pedir dos épocas.
    fields: criteria.text ? ['count', 'popularity', 'place'] : ['count', 'popularity', 'place', 'decade'],
  });
  return true;
}
