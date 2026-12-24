import type { AtlasBridge } from '@shared/bridge';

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
      request.onsuccess = () => {
        resolve(request.result);
        // Lo caducado no se lee, pero ocupa espacio: se barre una vez por sesión, sin apuro.
        setTimeout(() => sweep(request.result), 15_000);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Lo caducado se guarda un tiempo más: si la fuente no contesta, algo viejo vale más que nada. */
const SPARE = 21 * 24 * 3600_000;

function sweep(database: IDBDatabase) {
  try {
    const now = Date.now();
    const cursor = database.transaction(STORE, 'readwrite').objectStore(STORE).openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      if (((row.value as Entry | undefined)?.exp ?? 0) + SPARE <= now) row.delete();
      row.continue();
    };
  } catch {
    // sin base: nada que barrer
  }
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

/** Lo último que se supo, aunque haya caducado. */
async function cacheStale<T>(key: string): Promise<Entry<T> | null> {
  return (memory.get(key) as Entry<T> | undefined) ?? ((await tx('readonly', (s) => s.get(key))) as Entry<T> | undefined) ?? null;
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
  }, async (error: unknown) => {
    const old = await cacheStale<T>(key);
    if (old) return old.v;
    throw error;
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
/** Tamaño del bloque que se pide y se guarda para una búsqueda de `limit` resultados. */
export const searchBlock = (limit: number) => (limit <= 20 ? 20 : 50);
const k = (...parts: unknown[]) => JSON.stringify(parts);

type Tempos = NonNullable<AtlasBridge['knowledge']['tempos']>;
type Tempo = Awaited<ReturnType<Tempos>>[number];
/** Lo que admite cada llamada a la fuente. */
const TEMPO_BATCH = 60;

/**
 * Como `cached`, pero canción por canción: cada lista repite muchas de la anterior y la fuente tiene cuota.
 */
async function cachedTempos(songs: Parameters<Tempos>[0], fetchTempos: Tempos): Promise<Tempo[]> {
  const keys = songs.map((s) => k('dz.tempo.v1', s.artist.trim().toLowerCase(), s.title.trim().toLowerCase()));
  const hits = await Promise.all(keys.map((key) => cacheGet<Tempo>(key)));
  const missing = new Map<string, Parameters<Tempos>[0][number]>();
  keys.forEach((key, i) => {
    if (!hits[i] && !inflight.has(key)) missing.set(key, songs[i]);
  });
  const wanted = [...missing];
  for (let from = 0; from < wanted.length; from += TEMPO_BATCH) {
    const batch = wanted.slice(from, from + TEMPO_BATCH);
    const request = fetchTempos(batch.map(([, song]) => song));
    batch.forEach(([key], i) => {
      const task = request
        .then((found) => {
          const value = found[i] ?? null;
          if (!value?.failed) void cacheSet(key, value, value?.bpm ? 90 * DAY : 7 * DAY);
          return value;
        }, async (error: unknown) => {
          const old = await cacheStale<Tempo>(key);
          if (old) return old.v;
          throw error;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, task);
    });
  }
  return Promise.all(keys.map((key, i) => (hits[i] ? hits[i].v : (inflight.get(key) as Promise<Tempo>))));
}

/** Envuelve el puente con caché en todas las lecturas que no dependen de tu sesión. */
/** Las respuestas de la IA se guardan aparte (lib/ai.ts), por tarea y modelo. */
export function withCache(bridge: AtlasBridge): AtlasBridge {
  const { ytm, spotify, musicbrainz, wikidata, knowledge, indie } = bridge;
  return {
    ...bridge,
    indie: indie
      ? {
          ...indie,
          releases: (query) =>
            cached(
              k('indie.v1', query.countryCode ?? '', query.tag ?? '', query.order ?? 'top'),
              query.order === 'rand' ? 15 * 60_000 : 6 * HOUR,
              () => indie.releases(query),
              notEmpty,
            ),
        }
      : undefined,
    ytm: {
      ...ytm,
      // Una página de YouTube cuesta lo mismo pida 8 o 20: se guarda por bloques y se recorta al leer.
      search: (q, o) => {
        const limit = o?.limit ?? 20;
        const block = searchBlock(limit);
        const kinds = [...(o?.kinds ?? ['song', 'video'])].sort() as Array<'song' | 'video'>;
        return cached(k('ytm.search', q.trim().toLowerCase(), block, kinds), 3 * DAY, () => ytm.search(q, { kinds, limit: block }), notEmpty).then((r) => r.slice(0, limit));
      },
      searchPlaylists: (q, limit) => cached(k('ytm.playlists', q.trim().toLowerCase(), limit), 3 * DAY, () => ytm.searchPlaylists(q, limit), notEmpty),
      // Tus «Me gusta» cambian a menudo: esos no se guardan.
      playlistTracks: (id, limit) => (id === 'LM' ? ytm.playlistTracks(id, limit) : cached(k('ytm.playlist', id, limit), 6 * HOUR, () => ytm.playlistTracks(id, limit), notEmpty)),
      radio: (v, limit) => cached(k('ytm.radio', v, limit), DAY, () => ytm.radio(v, limit), notEmpty),
      artistSongs: (name, limit, artistId, years) => cached(k('ytm.artistSongs', name.trim().toLowerCase(), limit ?? 20, artistId ?? '', years ? `${years.from}-${years.to}` : ''), DAY, () => ytm.artistSongs(name, limit, artistId, years), notEmpty),
      artistPage: ytm.artistPage
        ? (name, artistId) => cached(k('ytm.artistPage', name.trim().toLowerCase(), artistId ?? ''), 14 * DAY, () => ytm.artistPage!(name, artistId), (page) => page !== null)
        : undefined,
      album: ytm.album ? (id) => cached(k('ytm.album', id), 30 * DAY, () => ytm.album!(id), notEmpty) : undefined,
      suggestions: (q) => cached(k('ytm.suggest', q.trim().toLowerCase()), 7 * DAY, () => ytm.suggestions(q), notEmpty),
    },
    spotify: {
      ...spotify,
      searchPlaylists: spotify.searchPlaylists ? (q, limit) => cached(k('spotify.lists', q.trim().toLowerCase(), limit), 3 * DAY, () => spotify.searchPlaylists!(q, limit), notEmpty) : undefined,
      search: (q, limit) => cached(k('spotify.search', q.trim().toLowerCase(), limit), 3 * DAY, () => spotify.search(q, limit), notEmpty),
    },
    musicbrainz: {
      artists: (q) => cached(k('mb.artists', q), 14 * DAY, () => musicbrainz.artists(q), notEmpty),
      recordings: (ids, years) => cached(k('mb.recordings', ids, years), 3 * DAY, () => musicbrainz.recordings(ids, years), notEmpty),
      locate: (name) => cached(k('mb.locate', name.trim().toLowerCase()), 30 * DAY, () => musicbrainz.locate(name)),
      // La caché de identidades (por artista) vive en lib/identity.ts.
      identify: (names, options) => musicbrainz.identify(names, options),
      areaCountries: (ids) => musicbrainz.areaCountries(ids),
      status: musicbrainz.status ? () => musicbrainz.status!() : undefined,
      credits: musicbrainz.credits
        ? (artist, title) => cached(k('mb.credits', artist.trim().toLowerCase(), title.trim().toLowerCase()), 30 * DAY, () => musicbrainz.credits!(artist, title), notEmpty)
        : undefined,
      labelReleases: musicbrainz.labelReleases
        ? (label, limit) => cached(k('mb.label', label.trim().toLowerCase(), limit), 14 * DAY, () => musicbrainz.labelReleases!(label, limit), notEmpty)
        : undefined,
      archivalReleases: musicbrainz.archivalReleases
        ? (query) => cached(k('mb.archival', query), 14 * DAY, () => musicbrainz.archivalReleases!(query), notEmpty)
        : undefined,
    },
    wikidata: wikidata ? {
      artists: (q) => cached(k('wd.artists.v1', q), 14 * DAY, () => wikidata.artists(q), notEmpty),
      identify: (artists) => wikidata.identify(artists),
    } : undefined,
    knowledge: {
      ...knowledge,
      summary: (topic, options) => {
        const opts = typeof options === 'string' ? { lang: options } : (options ?? {});
        return cached(
          k('wiki.v2', topic.trim().toLowerCase(), opts.lang ?? 'es', opts.kind ?? 'music', (opts.hint ?? '').trim().toLowerCase()),
          14 * DAY,
          () => knowledge.summary(topic, options),
          (v) => v !== null,
        );
      },
      scene: knowledge.scene
        ? (options) =>
            cached(
              k('wiki.scene.v2', options.countryCode.trim().toUpperCase(), options.genre.trim().toLowerCase(), options.formedFrom ?? '', options.formedTo ?? ''),
              14 * DAY,
              () => knowledge.scene!(options),
              notEmpty,
            )
        : undefined,
      // Los textos pesan: solo se guarda qué categorías y artículos existen.
      pages: knowledge.pages
        ? (query) => (query.text ? knowledge.pages!(query) : cached(k('wiki.pages.v1', query), 7 * DAY, () => knowledge.pages!(query), notEmpty))
        : undefined,
      tagged: knowledge.tagged ? (query) => cached(k('lb.tags.v1', query), 14 * DAY, () => knowledge.tagged!(query), notEmpty) : undefined,
      tempos: knowledge.tempos ? (songs) => cachedTempos(songs, knowledge.tempos!) : undefined,
    },
  };
}
