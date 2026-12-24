import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { ERAS } from '@/data/sceneTraits';
import { SCENES, type Scene } from '@/data/scenes';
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
  /** «1975 en Turquía · Anatolian rock» o «1975 en Turquía». */
  title: string;
  /** Escena de `SCENES[countryCode]` cuya época en `ERAS` estaba activa ese año. */
  scene?: string;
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

/** Escenas de ese país cuya época declarada en `ERAS` cubre el año pedido. */
function activeScenes(code: string, year: number): Scene[] {
  return (SCENES[code] ?? []).filter((scene) => {
    const era = ERAS[scene.label];
    if (!era) return false;
    const [from, to] = era;
    return year >= from && (to === undefined || year <= to);
  });
}

/** Quita décadas o años del nombre de la escena para no chocar con el rango `de X a Y`. */
const cleanSceneText = (label: string): string =>
  label
    .replace(/\b(?:anterior a|antes de)\s+\d{4}\b/gi, '')
    .replace(/\bde los\s+\d{2,4}(?:\s*y\s*\d{2,4})?\b/gi, '')
    .replace(/\b(?:años?\s+)?(?:19|20)?\d0s?\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

function buildChoice(code: string, year: number, now: number, decade: string, estimated: boolean, random: () => number): SameYear {
  const name = countryByCode(code)!.name;
  const active = activeScenes(code, year);
  const picked = active.length ? active[Math.floor(random() * active.length)] : undefined;
  const base = { countryCode: code, area: undefined, scene: picked?.label ?? '' };
  if (estimated) {
    return {
      criteria: { ...base, text: '', decade },
      title: `Años ${year < 2000 ? decade.slice(2) : decade} en ${name}`,
      ...(picked ? { scene: picked.label } : {}),
    };
  }
  const from = Math.max(1900, year - 1);
  const to = Math.min(now, year + 1);
  if (picked) {
    const subject = cleanSceneText(picked.label) || 'música';
    return {
      criteria: { ...base, text: `${subject} de ${from} a ${to}`, decade: '' },
      title: `${year} en ${name} · ${picked.label}`,
      scene: picked.label,
    };
  }
  // Sin escena acotada en ERAS, el año va escrito: la década de los filtros no sabe pedir tres años.
  return { criteria: { ...base, text: `música de ${from} a ${to}`, decade: '' }, title: `${year} en ${name}` };
}

function parseYearAndPool(track: Track, { from = track.countryCode, recent = [], now = new Date().getFullYear() }: SameYearOptions = {}) {
  const year = Number(track.year?.match(/^\d{4}\b/)?.[0]);
  if (!from || !(year >= 1900 && year <= now)) return null;
  const decade = String(Math.floor(year / 10) * 10);
  // Un año que solo estimó la IA no sostiene «ese año»: alcanza, como mucho, para la década.
  if (track.estimatedYear && !DECADES.includes(decade)) return null;
  const far = farFrom(from);
  const fresh = far.filter((code) => !recent.includes(code));
  const pool = fresh.length ? fresh : far;
  if (!pool.length) return null;
  const active = pool.filter((code) => activeScenes(code, year).length > 0);
  return { year, now, decade, pool, active };
}

export function sameYear(track: Track, options: SameYearOptions = {}): SameYear | null {
  const parsed = parseYearAndPool(track, options);
  if (!parsed) return null;
  const random = options.random ?? Math.random;
  const candidates = parsed.active.length ? parsed.active : parsed.pool;
  const code = candidates[Math.floor(random() * candidates.length)];
  return buildChoice(code, parsed.year, parsed.now, parsed.decade, Boolean(track.estimatedYear), random);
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
