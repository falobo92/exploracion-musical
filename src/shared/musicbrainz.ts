import type { MusicBrainzQuery } from './bridge';
import type { ArtistIdentity, ArtistLocation, MusicBrainzArtist, MusicBrainzRecording } from './types';
import { inYears, type Years } from './searchIntent';
import { normalize, overlap } from './text';

/**
 * Cliente mínimo de MusicBrainz (base de datos musical abierta, sin claves).
 * Respeta su límite de 1 petición por segundo con una cola interna.
 */
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const BASE = 'https://musicbrainz.org/ws/2';
const MIN_INTERVAL_MS = 1100;

interface RawArea {
  id?: string;
  name?: string;
  type?: string;
  'iso-3166-1-codes'?: string[];
  'iso-3166-2-codes'?: string[];
}

/** País de un área si lo dice ella misma (país: «CL»; región: «CL-RM» → «CL»). */
function areaCode(area: RawArea | undefined): string | undefined {
  const country = area?.['iso-3166-1-codes']?.[0];
  if (country) return country.toUpperCase();
  const region = area?.['iso-3166-2-codes']?.[0];
  return region ? region.slice(0, 2).toUpperCase() : undefined;
}

interface RawArtist {
  id: string;
  name: string;
  score?: number;
  country?: string;
  area?: RawArea;
  'begin-area'?: RawArea;
  'life-span'?: { begin?: string; end?: string | null };
  tags?: Array<{ name: string; count?: number }>;
  disambiguation?: string;
  type?: string;
  aliases?: Array<{ name?: string }>;
}

/**
 * Nombre de artista comparable: sin acentos ni mayúsculas, sin «- Topic», «VEVO», «Oficial»
 * ni invitados («feat.», segundo artista tras la coma).
 */
export function artistLookupKey(name: string): string {
  return normalize(artistQueryName(name))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** El nombre tal como se busca: el artista principal, sin sufijos de canal. */
export function artistQueryName(name: string): string {
  const main = name.split(/,|\s(?:feat\.?|ft\.?|featuring)\s/i)[0] ?? name;
  return main
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\s*vevo$/i, '')
    .replace(/\s+(oficial|official|channel|canal)$/i, '')
    .trim();
}

function toIdentity(raw: RawArtist): ArtistIdentity {
  const a = toArtist(raw);
  // Si el área es una ciudad, MusicBrainz no dice el país: se guarda su id para averiguarlo.
  const place = raw.area?.id ? raw.area : raw['begin-area'];
  return {
    name: a.name,
    countryCode: a.countryCode,
    area: a.area,
    areaId: a.countryCode ? undefined : place?.id,
    type: raw.type,
    begin: a.begin,
    end: a.end,
    tags: a.tags.slice(0, 5),
    disambiguation: a.disambiguation,
    score: a.score,
  };
}

/** Cuántos nombres van en cada consulta por lotes. */
export const IDENTIFY_BATCH = 10;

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
  parts.push(query.groupsOnly ? 'type:group' : '(type:group OR type:person)');
  return parts.join(' AND ');
}

