import { Innertube } from 'youtubei.js';
import { paced } from '../src/shared/paced';
import type { Years } from '../src/shared/searchIntent';
import type { ArtistListing, ArtistPage, PlaylistSummary, Track } from '../src/shared/types';
import { ytAlbum, ytArtistPage, ytArtists, ytArtistSongs, ytPlaylistTracks, ytRadio, ytSearch, ytSearchPlaylists, ytSuggestions, type SearchOptions } from '../src/shared/ytCore';
import { cached, cacheKey } from './cache';

/**
 * YouTube Music desde el servidor, sin cuenta: lo justo para buscar y armar colas.
 * (Tus listas y «Me gusta» de YouTube Music siguen siendo de la app de escritorio.)
 */

let client: Promise<Innertube> | null = null;

/** YouTube a veces tarda o bloquea por IP: mejor fallar pronto y con un mensaje claro. */
const timedFetch = paced(((input, init) => {
  const timeout = AbortSignal.timeout(8000);
  const supplied = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  return fetch(input, { ...init, signal: supplied ? AbortSignal.any([supplied, timeout]) : timeout });
}) as typeof fetch, { blocked: (status) => status === 429 || status === 403 });

export class BlockedError extends Error {}

let renewedAt = 0;

function explain(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/status code 403|status code 429|Sorry/i.test(message)) {
    // Una sesión marcada por YouTube sigue marcada: se pide otra (como mucho una vez por minuto).
    if (Date.now() - renewedAt > 60_000) {
      renewedAt = Date.now();
      client = null;
    }
    throw new BlockedError('YouTube está frenando las búsquedas desde el servidor. Prueba de nuevo en unos minutos.');
  }
  // Que no conteste también es frenar: así quien llama puede pedírselo al computador.
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || /aborted|timeout/i.test(message))) throw new BlockedError('YouTube está frenando las búsquedas: no respondió a tiempo. Prueba de nuevo en un momento.');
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
    return explain(error);
  });
  return client;
}

const HOUR = 3600;
const DAY = 24 * HOUR;

export function search(query: string, options: SearchOptions, fresh = false): Promise<Track[]> {
  const kinds = [...(options.kinds ?? ['song', 'video'])].sort();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  // Una página cuesta lo mismo pida 8 o 20: se guarda por bloques y se recorta al responder.
  const block = limit <= 20 ? 20 : 50;
  return cached(cacheKey('search', query.trim().toLowerCase(), kinds, block), 3 * DAY, async () => ytSearch(await youtube(), query, { kinds, limit: block }).catch(explain), {
    fresh,
    keep: nonEmpty,
  }).then((tracks) => tracks.slice(0, limit));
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

export function artistSongs(artistName: string, limit = 20, artistId?: string, years?: Years): Promise<Track[]> {
  const artist = artistName.trim();
  if (!artist) return Promise.resolve([]);
  const capped = Math.min(Math.max(limit, 1), 50);
  return cached(cacheKey('artist-songs', artist.toLowerCase(), capped, artistId ?? '', years ? `${years.from}-${years.to}` : ''), DAY, async () => ytArtistSongs(await youtube(), artist, { limit: capped, artistId, years }).catch(explain), { keep: nonEmpty });
}

/** El público cambia despacio: una semana. */
export function artists(name: string): Promise<ArtistListing[]> {
  const wanted = name.trim();
  if (!wanted) return Promise.resolve([]);
  return cached(cacheKey('artists', wanted.toLowerCase()), 7 * DAY, async () => ytArtists(await youtube(), wanted).catch(explain), { keep: nonEmpty });
}

export function artistPage(name: string, artistId?: string): Promise<ArtistPage | null> {
  const wanted = name.trim();
  if (!wanted && !artistId) return Promise.resolve(null);
  return cached(cacheKey('artist-page', wanted.toLowerCase(), artistId ?? ''), 7 * DAY, async () => ytArtistPage(await youtube(), wanted, artistId).catch(explain), { keep: (page) => page !== null });
}

export function album(id: string): Promise<Track[]> {
  return cached(cacheKey('album', id), 7 * DAY, async () => ytAlbum(await youtube(), id).catch(explain), { keep: nonEmpty });
}

export function suggestions(input: string): Promise<string[]> {
  const q = input.trim().toLowerCase();
  if (!q) return Promise.resolve([]);
  return cached(cacheKey('suggest', q), 7 * DAY, async () => ytSuggestions(await youtube(), q).catch(() => []), { keep: nonEmpty });
}

/** YouTube arma una lista de paso, sin cuenta y por unas horas, y responde con una redirección a ella. */
export async function passList(ids: string[]): Promise<string | null> {
  const response = await timedFetch(`https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}`, { redirect: 'manual' });
  await response.body?.cancel().catch(() => undefined);
  const list = /[?&]list=([\w-]{10,80})/.exec(response.headers.get('location') ?? '')?.[1];
  return list ?? null;
}

/** Calienta el cliente al arrancar la instancia (la primera búsqueda sale antes). */
export function warmUp(): void {
  void youtube().catch(() => undefined);
}
