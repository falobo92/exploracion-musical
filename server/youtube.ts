import { Innertube } from 'youtubei.js';
import type { PlaylistSummary, Track } from '../src/shared/types';
import { ytPlaylistTracks, ytRadio, ytSearch, ytSearchPlaylists, ytSuggestions, type SearchOptions } from '../src/shared/ytCore';
import { cached, cacheKey } from './cache';

/**
 * YouTube Music desde el servidor, sin cuenta: lo justo para buscar y armar colas.
 * (Tus listas y «Me gusta» de YouTube Music siguen siendo de la app de escritorio.)
 */

let client: Promise<Innertube> | null = null;

/** YouTube a veces tarda o bloquea por IP: mejor fallar pronto y con un mensaje claro. */
const timedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(8000) });

export class BlockedError extends Error {}

function explain(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/status code 403|status code 429|Sorry/i.test(message)) {
    throw new BlockedError('YouTube está frenando las búsquedas desde el servidor. Prueba de nuevo en unos minutos.');
  }
  throw error;
}

const nonEmpty = (list: unknown[]) => list.length > 0;

function youtube(): Promise<Innertube> {
  client ??= Innertube.create({
    fetch: timedFetch,
    lang: 'es',
    location: 'CL',
    // Solo leemos datos; no hace falta descargar el reproductor de YouTube (mucho más rápido en frío).
    retrieve_player: false,
    generate_session_locally: true,
  }).catch((error: unknown) => {
    client = null;
    throw error;
  });
  return client;
}

const HOUR = 3600;
const DAY = 24 * HOUR;

export function search(query: string, options: SearchOptions, fresh = false): Promise<Track[]> {
  const kinds = [...(options.kinds ?? ['song', 'video'])].sort();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  return cached(cacheKey('search', query.trim().toLowerCase(), kinds, limit), 3 * DAY, async () => ytSearch(await youtube(), query, { kinds, limit }).catch(explain), {
    fresh,
    keep: nonEmpty,
  });
}

export function searchPlaylists(query: string, limit = 8): Promise<PlaylistSummary[]> {
  return cached(cacheKey('playlists', query.trim().toLowerCase(), limit), 3 * DAY, async () => ytSearchPlaylists(await youtube(), query, limit).catch(explain), { keep: nonEmpty });
}

export function playlistTracks(id: string, limit = 100): Promise<Track[]> {
  return cached(cacheKey('playlist', id, limit), DAY, async () => ytPlaylistTracks(await youtube(), id, limit).catch(explain), { keep: nonEmpty });
}

export function radio(videoId: string, limit = 25): Promise<Track[]> {
  return cached(cacheKey('radio', videoId, limit), DAY, async () => ytRadio(await youtube(), videoId, limit).catch(explain), { keep: nonEmpty });
}

export function suggestions(input: string): Promise<string[]> {
  const q = input.trim().toLowerCase();
  if (!q) return Promise.resolve([]);
  return cached(cacheKey('suggest', q), 7 * DAY, async () => ytSuggestions(await youtube(), q).catch(() => []), { keep: nonEmpty });
}

/** Calienta el cliente al arrancar la instancia (la primera búsqueda sale antes). */
export function warmUp(): void {
  void youtube().catch(() => undefined);
}
