import type { Popularity, Track } from '@shared/types';
import { inYears, type Years } from '@shared/searchIntent';
import { normalize, shuffle } from '@shared/text';
import { applyPopularity, artistKeyOf, mergeResults, type Criteria } from './discovery';
import type { ExploreNote } from './exploreRun';
import { matchesGenre } from './relevance';
import { searchKey, type SearchQuery } from './searchQuery';

/**
 * Lo que ya se averiguó y quedó comprobado, en una base local (IndexedDB) con índices:
 *
 * - `searches`: cada búsqueda en JSON (consulta canónica + selección + nota). Una búsqueda que vuelve
 *   (escrita igual o de otra forma) sale al instante, sin IA, sin YouTube y sin MusicBrainz.
 * - `tracks`: cada canción con los datos que un catálogo comprobó (país del artista, estilos del
 *   artista, año de publicación, reproducciones). Con ellas se arma una escena ya conocida sin buscar.
 *
 * Solo se guarda lo cierto: una selección con países o popularidad sin comprobar caduca en una hora,
 * y una canción entra en `tracks` solo con su país verificado en MusicBrainz o Wikidata. Los años que
 * propone la IA nunca cuentan como verificados.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Selección con todo comprobado: un mes. */
export const CERTAIN_TTL_MS = 30 * DAY;
/** Selección con algo sin comprobar: una hora (se renueva cuando la verificación de fondo termina). */
export const UNCERTAIN_TTL_MS = HOUR;
/** Las reproducciones cambian: para filtrar por popularidad solo valen las vistas hace menos de un mes. */
export const VIEWS_FRESH_MS = 30 * DAY;
/** Canciones conocidas que se conservan (las vistas hace más tiempo se descartan primero). */
export const MAX_KNOWN_TRACKS = 20_000;

/** Súbelo cuando cambie qué canciones valen en una búsqueda por fechas: lo guardado con otras reglas no se reutiliza. */
const DATE_RULES = 2;
const usesDates = (query: SearchQuery) => Boolean(query.released || query.formed || query.emerging);

export interface SearchRecord {
  /** `searchKey(query)`. */
  key: string;
  query: SearchQuery;
  /** Lo pedido tal cual (texto, mapa, popularidad, cantidad). */
  criteria: Criteria;
  /** Cantidad pedida al guardarla: sirve para pedir esa cantidad o menos. */
  count: number;
  tracks: Track[];
  note: ExploreNote;
  /** IA que participó («claude:modelo:esfuerzo») o null si se armó sin IA. */
  ai: string | null;
  /** Clave de la escena (país + género + período), para reutilizar su descripción. */
  scene?: string;
  /** Todas las canciones con país y popularidad comprobados. */
  certain: boolean;
  /** `DATE_RULES` con que se eligieron las canciones. */
  dateRules?: number;
  savedAt: number;
  expiresAt: number;
}

export interface KnownTrack {
  /** Id de la pista (`yt:<videoId>`). */
  id: string;
  /** La pista lista para mostrar y reproducir (sin datos propios de una búsqueda concreta). */
  track: Track;
  artistKey: string;
  countryCode: string;
  countrySource: NonNullable<Track['countrySource']>;
  /** Estilos con evidencia: etiquetas del artista en el catálogo o la categoría de Wikipedia de su escena. */
  genres: string[];
  /** Año de publicación de catálogo (nunca el que estima la IA). */
  year?: string;
  views?: number;
  viewsAt?: number;
  firstSeen: number;
  seenAt: number;
}

/* ───────────────────────── Reglas de certeza (puras) ───────────────────────── */

/** ¿La selección entera está comprobada? (país y popularidad, como pide la búsqueda) */
export function selectionIsCertain(tracks: Track[]): boolean {
  return tracks.every((t) => !t.countryUnchecked && !t.popularityUnchecked);
}

export const ttlFor = (tracks: Track[]) => (selectionIsCertain(tracks) ? CERTAIN_TTL_MS : UNCERTAIN_TTL_MS);

/** La pista sin lo que solo vale para la búsqueda en que apareció. */
function portable(t: Track): Track {
  const { countryUnchecked: _c, popularityUnchecked: _p, countryHint: _h, note: _n, origin: _o, kept: _k, evidence: _e, ...rest } = t;
  return rest;
}

/**
 * Lo que se sabe con certeza de una pista, o null si no hay nada que valga la pena guardar.
 * Exige una pista reproducible y el país del artista comprobado en un catálogo.
 */
