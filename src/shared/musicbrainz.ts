import type { MusicBrainzQuery } from './bridge';
import type { ArtistLocation, MusicBrainzArtist } from './types';
import { normalize, overlap } from './text';

/**
 * Cliente mínimo de MusicBrainz (base de datos musical abierta, sin claves).
 * Respeta su límite de 1 petición por segundo con una cola interna.
 */
type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const BASE = 'https://musicbrainz.org/ws/2';
const MIN_INTERVAL_MS = 1100;

interface RawArtist {
  id: string;
  name: string;
  score?: number;
  country?: string;
  area?: { name?: string; 'iso-3166-1-codes'?: string[] };
  'begin-area'?: { name?: string };
  'life-span'?: { begin?: string; end?: string | null };
  tags?: Array<{ name: string; count?: number }>;
  disambiguation?: string;
}

function escapeLucene(value: string): string {
  return value.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

export function buildArtistQuery(query: MusicBrainzQuery): string {
  const parts: string[] = [];
  if (query.countryCode) parts.push(`country:${query.countryCode.toUpperCase()}`);
  const tags = (query.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (tags.length === 1) parts.push(`tag:"${escapeLucene(tags[0])}"`);
  if (tags.length > 1) parts.push(`(${tags.map((t) => `tag:"${escapeLucene(t)}"`).join(' OR ')})`);
  if (query.beginFrom || query.beginTo) {
    parts.push(`begin:[${query.beginFrom ?? '*'} TO ${query.beginTo ?? '*'}]`);
  }
  // Solo personas y grupos con al menos una etiqueta: evita orquestas genéricas y entradas vacías.
  parts.push('(type:group OR type:person)');
  return parts.join(' AND ');
}

function toArtist(raw: RawArtist): MusicBrainzArtist {
  return {
    id: raw.id,
    name: raw.name,
    countryCode: raw.country ?? raw.area?.['iso-3166-1-codes']?.[0],
    area: raw.area?.name ?? raw['begin-area']?.name,
    begin: raw['life-span']?.begin,
    end: raw['life-span']?.end ?? undefined,
    tags: (raw.tags ?? [])
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .map((t) => t.name)
      .slice(0, 8),
    disambiguation: raw.disambiguation,
    score: raw.score ?? 0,
  };
}

export class MusicBrainzClient {
  #queue: Promise<unknown> = Promise.resolve();
  #last = 0;
  #locateCache = new Map<string, ArtistLocation | null>();

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly userAgent?: string,
  ) {}

  #schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(async () => {
      const wait = this.#last + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.#last = Date.now();
      return task();
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = `${BASE}/${path}?${new URLSearchParams({ ...params, fmt: 'json' }).toString()}`;
    return this.#schedule(async () => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.userAgent) headers['User-Agent'] = this.userAgent;
      // MusicBrainz responde 503 si se supera su límite: esperamos y reintentamos dos veces.
      for (let attempt = 0; ; attempt++) {
        const res = await this.fetchFn(url, { headers });
        if (res.status === 503 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
          this.#last = Date.now();
          continue;
        }
        if (res.status === 503) throw new Error('MusicBrainz está ocupado, reintenta en unos segundos.');
        if (!res.ok) throw new Error(`MusicBrainz respondió ${res.status}`);
        return (await res.json()) as T;
      }
    });
  }

  async artists(query: MusicBrainzQuery): Promise<MusicBrainzArtist[]> {
    const data = await this.#get<{ artists?: RawArtist[] }>('artist', {
      query: buildArtistQuery(query),
      limit: String(Math.min(query.limit ?? 50, 100)),
      offset: String(query.offset ?? 0),
    });
    return (data.artists ?? []).map(toArtist);
  }

  /** Busca el país de origen de un artista por nombre (con caché). */
  async locate(artistName: string): Promise<ArtistLocation | null> {
    const key = normalize(artistName);
    if (!key) return null;
    if (this.#locateCache.has(key)) return this.#locateCache.get(key) ?? null;

    const data = await this.#get<{ artists?: RawArtist[] }>('artist', {
      query: `artist:"${escapeLucene(artistName)}"`,
      limit: '5',
    });
    const candidates = (data.artists ?? []).map(toArtist);
    const best = candidates.find(
      (a) => a.score >= 90 && (normalize(a.name) === key || overlap(artistName, a.name) >= 0.99),
    );
    const location: ArtistLocation | null = best
      ? { name: best.name, countryCode: best.countryCode, area: best.area, tags: best.tags }
      : null;
    this.#locateCache.set(key, location);
    return location;
  }
}
