import type { AtlasBridge } from '@shared/bridge';
import { PLAN_VERSION } from '@shared/aiPlan';

/**
 * Caché local (IndexedDB + memoria) para que todo lo ya consultado sea instantáneo:
 * búsquedas, listas, radios, artistas de MusicBrainz, notas de Wikipedia y respuestas de la IA.
 * También une pedidos idénticos que se hacen a la vez.
 */

const DB_NAME = 'atlas-cache';
const STORE = 'kv';
const MAX_MEMORY = 500;

interface Entry<T = unknown> {
  v: T;
  /** Caduca (ms desde epoch). */
  exp: number;
  /** Guardado (ms). */
  at: number;
}

const memory = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return db().then(
    (database) =>
      new Promise((resolve) => {
        if (!database) return resolve(undefined);
        try {
          const request = run(database.transaction(STORE, mode).objectStore(STORE));
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

function remember(key: string, entry: Entry) {
  memory.delete(key);
  memory.set(key, entry);
  if (memory.size > MAX_MEMORY) memory.delete(memory.keys().next().value!);
}

export async function cacheGet<T>(key: string): Promise<Entry<T> | null> {
  const hot = memory.get(key) as Entry<T> | undefined;
  if (hot) return hot.exp > Date.now() ? hot : null;
  const stored = (await tx('readonly', (s) => s.get(key))) as Entry<T> | undefined;
  if (!stored || stored.exp <= Date.now()) return null;
  remember(key, stored);
  return stored;
}

export async function cacheSet<T>(key: string, value: T, ttlMs: number): Promise<void> {
  const entry: Entry<T> = { v: value, exp: Date.now() + ttlMs, at: Date.now() };
  remember(key, entry);
  await tx('readwrite', (s) => s.put(entry, key));
}

export async function cacheDelete(key: string): Promise<void> {
  memory.delete(key);
  await tx('readwrite', (s) => s.delete(key));
}

/** Cuántas entradas hay guardadas (aprox.). */
export async function cacheCount(): Promise<number> {
  return (await tx('readonly', (s) => s.count())) ?? memory.size;
}

export async function cacheClear(): Promise<void> {
  memory.clear();
  await tx('readwrite', (s) => s.clear());
}

/** Lee de la caché o produce el valor (y lo guarda si `keep` lo aprueba). */
export async function cached<T>(key: string, ttlMs: number, produce: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  const hit = await cacheGet<T>(key);
  if (hit) return hit.v;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const task = produce().then((value) => {
    if (keep(value)) void cacheSet(key, value, ttlMs);
    return value;
  });
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const notEmpty = (value: unknown[]) => value.length > 0;
const k = (...parts: unknown[]) => JSON.stringify(parts);

/** Envuelve el puente con caché en todas las lecturas que no dependen de tu sesión. */
export function withCache(bridge: AtlasBridge, extraKey: () => string = () => ''): AtlasBridge {
  const { ytm, spotify, musicbrainz, ai, knowledge } = bridge;
  return {
    ...bridge,
    ytm: {
      ...ytm,
      search: (q, o) => cached(k('ytm.search', q.trim().toLowerCase(), o?.limit ?? 20, [...(o?.kinds ?? ['song', 'video'])].sort()), 3 * DAY, () => ytm.search(q, o), notEmpty),
      searchPlaylists: (q, limit) => cached(k('ytm.playlists', q.trim().toLowerCase(), limit), 3 * DAY, () => ytm.searchPlaylists(q, limit), notEmpty),
      // Tus «Me gusta» cambian a menudo: esos no se guardan.
      playlistTracks: (id, limit) => (id === 'LM' ? ytm.playlistTracks(id, limit) : cached(k('ytm.playlist', id, limit), 6 * HOUR, () => ytm.playlistTracks(id, limit), notEmpty)),
      radio: (v, limit) => cached(k('ytm.radio', v, limit), DAY, () => ytm.radio(v, limit), notEmpty),
      suggestions: (q) => cached(k('ytm.suggest', q.trim().toLowerCase()), 7 * DAY, () => ytm.suggestions(q), notEmpty),
    },
    spotify: {
      ...spotify,
      search: (q, limit) => cached(k('spotify.search', q.trim().toLowerCase(), limit), 3 * DAY, () => spotify.search(q, limit), notEmpty),
    },
    musicbrainz: {
      artists: (q) => cached(k('mb.artists', q), 14 * DAY, () => musicbrainz.artists(q), notEmpty),
      locate: (name) => cached(k('mb.locate', name.trim().toLowerCase()), 30 * DAY, () => musicbrainz.locate(name)),
      // La caché de identidades (por artista) vive en lib/identity.ts.
      identify: (names) => musicbrainz.identify(names),
      areaCountries: (ids) => musicbrainz.areaCountries(ids),
    },
    ai: {
      ...ai,
      plan: (request, provider, model) =>
        cached(k('ai.plan', PLAN_VERSION, provider, model ?? '', extraKey(), request), 7 * DAY, () => ai.plan(request, provider, model)),
    },
    knowledge: {
      summary: (topic, lang) => cached(k('wiki', topic.trim().toLowerCase(), lang ?? 'es'), 14 * DAY, () => knowledge.summary(topic, lang), (v) => v !== null),
    },
  };
}
