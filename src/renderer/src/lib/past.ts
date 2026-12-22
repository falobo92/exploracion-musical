import type { AtlasBridge } from '@shared/bridge';
import type { CratePast } from '@shared/crates';
import { inYears, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';

/**
 * Lo que un artista ya había publicado, según el catálogo de Discogs de este equipo. YouTube Music fecha un
 * remasterizado o un recopilatorio con el año en que se subió: sin esto, una canción de 1977 pasa por nueva.
 */
export interface Past {
  discs: CratePast[];
  /** Primer año de cada canción. */
  first: Map<string, number>;
}

/** Tantos años sin publicar suelen ser otra banda con el mismo nombre. */
export const SILENCE = 15;
/** Títulos que lleva cualquier disco: que coincidan no dice nada. */
const COMMON = /^(?:intro(?:duccion|duction)?|outro|interlud(?:e|io)|preludio|prelude|final|untitled|sin titulo|demo|live)$/;
/** Otra grabación de la misma canción sí es nueva. */
const RECORDED_AGAIN = /\b(?:en vivo|live|directo|remix|acustic[oa]|acoustic|unplugged|sesion(?:es)?|sessions?|version|re-?recorded|regrabad[ao])\b/;

const known = new WeakMap<object, Map<string, Promise<Past | null>>>();

/** El primero de los artistas acreditados. */
export const leadName = (track: Track): string => track.artist.split(',')[0].trim();

export function buildPast(discs: CratePast[]): Past {
  const first = new Map<string, number>();
  for (const { year, titles } of discs) {
    // «Cara A / Cara B»
    for (const title of titles.flatMap((t) => [t, ...t.split('/')])) {
      const key = songKey(title);
      if (key && !COMMON.test(key) && year < (first.get(key) ?? Infinity)) first.set(key, year);
    }
  }
  return { discs, first };
}

/** Los que falten se piden juntos. Sin catálogo (la web) no se sabe nada de nadie. */
export async function pastOf(bridge: AtlasBridge, names: string[]): Promise<Map<string, Past>> {
  const crates = bridge.crates;
  if (!crates?.past) return new Map();
  const memo = known.get(crates) ?? known.set(crates, new Map()).get(crates)!;
  const missing = [...new Set(names)].filter((name) => name && !memo.has(name));
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    const asked = crates.past(batch).catch(() => ({}) as Record<string, CratePast[]>);
    for (const name of batch) memo.set(name, asked.then((found) => (found[name]?.length ? buildPast(found[name]) : null)));
  }
  const all = await Promise.all(names.map(async (name) => [name, await memo.get(name)] as const));
  return new Map(all.flatMap(([name, past]) => (past ? [[name, past] as const] : [])));
}

/** Año en que ya existía esa canción. Admite una palabra de más en los títulos largos. */
function firstYear(past: Past, title: string): number | undefined {
  const key = songKey(title);
  const exact = past.first.get(key);
  if (exact !== undefined) return exact;
  const words = key.split(' ');
  if (words.length < 4) return undefined;
  for (const [other, year] of past.first) {
    const theirs = other.split(' ');
    const [short, long] = words.length <= theirs.length ? [words, theirs] : [theirs, words];
    if (short.length >= 4 && long.length - short.length <= 1 && short.every((w) => long.includes(w))) return year;
  }
  return undefined;
}

/** ¿La canción ya existía antes del período pedido? */
export function alreadyOut(past: Past | undefined, track: Track, period?: Years): boolean {
  if (!past || !period || RECORDED_AGAIN.test(normalize(track.title))) return false;
  const year = firstYear(past, track.title);
  return year !== undefined && year < period.from;
}

/**
 * ¿Es una banda que ya publicaba antes del período? `old` si lo prueba una canción o una carrera sin cortes;
 * `doubt` si solo coincide el nombre: puede ser otra.
 */
export function ageOf(past: Past | undefined, songs: Track[], since: Years, countryCode?: string): 'old' | 'doubt' | undefined {
  if (!past) return undefined;
  if (songs.some((t) => (firstYear(past, t.title) ?? Infinity) < since.from)) return 'old';
  const years = past.discs.filter((d) => !countryCode || !d.countryCode || d.countryCode === countryCode).map((d) => d.year).sort((a, b) => b - a);
  if (!years.length) return undefined;
  let start = years[0];
  for (const year of years) {
    if (start - year > SILENCE) break;
    start = year;
  }
  if (start >= since.from) return undefined;
  return inYears(String(years[0]), { from: since.from, to: 9999 }) ? 'old' : 'doubt';
}
