import type { Track } from '@shared/types';
import { cityName } from '@shared/cities';
import { countryByCode, type ContinentCode } from '@/data/countries';
import { artistKey, type HistoryEntry } from '@/stores/library';
import { countryGuessed } from './origins';

/**
 * El pasaporte sonoro: de qué países ha sonado música, cuánto y desde cuándo. Aquí solo están los datos; los
 * dibujos, en `print/passports.ts`. Cuenta escuchas de verdad, no el peso con que se enciende el mapa.
 */

export interface PassportStop {
  code: string;
  name: string;
  continent: ContinentCode;
  lat: number;
  lng: number;
  /** Cuántas escuchas. */
  plays: number;
  /** Cuándo fue cada una. */
  at: number[];
  /** La primera de todas, aunque el historial ya la haya soltado. */
  first: number;
  /** Lo que más sonó de allí, si consta en una fuente. */
  style?: string;
  city?: string;
  /** De la que sale su carátula. */
  cover?: Track;
}

export interface Passport {
  /** De más a menos escuchado. */
  stops: PassportStop[];
  total: number;
  continents: ContinentCode[];
  /** «2026», «2025 y 2026» o «2024 a 2026». */
  period: string;
  years: number[];
  /** Al historial le falta lo más viejo: las cuentas son de lo último, y la primera fecha, solo la más antigua que queda. */
  recent: boolean;
  /** Escuchas que no entran: nadie ha confirmado de dónde es quien canta. */
  left: number;
  now: number;
}

/** Lo más repetido; en un empate, lo que apareció antes. */
function commonest(values: Array<string | undefined>): string | undefined {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].reduce<[string, number] | undefined>((best, entry) => (best && best[1] >= entry[1] ? best : entry), undefined)?.[0];
}
export const capital = (text: string): string => text.charAt(0).toLocaleUpperCase('es') + text.slice(1);

/**
 * El país, si consta. No vale el que está por confirmar, el que dijo la IA ni el de la búsqueda en que apareció:
 * un sello con el país equivocado no se corrige después de compartirlo.
 */
export function provenCountry(track: Track, cache: Record<string, string>): string | undefined {
  const channel = track.artistId && cache[track.artistId];
  // Por confirmar puede ser que haya varios con ese nombre: entonces solo vale lo que se sepa de su canal.
  const code = track.countryUnchecked ? channel : track.countryCode && !countryGuessed(track) ? track.countryCode : channel || cache[artistKey(track.artist)];
  return code?.toUpperCase() || undefined;
}
/** Lo que dijo la IA no se imprime: ni el estilo ni la ciudad. */
export const provenStyle = (track: Track): string | undefined => (track.genreSource && track.genreSource !== 'ai' && track.style?.trim() ? capital(track.style.trim()) : undefined);
export function provenCity(track: Track, country?: string): string | undefined {
  const guessed = track.cityUnchecked || track.aboutSource === 'ai' || (track.origin === 'ai' && !track.aboutSource);
  const city = guessed ? undefined : cityName(track.city)?.trim();
  return city && city !== country ? city : undefined;
}

export function periodOf(from: number, to: number): string {
  if (from === to) return String(from);
  return `${from} ${to - from === 1 ? 'y' : 'a'} ${to}`;
}

export interface PassportSource {
  history: HistoryEntry[];
  artistCountry: Record<string, string>;
  /** Primeras escuchas que el historial pudo haber soltado (`stores/firstHeard.ts`). */
  firsts?: Record<string, number>;
  /** Al historial le falta lo más viejo. */
  clipped?: boolean;
  now?: number;
}

export function buildPassport({ history, artistCountry, firsts = {}, clipped = false, now = Date.now() }: PassportSource): Passport {
  const byCode = new Map<string, HistoryEntry[]>();
  for (const entry of history) {
    const code = provenCountry(entry.track, artistCountry);
    if (!code || !countryByCode(code)) continue;
    const list = byCode.get(code);
    if (list) list.push(entry);
    else byCode.set(code, [entry]);
  }
  const stops = [...byCode].map(([code, entries]): PassportStop => {
    const country = countryByCode(code)!;
    const at = entries.map((entry) => entry.playedAt).sort((a, b) => a - b);
    const tracks = entries.map((entry) => entry.track);
    return {
      code,
      name: country.name,
      continent: country.continent,
      lat: country.lat,
      lng: country.lng,
      plays: at.length,
      at,
      first: Math.min(at[0], firsts[code] ?? Infinity),
      style: commonest(tracks.map(provenStyle)),
      city: commonest(tracks.map((track) => provenCity(track, country.name))),
      cover: tracks.find((track) => track.thumbnail) ?? tracks.find((track) => track.videoId),
    };
  }).sort((a, b) => b.plays - a.plays || a.first - b.first || a.code.localeCompare(b.code));
  const dates = stops.flatMap((stop) => [stop.first, stop.at[stop.at.length - 1]]);
  const [from, to] = (dates.length ? [Math.min(...dates), Math.max(...dates)] : [now, now]).map((date) => new Date(date).getFullYear());
  const total = stops.reduce((sum, stop) => sum + stop.plays, 0);
  return {
    stops,
    total,
    left: history.length - total,
    continents: [...new Set(stops.map((stop) => stop.continent))],
    period: periodOf(from, to),
    years: from === to ? [from] : [from, to],
    recent: clipped,
    now,
  };
}