export function verifiedFacts(
  t: Track,
  evidence: { tags?: string[]; sceneGenre?: string } = {},
  now = Date.now(),
): KnownTrack | null {
  if (!t.videoId || !t.countryCode || !t.countrySource || t.countryUnchecked) return null;
  const genres = new Set((evidence.tags ?? []).map(normalize).filter(Boolean));
  // La lista de Wikipedia de una escena («Grupos de rock de Chile») acredita ese estilo.
  if (t.genreSource === 'wikipedia' && evidence.sceneGenre) genres.add(normalize(evidence.sceneGenre));
  return {
    id: t.id,
    track: portable(t),
    artistKey: artistKeyOf(t.artist),
    countryCode: t.countryCode,
    countrySource: t.countrySource,
    genres: [...genres].sort(),
    year: t.year && !t.estimatedYear ? t.year : undefined,
    views: t.views,
    viewsAt: t.views !== undefined ? now : undefined,
    firstSeen: now,
    seenAt: now,
  };
}

/** Junta lo ya sabido con lo nuevo. Si un catálogo cambió el país del artista, manda lo más reciente. */
export function mergeKnown(old: KnownTrack | undefined, next: KnownTrack): KnownTrack {
  if (!old) return next;
  const sameArtist = old.countryCode === next.countryCode;
  const years = [old.year, next.year].filter((y): y is string => Boolean(y)).sort();
  const newerViews = next.viewsAt !== undefined && (old.viewsAt === undefined || next.viewsAt >= old.viewsAt);
  return {
    ...next,
    track: { ...old.track, ...next.track },
    genres: sameArtist ? [...new Set([...old.genres, ...next.genres])].sort() : next.genres,
    // La primera publicación es la más antigua de las comprobadas.
    year: years[0],
    views: newerViews ? next.views : old.views,
    viewsAt: newerViews ? next.viewsAt : old.viewsAt,
    firstSeen: Math.min(old.firstSeen, next.firstSeen),
  };
}

export interface PoolRequest {
  country: string;
  genres: string[];
  released?: Years;
  popularity: Popularity;
  count: number;
  /** Fama conocida del artista (máximo de reproducciones de sus vídeos). */
  fame?: (artist: string) => number | undefined;
  exclude?: (t: Track) => boolean;
  random?: () => number;
  now?: number;
}

/**
 * Arma una selección solo con canciones ya comprobadas (null si no alcanzan para la cantidad pedida).
 * Aplica los mismos filtros que la búsqueda en vivo: estilo del artista, año de catálogo dentro del
 * período, popularidad con reproducciones recientes y como mucho dos canciones por artista.
 */
export function pickFromKnown(rows: KnownTrack[], req: PoolRequest): Track[] | null {
  const now = req.now ?? Date.now();
  const candidates: Track[] = [];
  for (const row of rows) {
    if (row.countryCode !== req.country) continue;
    if (!row.genres.length || !matchesGenre(row.genres, req.genres)) continue;
    if (req.released && !(row.year && inYears(row.year, req.released))) continue;
    const freshViews = row.views !== undefined && row.viewsAt !== undefined && now - row.viewsAt < VIEWS_FRESH_MS;
    if (req.popularity !== 'any' && !freshViews) continue;
    const track: Track = {
      ...row.track,
      countryCode: row.countryCode,
      countrySource: row.countrySource,
      // Sus estilos constan en un catálogo: por eso está en esta base.
      genreSource: row.track.genreSource && row.track.genreSource !== 'ai' ? row.track.genreSource : row.countrySource === 'youtube' ? undefined : row.countrySource,
      ...(row.year ? { year: row.year, estimatedYear: false } : {}),
      ...(freshViews ? { views: row.views } : {}),
    };
    if (req.exclude?.(track)) continue;
    candidates.push(track);
  }
  if (candidates.length < req.count) return null;
  const fame = new Map<string, number>();
  if (req.fame) {
    for (const t of candidates) {
      const views = req.fame(t.artist);
      if (views !== undefined && views >= 0) fame.set(artistKeyOf(t.artist), views);
    }
  }
  const fitting = applyPopularity(candidates, req.popularity, candidates.length, fame).kept.filter((t) => !t.popularityUnchecked);
  const chosen = mergeResults([shuffle(fitting, req.random)], req.count, 2);
  return chosen.length >= req.count ? chosen : null;
}

/* ───────────────────────── Almacén ───────────────────────── */

