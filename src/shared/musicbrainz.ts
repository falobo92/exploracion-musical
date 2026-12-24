import type { MusicBrainzQuery, MusicBrainzStatus } from './bridge';
import type { ArtistIdentity, ArtistLocation, MusicBrainzArtist, MusicBrainzRecording } from './types';
import { inYears, type Years } from './searchIntent';
import { regionById } from './regions';
import { normalize, overlap } from './text';

export interface ArchivalRelease {
  id: string;
  artist: string;
  title: string;
  year?: number;
  countryCode?: string;
  label?: string;
  catalogNumber?: string;
  format?: string;
  /** Número real de ediciones en el release-group de MusicBrainz (1 = edición única). */
  editionsCount?: number;
  url: string;
}

export interface ArchivalQuery {
  countryCode?: string;
  tag?: string;
  label?: string;
  yearFrom?: number;
  yearTo?: number;
  limit?: number;
  signal?: AbortSignal;
}

/**
 * Cliente mínimo de MusicBrainz (base de datos musical abierta, sin claves).
 * Respeta su límite de 1 petición por segundo con una cola interna.
 */
type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers?: Pick<Headers, 'get'>;
  json(): Promise<unknown>;
}>;

const BASE = 'https://musicbrainz.org/ws/2';
const MIN_INTERVAL_MS = 1050;
const MAX_ACTIVE = 3;
const REQUEST_TIMEOUT_MS = 6000;
const INITIAL_COOLDOWN_MS = 15_000;
const MAX_COOLDOWN_MS = 3 * 60_000;

/** El servidor puede pedir segundos o una fecha HTTP. La cabecera puede faltar en el navegador. */
function retryAfterMs(header: string | null | undefined): number {
  if (!header) return 0;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, 24 * 3600_000)) : 0;
}

/**
 * Con mucha carga, MusicBrainz rechaza al azar más de la mitad de las consultas y pide volver en un segundo.
 * No es una caída: se insiste a ese ritmo unas pocas veces antes de darlo por ocupado.
 */
const MAX_BRIEF_FAILURES = 6;
const brief = (delay: number) => delay > 0 && delay <= 2000;

/** El mensaje también conserva la fecha de reintento al cruzar el IPC de Electron. */
function circuitError(retryAt: number): Error {
  return new Error(`MusicBrainz está ocupado, reintenta después de ${new Date(retryAt).toISOString()}.`);
}

export function musicBrainzRetryAt(error: unknown): number | undefined {
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/MusicBrainz está ocupado, reintenta después de (\d{4}-\d\d-\d\dT[\d:.]+Z)\./);
  return match ? Date.parse(match[1]) : undefined;
}

const abortError = (signal?: AbortSignal): unknown =>
  signal?.reason ?? new DOMException('Consulta cancelada.', 'AbortError');

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/** `now`: lo que espera una búsqueda; `later`: tareas de fondo, solo cuando no hay nada urgente. */
type Lane = 'now' | 'later';
interface Job {
  lane: Lane;
  waiters: number;
  start(): Promise<void>;
  reject(error: unknown): void;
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
    musicBrainzId: a.id,
    countryCode: a.countryCode,
    area: a.area,
    areaId: a.countryCode ? undefined : place?.id,
    type: raw.type,
    begin: a.begin,
    end: a.end,
    tags: a.tags,
    places: a.places,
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
  const region = regionById(query.region);
  // Un artista de Glasgow consta con su ciudad, a menudo sin país: la región sustituye al filtro de país.
  if (region) {
    const places = region.places.slice(0, 12).map((p) => `"${escapeLucene(p)}"`).join(' OR ');
    parts.push(`(area:(${places}) OR beginarea:(${places}) OR tag:"${region.en}")`);
  } else if (query.countryCode) parts.push(`country:${query.countryCode.toUpperCase()}`);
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
  // El área principal a menudo repite el país. «begin-area» puede aportar la ciudad de origen.
  const place = raw.area?.type === 'Country' || raw.area?.['iso-3166-1-codes']?.length
    ? raw['begin-area'] ?? raw.area
    : raw.area ?? raw['begin-area'];
  return {
    id: raw.id,
    name: raw.name,
    countryCode: raw.country ?? areaCode(raw.area) ?? areaCode(raw['begin-area']),
    area: place?.type === 'Country' ? undefined : place?.name,
    places: [raw.area, raw['begin-area']].flatMap((p) => (p?.name && p.type !== 'Country' ? [p.name] : [])),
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
  #failures = 0;
  #open = false;
  #since = Date.now();
  #retryAt = 0;
  #cooldown = INITIAL_COOLDOWN_MS;
  #probing = false;
  #probeDeadline = 0;
  #reason?: string;
  #generation = 0;

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly userAgent?: string,
  ) {}