function toArtist(raw: RawArtist): MusicBrainzArtist {
  return {
    id: raw.id,
    name: raw.name,
    countryCode: raw.country ?? areaCode(raw.area) ?? areaCode(raw['begin-area']),
    area: raw.area?.name ?? raw['begin-area']?.name,
    begin: raw['life-span']?.begin,
    end: raw['life-span']?.end ?? undefined,
    tags: (raw.tags ?? [])
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .map((t) => t.name)
      .slice(0, 8),
    disambiguation: raw.disambiguation,
    type: raw.type,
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
        // Un servidor que no responde tampoco debe congelar las siguientes exploraciones.
        const res = await this.fetchFn(url, { headers, signal: AbortSignal.timeout(5500) });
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

  /** Una consulta por selección. Se exige el primer crédito y la fecha original, no la de una reedición. */
  async recordings(artistIds: string[], years: Years): Promise<MusicBrainzRecording[]> {
    if (!Array.isArray(artistIds) || !Number.isInteger(years?.from) || !Number.isInteger(years?.to)) return [];
    const ids = new Set(artistIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 16));
    if (!ids.size) return [];
    const credits = [...ids].map((id) => `arid:${id}`).join(' OR ');
    const query = `(${credits}) AND firstreleasedate:[${years.from}-01-01 TO ${years.to}-12-31] AND status:official`;
    type Recording = {
      title?: string;
      'first-release-date'?: string;
      'artist-credit'?: Array<{ artist?: { id?: string } }>;
    };
    const data = await this.#get<{ recordings?: Recording[] }>('recording', { query, limit: '100' });
    return (data.recordings ?? []).flatMap((r) => {
      const artistId = r['artist-credit']?.[0]?.artist?.id;
      const year = r['first-release-date']?.slice(0, 4);
      if (!artistId || !ids.has(artistId) || !year || !inYears(year, years) || !r.title) return [];
      return [{ artistId, title: r.title, year }];
    });
  }

  #identityCache = new Map<string, ArtistIdentity[]>();

  /**
   * Identifica varios artistas con una sola consulta por lote de nombres. Para cada nombre
   * devuelve los artistas con ese nombre exacto (o alias), del más probable al menos.
   */
  async identify(names: string[]): Promise<Record<string, ArtistIdentity[]>> {
    const out: Record<string, ArtistIdentity[]> = {};
    const todo = new Map<string, string>();
    for (const name of names) {
      const key = artistLookupKey(name);
      if (!key) continue;
      const hit = this.#identityCache.get(key);
      if (hit) out[key] = hit;
      else if (!todo.has(key)) todo.set(key, artistQueryName(name));
    }
    const entries = [...todo];
    for (let i = 0; i < entries.length; i += IDENTIFY_BATCH) {
      const batch = entries.slice(i, i + IDENTIFY_BATCH);
      const query = batch.map(([, name]) => `artist:"${escapeLucene(name)}"`).join(' OR ');
      const data = await this.#get<{ artists?: RawArtist[] }>('artist', { query, limit: '100' });
      const found = (data.artists ?? []).map((raw) => ({ raw, identity: toIdentity(raw) }));
      for (const [key] of batch) {
        const matches = found
          .filter(({ raw }) => artistLookupKey(raw.name) === key || (raw.aliases ?? []).some((alias) => alias.name && artistLookupKey(alias.name) === key))
          .map(({ identity }) => identity)
          .sort((a, b) => b.score - a.score)
          .slice(0, 6);
        this.#identityCache.set(key, matches);
        out[key] = matches;
      }
    }
    return out;
  }

  #areaCache = new Map<string, string | null>();

  /**
   * País de cada ciudad o región (por id de área de MusicBrainz): sube por «parte de» hasta
   * encontrar una región o un país con código ISO. Como mucho tres saltos por área.
   */
  async areaCountries(ids: string[]): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    for (const id of new Set(ids)) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
      const walked: string[] = [];
      let current: string | undefined = id;
      let found: string | null = null;
      for (let hop = 0; current && hop < 3; hop++) {
        if (this.#areaCache.has(current)) {
          found = this.#areaCache.get(current) ?? null;
          break;
        }
        walked.push(current);
        const data: RawArea & { relations?: Array<{ type?: string; direction?: string; area?: RawArea }> } = await this.#get(
          `area/${current}`,
          { inc: 'area-rels' },
        );
        const own = areaCode(data);
        if (own) {
          found = own;
          break;
        }
        const parents = (data.relations ?? []).filter((r) => r.type === 'part of' && r.direction === 'backward' && r.area);
        const coded = parents.map((r) => areaCode(r.area)).find(Boolean);
        if (coded) {
          found = coded;
          break;
        }
        current = parents[0]?.area?.id;
      }
      for (const step of walked) this.#areaCache.set(step, found);
      out[id] = found;
    }
    return out;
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
