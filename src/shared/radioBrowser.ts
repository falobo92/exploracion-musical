/**
 * Cliente abierto para Radio Browser API (sin claves de API).
 * Solo devuelve emisoras activas con flujo HTTPS para evitar contenido mixto.
 */

import { normalize } from './text';

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface RadioQuery {
  countryCode?: string;
  tag?: string;
  name?: string;
  limit?: number;
  signal?: AbortSignal;
}

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  homepage?: string;
  favicon?: string;
  country: string;
  countryCode: string;
  state?: string;
  tags: string[];
  codec?: string;
  bitrate?: number;
  votes: number;
  lat?: number;
  lng?: number;
}

interface RawStation {
  stationuuid?: string;
  name?: string;
  url_resolved?: string;
  url?: string;
  homepage?: string;
  favicon?: string;
  country?: string;
  countrycode?: string;
  state?: string;
  tags?: string;
  codec?: string;
  bitrate?: number;
  votes?: number;
  geo_lat?: number | null;
  geo_long?: number | null;
  lastcheckok?: number;
}

const SERVERS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
] as const;

/** Lo que se pide de más: noticias, prédicas y deportes se descartan aquí, y si no, dejaban la lista en nada. */
const SPARE = 60;
/** Una emisora hablada no dice cómo suena un país. Se mira en sus etiquetas y en su nombre. */
const SPOKEN = /\b(?:news|noticias?|nouvelles|talk|speech|hablada|sports?|deportes?|futbol|football|religio(?:n|us|so|sa)|christian|cristiana?|catholic[ao]?|catolic[ao]|gospel|bible|biblia|quran|koran|coran|islam(?:ic)?|sermon|preaching|church|iglesia|politic[as]*|parliament|information|info|weather|traffic|christmas|navidad|xmas|comedy|audiobooks?|asmr|white noise|bbc world|international)\b/;

export const playsMusic = (station: Pick<RadioStation, 'name' | 'tags'>): boolean => !SPOKEN.test(normalize(`${station.name} ${station.tags.join(' ')}`));

/** Solo música, y cada emisora una vez: muchas están repetidas con otra calidad. */
export function musicStations(stations: RadioStation[]): RadioStation[] {
  const seen = new Set<string>();
  return stations.filter((station) => {
    const key = normalize(station.name).replace(/\b(?:\d+\s*k(?:bps)?|aac\+?|mp3|hq|hd|fm|am|radio|live|online)\b|[^\p{L}\p{N}]+/gu, '') || station.id;
    if (!playsMusic(station) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const TIMEOUT_MS = 6500;
const KEEP_MS = 15 * 60_000;

const isHttps = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
};

export function cleanRadioQuery(raw: unknown): RadioQuery {
  const q = (raw ?? {}) as Record<string, unknown>;
  const code = typeof q.countryCode === 'string' && /^[A-Za-z]{2}$/.test(q.countryCode.trim()) ? q.countryCode.trim().toUpperCase() : undefined;
  const tag = typeof q.tag === 'string' ? q.tag.trim().slice(0, 60) || undefined : undefined;
  const name = typeof q.name === 'string' ? q.name.trim().slice(0, 80) || undefined : undefined;
  const limit = typeof q.limit === 'number' && Number.isFinite(q.limit) ? Math.min(40, Math.max(1, Math.round(q.limit))) : 15;
  return { countryCode: code, tag, name, limit };
}

export function parseRadioStations(data: unknown): RadioStation[] {
  if (!Array.isArray(data)) return [];
  const out: RadioStation[] = [];
  for (const row of data as RawStation[]) {
    if (row.lastcheckok === 0) continue;
    const url = isHttps(row.url_resolved) ? row.url_resolved : isHttps(row.url) ? row.url : '';
    const id = typeof row.stationuuid === 'string' ? row.stationuuid.trim() : '';
    const name = typeof row.name === 'string' ? row.name.trim().slice(0, 120) : '';
    if (!id || !name || !url) continue;
    const lat = typeof row.geo_lat === 'number' && Number.isFinite(row.geo_lat) && Math.abs(row.geo_lat) <= 90 ? row.geo_lat : undefined;
    const lng = typeof row.geo_long === 'number' && Number.isFinite(row.geo_long) && Math.abs(row.geo_long) <= 180 ? row.geo_long : undefined;
    out.push({
      id,
      name,
      url,
      homepage: isHttps(row.homepage) ? row.homepage : undefined,
      favicon: isHttps(row.favicon) ? row.favicon : undefined,
      country: typeof row.country === 'string' ? row.country.trim().slice(0, 80) : '',
      countryCode: typeof row.countrycode === 'string' ? row.countrycode.trim().toUpperCase().slice(0, 2) : '',
      state: typeof row.state === 'string' && row.state.trim() ? row.state.trim().slice(0, 80) : undefined,
      tags: typeof row.tags === 'string' ? row.tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 6) : [],
      codec: typeof row.codec === 'string' && row.codec.trim() ? row.codec.trim().slice(0, 20) : undefined,
      bitrate: typeof row.bitrate === 'number' && row.bitrate > 0 ? Math.round(row.bitrate) : undefined,
      votes: typeof row.votes === 'number' && Number.isFinite(row.votes) ? Math.max(0, Math.round(row.votes)) : 0,
      lat,
      lng,
    });
  }
  return out;
}

export class RadioBrowserClient {
  readonly #cache = new Map<string, { at: number; value: Promise<RadioStation[]> }>();

  constructor(private readonly fetcher: FetchLike, private readonly userAgent?: string) {}

  stations(raw: RadioQuery, signal?: AbortSignal): Promise<RadioStation[]> {
    const q = cleanRadioQuery(raw);
    const key = JSON.stringify(q);
    const hit = this.#cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
    const value = this.#fetchWithFailover(q, signal ?? raw.signal);
    this.#cache.set(key, { at: Date.now(), value });
    if (this.#cache.size > 120) this.#cache.delete(this.#cache.keys().next().value!);
    value.catch(() => {
      if (this.#cache.get(key)?.value === value) this.#cache.delete(key);
    });
    return value;
  }

  async #fetchWithFailover(q: RadioQuery, caller?: AbortSignal): Promise<RadioStation[]> {
    const params = new URLSearchParams({
      hidebroken: 'true',
      is_https: 'true',
      // Lo que la gente pone hoy. Los votos se juntan durante años y premian a las grandes.
      order: 'clickcount',
      reverse: 'true',
      limit: String((q.limit ?? 15) + SPARE),
    });
    if (q.countryCode) params.set('countrycode', q.countryCode);
    if (q.tag) params.set('tag', q.tag);
    if (q.name) params.set('name', q.name);
    let lastError: unknown;
    for (const host of SERVERS) {
      if (caller?.aborted) throw new DOMException('cancelado', 'AbortError');
      const local = new AbortController();
      const timer = setTimeout(() => local.abort(), TIMEOUT_MS);
      const onAbort = () => local.abort();
      caller?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await this.fetcher(`${host}/json/stations/search?${params}`, {
          signal: local.signal,
          headers: this.userAgent ? { 'User-Agent': this.userAgent } : undefined,
        });
        if (!res.ok) {
          lastError = new Error(`Radio Browser respondió ${res.status}.`);
          continue;
        }
        return musicStations(parseRadioStations(await res.json())).slice(0, q.limit ?? 15);
      } catch (error) {
        if (caller?.aborted) throw new DOMException('cancelado', 'AbortError');
        lastError = error;
      } finally {
        clearTimeout(timer);
        caller?.removeEventListener('abort', onAbort);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('No se pudieron consultar las radios en vivo.');
  }
}