  /** Sigue abierto durante la única petición de prueba, hasta que esta responda. */
  get circuitState(): MusicBrainzStatus {
    return {
      open: this.#open,
      since: this.#since,
      retryAt: this.#open ? (this.#probing ? this.#probeDeadline : this.#retryAt) : undefined,
      ...(this.#probing ? { probing: true } : {}),
      ...(this.#open ? { reason: this.#reason } : {}),
    };
  }

  #openCircuit(delay: number, reason: string): void {
    this.#open = true;
    this.#since = Date.now();
    this.#retryAt = Math.max(this.#next, this.#since + Math.max(delay, this.#cooldown));
    this.#cooldown = Math.min(MAX_COOLDOWN_MS, this.#cooldown * 2);
    this.#probing = false;
    this.#reason = reason;
    this.#generation++;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#lanes = { now: [], later: [] };
    const error = circuitError(this.#retryAt);
    for (const { job } of this.#inflight.values()) job.reject(error);
  }

  #failed(unavailable: boolean, reason: string, delay = 0): void {
    // Un 4xx o JSON inválido demuestra que el servidor respondió: no reabre ni mantiene abierto el circuito.
    if (!unavailable) {
      this.#succeeded();
      return;
    }
    this.#failures++;
    // Si la espera solicitada excede el presupuesto de una consulta, liberar la cola ya.
    if (this.#probing || this.#failures >= (brief(delay) ? MAX_BRIEF_FAILURES : 3) || delay > REQUEST_TIMEOUT_MS) this.#openCircuit(delay, reason);
  }

  #succeeded(): void {
    this.#failures = 0;
    this.#cooldown = INITIAL_COOLDOWN_MS;
    if (this.#probing) {
      this.#probing = false;
      this.#open = false;
      this.#since = Date.now();
    }
  }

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

  async #get<T>(path: string, params: Record<string, string>, lane: Lane = 'now', signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw abortError(signal);
    const url = `${BASE}/${path}?${new URLSearchParams({ ...params, fmt: 'json' }).toString()}`;
    // La misma consulta en curso se comparte; si ahora corre prisa, pasa al carril rápido.
    const running = this.#inflight.get(url);
    if (running) {
      running.job.waiters++;
      if (lane === 'now' && running.job.lane === 'later') {
        const queued = this.#lanes.later.indexOf(running.job);
        if (queued >= 0) this.#lanes.later.splice(queued, 1);
        running.job.lane = 'now';
        if (queued >= 0) this.#lanes.now.push(running.job);
      }
      return withAbort(running.promise as Promise<T>, signal);
    }
    if (this.#open) {
      if (Date.now() < this.#retryAt || this.#probing) {
        throw circuitError(this.#probing ? this.#probeDeadline : this.#retryAt);
      }
      this.#probing = true;
      this.#probeDeadline = Math.max(Date.now(), this.#next) + REQUEST_TIMEOUT_MS;
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.userAgent) headers['User-Agent'] = this.userAgent;
    let attempt = 0;
    let started = false;
    let callerCancelled = false;
    let fetchController: AbortController | undefined;
    let removeCallerAbort = () => {};
    const promise = new Promise<T>((resolve, reject) => {
      const job: Job = {
        lane,
        waiters: 1,
        reject,
        start: async () => {
          started = true;
          const generation = this.#generation;
          const controller = new AbortController();
          fetchController = controller;
          let received = false;
          let timedOutByUs = false;
          const timeoutError = new DOMException('MusicBrainz no respondió en 6 segundos.', 'TimeoutError');
          let timer: ReturnType<typeof setTimeout>;
          const timeout = new Promise<never>((_, fail) => {
            timer = setTimeout(() => {
              timedOutByUs = true;
              fail(timeoutError);
              controller.abort(timeoutError);
            }, REQUEST_TIMEOUT_MS);
          });
          try {
            // Un servidor que no responde tampoco debe congelar las siguientes exploraciones.
            const res = await Promise.race([this.fetchFn(url, { headers, signal: controller.signal }), timeout]);
            if (generation !== this.#generation) return;
            received = true;
            // Se pausa toda la cola. Otra consulta pendiente del mismo carril tiene prioridad
            // sobre repetir la que falló, por si solo se está rechazando la búsqueda más costosa.
            if (res.status === 429 || res.status >= 500) {
              const delay = retryAfterMs(res.headers?.get('retry-after'));
              this.#failed(true, `HTTP ${res.status}`, delay);
              if (this.#open) return;
              const backoff = brief(delay) ? delay : 1500 * 2 ** Math.max(attempt, this.#failures - 1);
              this.#next = Math.max(this.#next, Date.now() + Math.max(delay, backoff));
              if (attempt < (brief(delay) ? MAX_BRIEF_FAILURES : 2)) {
                attempt++;
                this.#lanes[job.lane].push(job);
              } else {
                reject(circuitError(this.#next));
              }
              return;
            }
            if (!res.ok) throw new Error(`MusicBrainz respondió ${res.status}`);
            const data = await Promise.race([res.json(), timeout]);
            if (generation !== this.#generation) return;
            this.#succeeded();
            resolve(data as T);
          } catch (error) {
            if (generation !== this.#generation) return;
            if (!callerCancelled) {
              const timedOut = timedOutByUs || (error instanceof Error && error.name === 'TimeoutError');
              this.#failed(!received || timedOut, timedOut ? 'tiempo de espera agotado' : 'error de conexión');
            }
            reject(error);
          } finally {
            clearTimeout(timer!);
            fetchController = undefined;
          }
        },
      };
      if (signal) {
        const onAbort = () => {
          // Si otro llamador comparte la consulta en curso, no cancelamos la petición subyacente.
          if (job.waiters !== 1) return;
          callerCancelled = true;
          if (started) {
            fetchController?.abort(abortError(signal));
          } else {
            const queued = this.#lanes[job.lane].indexOf(job);
            if (queued >= 0) this.#lanes[job.lane].splice(queued, 1);
            this.#inflight.delete(url);
            reject(abortError(signal));
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        removeCallerAbort = () => signal.removeEventListener('abort', onAbort);
      }
      this.#inflight.set(url, { promise: undefined as never, job });
      this.#lanes[lane].push(job);
    });
    this.#inflight.get(url)!.promise = promise;
    const forget = () => {
      removeCallerAbort();
      this.#inflight.delete(url);
    };
    promise.then(forget, forget);
    this.#pump();
    return signal ? withAbort(promise, signal) : promise;
  }

  async artists(query: MusicBrainzQuery, options: { signal?: AbortSignal } = {}): Promise<MusicBrainzArtist[]> {
    const data = await this.#get<{ artists?: RawArtist[] }>('artist', {
      query: buildArtistQuery(query),
      limit: String(Math.min(query.limit ?? 50, 100)),
      offset: String(query.offset ?? 0),
    }, 'now', options.signal);
    return (data.artists ?? []).map(toArtist);
  }

  /** Una consulta por selección. Se exige el primer crédito y la fecha original, no la de una reedición. */
  async recordings(artistIds: string[], years: Years, options: { signal?: AbortSignal } = {}): Promise<MusicBrainzRecording[]> {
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
    const data = await this.#get<{ recordings?: Recording[] }>('recording', { query, limit: '100' }, 'now', options.signal);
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
  async identify(names: string[], options: { background?: boolean; signal?: AbortSignal } = {}): Promise<Record<string, ArtistIdentity[]>> {
    const lane: Lane = options.background ? 'later' : 'now';
    const { signal } = options;
    const out: Record<string, ArtistIdentity[]> = {};
    const todo = new Map<string, Wanted>();
    for (const name of names) {
      const key = artistLookupKey(name);
      if (!key) continue;
      const hit = this.#identityCache.get(key);
      if (hit) out[key] = hit;
      else if (!todo.has(key)) todo.set(key, wanted(key, name));
    }

    const settle = (w: Wanted, list: ArtistIdentity[]) => {
      out[w.key] = list;
      // La interfaz da una caducidad corta a los vacíos. No fijarlos aquí toda la sesión.
      if (list.length) this.#identityCache.set(w.key, list);
    };
    const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
    // Una caída a mitad de la consulta solo deja sin clave a los artistas pendientes.
    // Esperar TODOS los lotes evita descartar la respuesta válida que llega después del fallo.
    let failure: PromiseRejectedResult | undefined;
    const collect = async (batches: Promise<void>[]) => {
      const results = await Promise.allSettled(batches);
      failure ??= results.find((r) => r.status === 'rejected');
    };

    // 1) Por nombre.
    const crowdedOut: Wanted[] = [];
    const missing: Wanted[] = [];
    const byName = async (batch: Wanted[], retry: boolean) => {
      const { found, crowded } = await this.#lookup(batch.flatMap(nameClauses), lane, signal);
      for (const w of batch) {
        const list = matchesFor(found, w);
        if (list.length) settle(w, list);
        else if (crowded && !retry) crowdedOut.push(w);
        else missing.push(w);
      }
    };
    await collect(chunks([...todo.values()], IDENTIFY_BATCH).map((batch) => byName(batch, false)));
    if (signal?.aborted) throw abortError(signal);
    // 2) Lotes repletos: los que no salieron, en grupos pequeños.
    if (crowdedOut.length) {
      await collect(chunks(crowdedOut, 3).map((batch) => byName(batch, true)));
    }
    if (signal?.aborted) throw abortError(signal);
    // 3) Alias y primer artista de una colaboración.
    if (missing.length) {
      await collect(chunks(missing, IDENTIFY_BATCH).map(async (batch) => {
        const { found } = await this.#lookup(batch.flatMap(aliasClauses), lane, signal);
        for (const w of batch) settle(w, matchesFor(found, w, true));
      }));
    }
    if (failure && !Object.keys(out).length) throw failure.reason;
    return out;
  }

  async #lookup(clauses: string[], lane: Lane, signal?: AbortSignal): Promise<{ found: Found[]; crowded: boolean }> {
    const data = await this.#get<{ artists?: RawArtist[]; count?: number }>('artist', { query: clauses.join(' OR '), limit: '100' }, lane, signal);
    if (!Array.isArray(data.artists)) throw new Error('MusicBrainz no devolvió la lista de artistas.');
    const artists = data.artists;
    return {
      found: artists.map((raw) => ({ raw, identity: toIdentity(raw), name: catalogKey(raw.name), aliases: (raw.aliases ?? []).map((a) => catalogKey(a.name ?? '')).filter(Boolean) })),
      crowded: artists.length >= 100,
    };
  }

  #areaCache = new Map<string, string | null>();

  /**
   * País de cada ciudad o región (por id de área de MusicBrainz): sube por «parte de» hasta
   * encontrar una región o un país con código ISO. Como mucho tres saltos por área.
   */
  async areaCountries(ids: string[], options: { lane?: Lane; signal?: AbortSignal } = {}): Promise<Record<string, string | null>> {
    const lane: Lane = options.lane ?? 'now';
    const { signal } = options;
    const out: Record<string, string | null> = {};
    for (const id of new Set(ids)) {
      if (signal?.aborted) throw abortError(signal);
      if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
      const walked: string[] = [];
      let current: string | undefined = id;
      let found: string | null = null;
      for (let hop = 0; current && hop < 3; hop++) {
        if (signal?.aborted) throw abortError(signal);
        if (this.#areaCache.has(current)) {
          found = this.#areaCache.get(current) ?? null;
          break;
        }
        walked.push(current);
        const data: RawArea & { relations?: Array<{ type?: string; direction?: string; area?: RawArea }> } = await this.#get(
          `area/${current}`,
          { inc: 'area-rels' },
          lane,
          signal,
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
  async locate(artistName: string, options: { signal?: AbortSignal } = {}): Promise<ArtistLocation | null> {
    const key = normalize(artistName);
    if (!key) return null;
    if (this.#locateCache.has(key)) return this.#locateCache.get(key) ?? null;

    // Ubicar en el mapa nunca adelanta a una búsqueda en curso.
    const data = await this.#get<{ artists?: RawArtist[] }>('artist', {
      query: `artist:"${escapeLucene(artistName)}"`,
      limit: '5',
    }, 'later', options.signal);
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

  #creditsCache = new Map<string, string[]>();

  /**
   * Créditos de instrumentos verificados en MusicBrainz para una grabación concreta.
   * Corre en el carril lento ('later') para no retrasar nunca una búsqueda activa.
   */
  async recordingCredits(artist: string, title: string, options: { signal?: AbortSignal } = {}): Promise<string[]> {
    const cleanArtist = artistQueryName(artist);
    const cleanTitle = title.trim();
    const key = `${artistLookupKey(cleanArtist)}::${normalize(cleanTitle)}`;
    if (!cleanArtist || !cleanTitle) return [];
    if (this.#creditsCache.has(key)) return this.#creditsCache.get(key)!;
    const found = await this.#get<{ recordings?: Array<{ id?: string; score?: number }> }>(
      'recording',
      { query: `recording:"${escapeLucene(cleanTitle)}" AND artist:"${escapeLucene(cleanArtist)}"`, limit: '3' },
      'later',
      options.signal,
    );
    const best = (found.recordings ?? []).find((r) => r.id && (r.score ?? 0) >= 85);
    if (!best?.id) {
      this.#creditsCache.set(key, []);
      return [];
    }
    const detail = await this.#get<{ relations?: Array<{ type?: string; attributes?: string[] }> }>(
      `recording/${best.id}`,
      { inc: 'artist-rels' },
      'later',
      options.signal,
    );
    const instruments = [
      ...new Set(
        (detail.relations ?? [])
          .filter((r) => r.type === 'instrument' && Array.isArray(r.attributes))
          .flatMap((r) => r.attributes ?? [])
          .map((a) => a.trim().toLowerCase())
          .filter((a) => a.length >= 2 && a.length <= 40),
      ),
    // Con cuatro, la guitarra podía quedar fuera justo cuando se pidió que no la hubiera.
    ].slice(0, 12);
    this.#creditsCache.set(key, instruments);
    return instruments;
  }

  /** Lanzamientos de un sello discográfico en MusicBrainz (respaldo de C7 sin Discogs local). */
  async labelReleases(label: string, limit = 25, options: { signal?: AbortSignal } = {}): Promise<ArchivalRelease[]> {
    const clean = label.trim();
    if (!clean) return [];
    const cap = Math.min(40, Math.max(1, Math.floor(limit) || 25));
    const data = await this.#get<{
      releases?: Array<{
        id?: string;
        title?: string;
        date?: string;
        country?: string;
        'artist-credit'?: Array<{ name?: string; artist?: { name?: string } }>;
        'label-info'?: Array<{ 'catalog-number'?: string; label?: { name?: string } }>;
        media?: Array<{ format?: string }>;
        'release-group'?: { id?: string; 'first-release-date'?: string };
      }>;
    }>('release', { query: `label:"${escapeLucene(clean)}"`, limit: String(cap) }, 'later', options.signal);
    return (data.releases ?? [])
      .filter((r): r is NonNullable<typeof r> & { id: string; title: string } => Boolean(r.id && r.title))
      .map((r) => {
        const artist = r['artist-credit']?.[0]?.name || r['artist-credit']?.[0]?.artist?.name || 'Artista desconocido';
        const yearRaw = r['release-group']?.['first-release-date'] || r.date || '';
        const year = Number(yearRaw.match(/^\d{4}/)?.[0]) || undefined;
        const info = r['label-info']?.[0];
        const countryCode = r.country && /^[A-Z]{2}$/.test(r.country) ? r.country : undefined;
        return {
          id: r.id,
          artist,
          title: r.title,
          year,
          countryCode,
          label: info?.label?.name || clean,
          catalogNumber: info?.['catalog-number'] || undefined,
          format: r.media?.[0]?.format || undefined,
          url: `https://musicbrainz.org/release/${r.id}`,
        };
      });
  }

  /**
   * Consulta arqueológica: busca release-groups de una época/país/estilo y devuelve
   * cuántas ediciones reales constan (`editionsCount === 1` = edición única en MusicBrainz).
   */
  async archivalReleases(query: ArchivalQuery): Promise<ArchivalRelease[]> {
    if (query.label) return this.labelReleases(query.label, query.limit ?? 25, { signal: query.signal });
    const parts: string[] = [];
    if (query.countryCode && /^[A-Za-z]{2}$/.test(query.countryCode)) parts.push(`country:${query.countryCode.toUpperCase()}`);
    if (query.tag?.trim()) parts.push(`tag:"${escapeLucene(query.tag.trim())}"`);
    if (query.yearFrom !== undefined || query.yearTo !== undefined) {
      const from = Math.max(1880, query.yearFrom ?? 1900);
      const to = Math.min(2030, query.yearTo ?? 1995);
      parts.push(`firstreleasedate:[${Math.min(from, to)} TO ${Math.max(from, to)}]`);
    }
    if (!parts.length) return [];
    const cap = Math.min(25, Math.max(1, Math.floor(query.limit ?? 15) || 15));
    const data = await this.#get<{
      'release-groups'?: Array<{
        id?: string;
        title?: string;
        'first-release-date'?: string;
        'artist-credit'?: Array<{ name?: string; artist?: { name?: string } }>;
        count?: number;
        releases?: Array<{ country?: string; 'label-info'?: Array<{ label?: { name?: string }; 'catalog-number'?: string }>; media?: Array<{ format?: string }> }>;
      }>;
    }>('release-group', { query: parts.join(' AND '), limit: String(cap) }, 'later', query.signal);
    return (data['release-groups'] ?? [])
      .filter((g): g is NonNullable<typeof g> & { id: string; title: string } => Boolean(g.id && g.title))
      .map((g) => {
        const artist = g['artist-credit']?.[0]?.name || g['artist-credit']?.[0]?.artist?.name || 'Artista desconocido';
        const year = Number(g['first-release-date']?.match(/^\d{4}/)?.[0]) || undefined;
        const first = g.releases?.[0];
        const info = first?.['label-info']?.[0];
        const countryCode = (first?.country && /^[A-Z]{2}$/.test(first.country) ? first.country : undefined) ?? (query.countryCode?.toUpperCase() || undefined);
        const editionsCount = typeof g.count === 'number' && g.count >= 0 ? g.count : Array.isArray(g.releases) ? g.releases.length : undefined;
        return {
          id: g.id,
          artist,
          title: g.title,
          year,
          countryCode,
          label: info?.label?.name || undefined,
          catalogNumber: info?.['catalog-number'] || undefined,
          format: first?.media?.[0]?.format || undefined,
          editionsCount,
          url: `https://musicbrainz.org/release-group/${g.id}`,
        };
      });
  }
}
