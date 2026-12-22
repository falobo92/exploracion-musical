import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import { COUNTRIES, CONTINENTS, countryByCode, type ContinentCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { plural } from '@/lib/format';
import { countryOfTrack, type HistoryEntry, type SavedExploration } from '@/stores/library';

/**
 * Tu mapa de escucha: de dónde es lo que escuchas (historial, favoritas, listas guardadas y,
 * en la app de escritorio, tus «Me gusta» y listas de YouTube Music / Spotify).
 */

export interface ListeningInput {
  history: HistoryEntry[];
  favorites: Track[];
  saved: SavedExploration[];
  /** «Me gusta» de tus servicios. */
  liked: Track[];
  /** Canciones de tus listas en los servicios. */
  playlists: Track[];
  artistCountry: Record<string, string>;
}

export interface CountryListening {
  code: string;
  plays: number;
  favorites: number;
  saved: number;
  liked: number;
  playlists: number;
  /** Peso combinado para el mapa de calor. */
  score: number;
}

/** Cuánto pesa cada señal: una favorita dice más que una escucha suelta. */
export const WEIGHTS = { plays: 1, favorites: 3, saved: 1, liked: 2, playlists: 1 } as const;

export function countryListening(input: ListeningInput): Map<string, CountryListening> {
  const out = new Map<string, CountryListening>();
  const add = (track: Track, field: keyof typeof WEIGHTS) => {
    const code = countryOfTrack(track, input.artistCountry);
    if (!code || !countryByCode(code)) return;
    const row = out.get(code) ?? { code, plays: 0, favorites: 0, saved: 0, liked: 0, playlists: 0, score: 0 };
    row[field] += 1;
    row.score += WEIGHTS[field];
    out.set(code, row);
  };
  for (const h of input.history) add(h.track, 'plays');
  for (const t of input.favorites) add(t, 'favorites');
  for (const s of input.saved) for (const t of s.tracks) add(t, 'saved');
  for (const t of input.liked) add(t, 'liked');
  for (const t of input.playlists) add(t, 'playlists');
  return out;
}

/** «12 escuchas, 2 favoritas, 5 Me gusta». */
export function describeListening(row: CountryListening | undefined): string {
  if (!row) return '';
  return [
    row.plays ? plural(row.plays, 'escucha', 'escuchas') : '',
    row.favorites ? plural(row.favorites, 'favorita', 'favoritas') : '',
    row.liked ? `${row.liked} Me gusta` : '',
    row.saved ? `${row.saved} en guardadas` : '',
    row.playlists ? `${row.playlists} en tus listas` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export interface Coverage {
  heard: number;
  total: number;
  byContinent: Array<{ code: ContinentCode; name: string; heard: number; total: number }>;
}

/** Cuántos países (y de qué continentes) ya sonaron en tu vida musical. */
export function coverage(stats: Map<string, CountryListening>): Coverage {
  const byContinent = CONTINENTS.filter((c) => c.code !== 'AN')
    .map((c) => {
      const countries = COUNTRIES.filter((x) => x.continent === c.code);
      return { code: c.code, name: c.label, heard: countries.filter((x) => stats.has(x.code)).length, total: countries.length };
    })
    .filter((c) => c.total > 0);
  const inhabited = COUNTRIES.filter((x) => x.continent !== 'AN');
  return { heard: inhabited.filter((x) => stats.has(x.code)).length, total: inhabited.length, byContinent };
}

/** Lo que ya conoces: artistas (normalizados) y pistas, para no repetirlos. */
export function knownMusic(input: ListeningInput): { artists: Set<string>; names: string[]; ids: Set<string> } {
  const artists = new Set<string>();
  const names: string[] = [];
  const ids = new Set<string>();
  const add = (t: Track) => {
    ids.add(t.id);
    const name = (t.artist.split(',')[0] ?? t.artist).trim();
    const key = normalize(name);
    if (!key || key === 'desconocido' || artists.has(key)) return;
    artists.add(key);
    names.push(name);
  };
  for (const h of input.history) add(h.track);
  for (const t of input.favorites) add(t);
  for (const s of input.saved) s.tracks.forEach(add);
  input.liked.forEach(add);
  input.playlists.forEach(add);
  return { artists, names, ids };
}

/**
 * Próximos destinos: países con escenas que nunca escuchaste, empezando por los continentes
 * menos recorridos (para que tu mapa se llene parejo).
 */
export function nextDestinations(stats: Map<string, CountryListening>, count = 3, random: () => number = Math.random): string[] {
  const cov = coverage(stats);
  const continentShare = new Map(cov.byContinent.map((c) => [c.code, c.heard / Math.max(1, c.total)]));
  const candidates = Object.keys(SCENES).filter((code) => !stats.has(code) && countryByCode(code));
  const pool = candidates.length ? candidates : Object.keys(SCENES).sort((a, b) => (stats.get(a)?.score ?? 0) - (stats.get(b)?.score ?? 0)).slice(0, 20);
  // Sorteo ponderado: más peso a los continentes que menos conoces.
  const weighted = pool.map((code) => {
    const share = continentShare.get(countryByCode(code)?.continent as ContinentCode) ?? 0;
    return { code, weight: (1.15 - share) * (0.5 + random()) };
  });
  weighted.sort((a, b) => b.weight - a.weight);
  const picked: string[] = [];
  const continents = new Set<string>();
  for (const { code } of weighted) {
    const continent = countryByCode(code)?.continent ?? '';
    if (continents.has(continent) && weighted.length > count * 2) continue;
    picked.push(code);
    continents.add(continent);
    if (picked.length >= count) break;
  }
  return picked;
}

/** Cinco tramos de intensidad (escala logarítmica): 0 = nada. */
export function heatLevel(score: number, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (score <= 0) return 0;
  const t = Math.log(1 + score) / Math.log(1 + Math.max(max, 2));
  return Math.min(5, Math.max(1, Math.ceil(t * 5))) as 1 | 2 | 3 | 4 | 5;
}