type StoreName = 'searches' | 'tracks';
const KEY_PATH: Record<StoreName, string> = { searches: 'key', tracks: 'id' };
/** Índice → campo. */
const INDEXES: Record<StoreName, Record<string, string>> = {
  searches: { scene: 'scene', expiresAt: 'expiresAt' },
  tracks: { country: 'countryCode', artist: 'artistKey', seenAt: 'seenAt' },
};

interface Backend {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  getMany<T>(store: StoreName, keys: string[]): Promise<Array<T | undefined>>;
  put(store: StoreName, values: object[]): Promise<void>;
  byIndex<T>(store: StoreName, index: string, value: IDBValidKey): Promise<T[]>;
  count(store: StoreName): Promise<number>;
  clear(): Promise<void>;
}

/** Sin IndexedDB (pruebas, entornos raros): lo mismo, en memoria. */
class MemoryBackend implements Backend {
  #data: Record<StoreName, Map<string, object>> = { searches: new Map(), tracks: new Map() };
  async get<T>(store: StoreName, key: string) {
    return structuredClone(this.#data[store].get(key)) as T | undefined;
  }
  async getMany<T>(store: StoreName, keys: string[]) {
    return keys.map((k) => structuredClone(this.#data[store].get(k)) as T | undefined);
  }
  async put(store: StoreName, values: object[]) {
    for (const v of values) this.#data[store].set(String((v as Record<string, unknown>)[KEY_PATH[store]]), structuredClone(v));
  }
  async byIndex<T>(store: StoreName, index: string, value: IDBValidKey) {
    const field = INDEXES[store][index];
    return [...this.#data[store].values()].filter((v) => (v as Record<string, unknown>)[field] === value).map((v) => structuredClone(v) as T);
  }
  async count(store: StoreName) {
    return this.#data[store].size;
  }
  async clear() {
    this.#data.searches.clear();
    this.#data.tracks.clear();
  }
}

const DB_NAME = 'atlas-knowledge';
/** v2: se vacía lo guardado con la v1, que pudo aceptar estilos imposibles por época (ver `genreEra`). */
const DB_VERSION = 2;

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

class IndexedDbBackend implements Backend {
  #db: Promise<IDBDatabase>;
  constructor() {
    this.#db = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = request.result;
        for (const store of ['searches', 'tracks'] as const) {
          if (db.objectStoreNames.contains(store)) {
            if (event.oldVersion < 2) request.transaction?.objectStore(store).clear();
            continue;
          }
          const os = db.createObjectStore(store, { keyPath: KEY_PATH[store] });
          for (const [name, field] of Object.entries(INDEXES[store])) os.createIndex(name, field);
        }
      };
      request.onsuccess = () => {
        resolve(request.result);
        // Lo caducado no se lee, pero ocupa espacio: se barre una vez por sesión, sin apuro.
        setTimeout(() => void this.#sweep(request.result).catch(() => undefined), 20_000);
      };
      request.onerror = () => reject(request.error);
    });
    // Si la base no abre, cada operación falla por su cuenta (y `safe` sigue sin ella).
    this.#db.catch(() => undefined);
  }

  async #store(store: StoreName, mode: IDBTransactionMode) {
    return (await this.#db).transaction(store, mode).objectStore(store);
  }

  async #sweep(db: IDBDatabase) {
    const expired = db.transaction('searches', 'readwrite').objectStore('searches').index('expiresAt').openCursor(IDBKeyRange.upperBound(Date.now()));
    expired.onsuccess = () => {
      const row = expired.result;
      if (!row) return;
      row.delete();
      row.continue();
    };
    let extra = (await done(db.transaction('tracks', 'readonly').objectStore('tracks').count())) - MAX_KNOWN_TRACKS;
    if (extra <= 0) return;
    // Se libera un margen para no barrer en cada sesión.
    extra += Math.round(MAX_KNOWN_TRACKS / 10);
    const oldest = db.transaction('tracks', 'readwrite').objectStore('tracks').index('seenAt').openCursor();
    oldest.onsuccess = () => {
      const row = oldest.result;
      if (!row || extra-- <= 0) return;
      row.delete();
      row.continue();
    };
  }

  async get<T>(store: StoreName, key: string) {
    return (await done((await this.#store(store, 'readonly')).get(key))) as T | undefined;
  }
  async getMany<T>(store: StoreName, keys: string[]) {
    const os = await this.#store(store, 'readonly');
    return Promise.all(keys.map((k) => done(os.get(k)) as Promise<T | undefined>));
  }
  async put(store: StoreName, values: object[]) {
    if (!values.length) return;
    const tx = (await this.#db).transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const v of values) os.put(v);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async byIndex<T>(store: StoreName, index: string, value: IDBValidKey) {
    return (await done((await this.#store(store, 'readonly')).index(index).getAll(value))) as T[];
  }
  async count(store: StoreName) {
    return done((await this.#store(store, 'readonly')).count());
  }
  async clear() {
    for (const store of ['searches', 'tracks'] as const) await done((await this.#store(store, 'readwrite')).clear());
  }
}

let backend: Backend | null = null;
function base(): Backend {
  backend ??= typeof indexedDB !== 'undefined' ? new IndexedDbBackend() : new MemoryBackend();
  return backend;
}

/** Solo para pruebas: empieza con una base vacía en memoria. */
export function resetKnowledgeForTests(): void {
  backend = new MemoryBackend();
}

/** Ninguna falla de la base local detiene una búsqueda: se sigue como si no hubiera nada guardado. */
async function safe<T>(task: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await task();
  } catch (error) {
    console.warn('[conocimiento]', error);
    return fallback;
  }
}

/* ───────────────────────── API ───────────────────────── */

/**
 * La búsqueda guardada que responde a esta consulta, recortada a la cantidad pedida (o null).
 * Una selección armada sin IA no reemplaza una exploración con IA cuando ahora hay una activa.
 */
export function findSearch(query: SearchQuery, options: { count: number; aiActive: boolean; now?: number }): Promise<SearchRecord | null> {
  return safe(async () => {
    const record = await base().get<SearchRecord>('searches', searchKey(query));
    if (!record || record.expiresAt <= (options.now ?? Date.now())) return null;
    if (record.count < options.count || !record.tracks.length) return null;
    if (options.aiActive && !record.ai) return null;
    if (usesDates(query) && record.dateRules !== DATE_RULES) return null;
    return { ...record, tracks: record.tracks.slice(0, options.count) };
  }, null);
}

/** `maxAge` acorta la vida de una selección incompleta, aunque lo que trae esté comprobado. */
export function saveSearch(input: Omit<SearchRecord, 'key' | 'certain' | 'dateRules' | 'savedAt' | 'expiresAt'>, now = Date.now(), maxAge = Infinity): Promise<void> {
  return safe(async () => {
    const certain = selectionIsCertain(input.tracks);
    const record: SearchRecord = {
      ...input,
      key: searchKey(input.query),
      certain,
      dateRules: DATE_RULES,
      savedAt: now,
      expiresAt: now + Math.min(maxAge, certain ? CERTAIN_TTL_MS : UNCERTAIN_TTL_MS),
    };
    await base().put('searches', [record]);
  }, undefined);
}

/** Guarda lo comprobado de estas pistas. Devuelve cuántas entraron. */
export function rememberTracks(
  tracks: Track[],
  evidence: { tagsOf?: (t: Track) => string[] | undefined; sceneGenre?: string } = {},
  now = Date.now(),
): Promise<number> {
  return safe(async () => {
    const facts = tracks
      .map((t) => verifiedFacts(t, { tags: evidence.tagsOf?.(t), sceneGenre: evidence.sceneGenre }, now))
      .filter((f): f is KnownTrack => Boolean(f));
    if (!facts.length) return 0;
    const previous = await base().getMany<KnownTrack>('tracks', facts.map((f) => f.id));
    await base().put('tracks', facts.map((f, i) => mergeKnown(previous[i], f)));
    return facts.length;
  }, 0);
}

/** Canciones comprobadas de un país (para armar una escena sin buscar). */
export function knownTracksOf(country: string): Promise<KnownTrack[]> {
  return safe(() => base().byIndex<KnownTrack>('tracks', 'country', country), []);
}

/** La descripción más reciente que se escribió para esta escena (de cualquier búsqueda equivalente). */
export function sceneNote(scene: string, now = Date.now()): Promise<SearchRecord['note'] | null> {
  return safe(async () => {
    const records = await base().byIndex<SearchRecord>('searches', 'scene', scene);
    const best = records
      .filter((r) => r.expiresAt > now && r.note.storyStatus === 'done' && r.note.story)
      .sort((a, b) => b.savedAt - a.savedAt)[0];
    return best?.note ?? null;
  }, null);
}

export function knowledgeStats(): Promise<{ searches: number; tracks: number }> {
  return safe(async () => ({ searches: await base().count('searches'), tracks: await base().count('tracks') }), { searches: 0, tracks: 0 });
}

export function knowledgeClear(): Promise<void> {
  return safe(() => base().clear(), undefined);
}
