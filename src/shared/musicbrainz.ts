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
const MIN_INTERVAL_MS = 1050;
const MAX_ACTIVE = 3;

/** `now`: lo que espera una búsqueda; `later`: tareas de fondo, solo cuando no hay nada urgente. */
type Lane = 'now' | 'later';
interface Job {
  lane: Lane;
  start(): Promise<void>;
}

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

/** Nombre comparable de un artista del catálogo, entero: «Earth, Wind & Fire» no es «Earth». */
function catalogKey(name: string): string {
  return normalize(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Lo que se busca de cada nombre: la clave (artista principal), el nombre entero y, en una colaboración, su primer artista. */
interface Wanted {
  key: string;
  query: string;
  full: string;
  fullQuery: string;
  lead?: string;
  leadQuery?: string;
}

const COLLAB = /\s+(?:&|y|e|x|con|with|vs\.?|\+|and)\s+/i;

function wanted(key: string, name: string): Wanted {
  const query = artistQueryName(name);
  // Sin cortar en la coma: «Crosby, Stills, Nash & Young», «Tyler, The Creator».
  const fullQuery = (name.split(/\s(?:feat\.?|ft\.?|featuring)\s/i)[0] ?? name).replace(/\s*-\s*topic$/i, '').replace(/\s*vevo$/i, '').trim();
  const parts = query.split(COLLAB);
  const lead = parts.length > 1 && parts[0].trim().length > 1 ? parts[0].trim() : undefined;
  return { key, query, full: catalogKey(fullQuery), fullQuery, lead: lead && catalogKey(lead), leadQuery: lead };
}

const nameClauses = (w: Wanted) => [`artist:"${escapeLucene(w.query)}"`, ...(w.full !== w.key ? [`artist:"${escapeLucene(w.fullQuery)}"`] : [])];
const aliasClauses = (w: Wanted) => [`alias:"${escapeLucene(w.query)}"`, ...(w.leadQuery ? [`artist:"${escapeLucene(w.leadQuery)}"`] : [])];

interface Found {
  raw: RawArtist;
  identity: ArtistIdentity;
  name: string;
  aliases: string[];
}

/** Los artistas de la respuesta que son ese nombre (entero primero), del más relevante al menos. */
function matchesFor(found: Found[], w: Wanted, wide = false): ArtistIdentity[] {
  const rank = (f: Found): number => {
    if (f.name === w.full || f.aliases.includes(w.full)) return 0;
    if (f.name === w.key || f.aliases.includes(w.key)) return 1;
    if (wide && w.lead && (f.name === w.lead || f.aliases.includes(w.lead))) return 2;
    return -1;
  };
  return found
    .map((f) => ({ f, r: rank(f) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || b.f.identity.score - a.f.identity.score)
    .slice(0, 6)
    .map(({ f }) => f.identity);
}

export class MusicBrainzClient {
  /** Lo que pides ahora (búsquedas) va antes que lo de segundo plano (ubicar artistas en el mapa). */
  #lanes: Record<Lane, Job[]> = { now: [], later: [] };
  #inflight = new Map<string, { promise: Promise<unknown>; job: Job }>();
  /** Inicio de la última petición, o una pausa pedida por MusicBrainz (503). */
  #next = 0;
  #active = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #locateCache = new Map<string, ArtistLocation | null>();

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly userAgent?: string,
  ) {}

  /**
   * MusicBrainz limita a una petición por segundo y por IP. Se espacian los inicios (no las
   * respuestas): si una tarda, la siguiente sale igual a su hora, con como mucho tres a la vez.
   */
  #pump(): void {
    if (this.#timer) return;
    const lane = this.#lanes.now.length ? this.#lanes.now : this.#lanes.later;
    if (!lane.length || this.#active >= MAX_ACTIVE) return;
    const wait = this.#next - Date.now();
    if (wait > 0) {
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#pump();
      }, wait);
      return;
    }
    const job = lane.shift()!;
    this.#next = Date.now() + MIN_INTERVAL_MS;
    this.#active++;
    void job.start().finally(() => {
      this.#active--;
      this.#pump();
    });
    this.#pump();
  }

  async #get<T>(path: string, params: Record<string, string>, lane: Lane = 'now'): Promise<T> {
    const url = `${BASE}/${path}?${new URLSearchParams({ ...params, fmt: 'json' }).toString()}`;
    // La misma consulta en curso se comparte; si ahora corre prisa, pasa al carril rápido.
    const running = this.#inflight.get(url);
    if (running) {
      if (lane === 'now' && running.job.lane === 'later') {
        const queued = this.#lanes.later.indexOf(running.job);
        if (queued >= 0) this.#lanes.later.splice(queued, 1);
        running.job.lane = 'now';
        if (queued >= 0) this.#lanes.now.push(running.job);
      }
      return running.promise as Promise<T>;
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.userAgent) headers['User-Agent'] = this.userAgent;
    let attempt = 0;
    const promise = new Promise<T>((resolve, reject) => {
      const job: Job = {
        lane,
        start: async () => {
          try {
            // Un servidor que no responde tampoco debe congelar las siguientes exploraciones.
            const res = await this.fetchFn(url, { headers, signal: AbortSignal.timeout(6000) });
            // 503 = límite superado: pausa toda la cola y reintenta esta misma al frente (dos veces).
            if (res.status === 503 && attempt < 2) {
              attempt++;
              this.#next = Math.max(this.#next, Date.now() + 1500 * attempt);
              this.#lanes[job.lane].unshift(job);
              return;
            }
            if (res.status === 503) throw new Error('MusicBrainz está ocupado, reintenta en unos segundos.');
            if (!res.ok) throw new Error(`MusicBrainz respondió ${res.status}`);
            resolve((await res.json()) as T);
          } catch (error) {
            reject(error);
          }
        },
      };
      this.#inflight.set(url, { promise: undefined as never, job });
      this.#lanes[lane].push(job);
    });
    this.#inflight.get(url)!.promise = promise;
    const forget = () => this.#inflight.delete(url);
    promise.then(forget, forget);
    this.#pump();
    return promise;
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
   *
   * Tres pasadas, solo para lo que falte:
   * 1. todos los nombres juntos (lotes de 10);
   * 2. si un lote llenó las 100 respuestas (nombres comunes como «Luna»), los que no salieron
   *    se repiten en lotes de 3, para que los homónimos de otro no los tapen;
   * 3. lo que siga sin aparecer se busca por alias («Splean» → «Сплин») y, si es una colaboración
   *    («Bad Bunny & J Balvin», «Rubén Blades con Seis del Solar»), por su primer artista.
   */
  async identify(names: string[], options: { background?: boolean } = {}): Promise<Record<string, ArtistIdentity[]>> {
    const lane: Lane = options.background ? 'later' : 'now';
    const out: Record<string, ArtistIdentity[]> = {};
    const todo = new Map<string, Wanted>();
    for (const name of names) {
      const key = artistLookupKey(name);
      if (!key) continue;
      const hit = this.#identityCache.get(key);
      if (hit) out[key] = hit;
      else if (!todo.has(key)) todo.set(key, wanted(key, name));
    }

    const settle = (w: Wanted, list: ArtistIdentity[], remember = true) => {
      out[w.key] = list;
      if (remember) this.#identityCache.set(w.key, list);
    };
    const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

    // 1) Por nombre.
    const crowdedOut: Wanted[] = [];
    const missing: Wanted[] = [];
    const byName = async (batch: Wanted[], retry: boolean) => {
      const { found, crowded } = await this.#lookup(batch.flatMap(nameClauses), lane);
      for (const w of batch) {
        const list = matchesFor(found, w);
        if (list.length) settle(w, list);
        else if (crowded && !retry) crowdedOut.push(w);
        else missing.push(w);
      }
    };
    await Promise.all(chunks([...todo.values()], IDENTIFY_BATCH).map((batch) => byName(batch, false)));
    // 2) Lotes repletos: los que no salieron, en grupos pequeños.
    if (crowdedOut.length) {
      await Promise.all(chunks(crowdedOut.splice(0), 3).map((batch) => byName(batch, true).catch(() => missing.push(...batch))));
    }
    // 3) Alias y primer artista de una colaboración.
    if (missing.length) {
      await Promise.all(chunks(missing, IDENTIFY_BATCH).map(async (batch) => {
        try {
          const { found } = await this.#lookup(batch.flatMap(aliasClauses), lane);
          for (const w of batch) settle(w, matchesFor(found, w, true));
        } catch {
          // Sin respuesta: no consta, pero no se recuerda (la próxima vez se vuelve a preguntar).
          for (const w of batch) settle(w, [], false);
        }
      }));
    }
    return out;
  }

  async #lookup(clauses: string[], lane: Lane): Promise<{ found: Found[]; crowded: boolean }> {
    const data = await this.#get<{ artists?: RawArtist[]; count?: number }>('artist', { query: clauses.join(' OR '), limit: '100' }, lane);
    const artists = data.artists ?? [];
    return {
      found: artists.map((raw) => ({ raw, identity: toIdentity(raw), name: catalogKey(raw.name), aliases: (raw.aliases ?? []).map((a) => catalogKey(a.name ?? '')).filter(Boolean) })),
      crowded: artists.length >= 100 || (data.count ?? 0) > artists.length,
    };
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

    // Ubicar en el mapa nunca adelanta a una búsqueda en curso.
    const data = await this.#get<{ artists?: RawArtist[] }>('artist', {
      query: `artist:"${escapeLucene(artistName)}"`,
      limit: '5',
    }, 'later');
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
