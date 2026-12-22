import type { Session } from 'electron';
import { Innertube, YTNodes } from 'youtubei.js';
import type { Years } from '@shared/searchIntent';
import { encodeBridgeError, type YtmSearchOptions } from '@shared/bridge';
import type { AccountStatus, ArtistListing, ArtistPage, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { bestThumbnail, ytAlbum, ytArtistPage, ytArtists, ytArtistSongs, ytPlaylistTracks, ytRadio, ytSearch, ytSearchPlaylists, ytSuggestions } from '@shared/ytCore';
import { cookieHeader, hasCookie } from './session';

/**
 * YouTube Music / YouTube a través de la API interna de la web (InnerTube) usando
 * las cookies de TU sesión iniciada en la app. Sin claves, sin cuota de la Data API.
 */

const YT_URL = 'https://www.youtube.com';
const AUTH_COOKIES = ['SAPISID', '__Secure-3PAPISID'];

const statusOf = (error: unknown) => /status code (\d{3})/.exec(error instanceof Error ? error.message : String(error))?.[1];

function wrapError(error: unknown, context: string, loggedIn = true): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|net::|aborted|timeout/i.test(message)) {
    throw new Error(encodeBridgeError('NETWORK', `Sin conexión con YouTube (${context}).`));
  }
  const status = statusOf(error);
  if (status === '400') {
    throw new Error(encodeBridgeError('UPSTREAM', `YouTube rechazó la petición (${context}). Prueba de nuevo en unos segundos.`));
  }
  // Sin sesión, un 403/429 es YouTube frenando peticiones automáticas, no una sesión vencida.
  if (status === '429' || (!loggedIn && status === '403')) {
    throw new Error(encodeBridgeError('UPSTREAM', `YouTube está frenando las búsquedas (${context}). Prueba de nuevo en un momento.`));
  }
  if (/\b(401|403)\b|login|sign in/i.test(message)) {
    throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Tu sesión de YouTube expiró. Vuelve a conectar la cuenta.'));
  }
  throw new Error(encodeBridgeError('UPSTREAM', `YouTube (${context}): ${message.slice(0, 200)}`));
}

/** Tarda como mucho `ms`; si no, falla (la creación local del cliente toma el relevo). */
function soon<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

export class YouTubeService {
  #client: Promise<Innertube> | null = null;
  /** Cliente sin tu sesión: si YouTube rechaza tus cookies, las lecturas siguen funcionando. */
  #anonymous: Promise<Innertube> | null = null;
  #invalidateTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ses: Session) {
    ses.cookies.on('changed', (_event, cookie) => {
      if (!cookie.domain?.includes('youtube.com') || !AUTH_COOKIES.includes(cookie.name)) return;
      if (this.#invalidateTimer) clearTimeout(this.#invalidateTimer);
      this.#invalidateTimer = setTimeout(() => this.invalidate(), 500);
    });
  }

  invalidate(): void {
    this.#client = null;
  }

  isLoggedIn(): Promise<boolean> {
    return hasCookie(this.ses, YT_URL, AUTH_COOKIES);
  }

  /** fetch de Chromium con las cookies vivas de la sesión (se renuevan solas). */
  #fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.delete('cookie');
    const timeout = AbortSignal.timeout(10_000);
    const signal = init?.signal ?? request?.signal;
    return this.ses.fetch(url, {
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      method: init?.method ?? request?.method ?? 'GET',
      headers,
      body: init?.body ?? undefined,
      redirect: init?.redirect ?? 'follow',
      credentials: 'include',
    });
  };

  async client(): Promise<Innertube> {
    if (!this.#client) {
      this.#client = (async () => {
        const loggedIn = await this.isLoggedIn();
        const cookie = loggedIn ? await cookieHeader(this.ses, YT_URL) : undefined;
        const base = {
          cookie,
          fetch: this.#fetch as typeof fetch,
          lang: 'es',
          location: 'CL',
          retrieve_player: false,
          user_agent: this.ses.getUserAgent(),
        };
        // La sesión remota es un poco mejor, pero no puede retrasar la primera búsqueda.
        try {
          return await soon(Innertube.create({ ...base, generate_session_locally: false }), 2500);
        } catch {
          return Innertube.create({ ...base, generate_session_locally: true });
        }
      })();
      this.#client.catch(() => {
        this.#client = null;
      });
    }
    return this.#client;
  }

  #anonymousClient(): Promise<Innertube> {
    this.#anonymous ??= Innertube.create({
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as typeof fetch,
      lang: 'es',
      location: 'CL',
      retrieve_player: false,
      generate_session_locally: true,
    }).catch((error: unknown) => {
      this.#anonymous = null;
      throw error;
    });
    return this.#anonymous;
  }

  /**
   * Lectura que no necesita tu cuenta: con tu sesión, y si YouTube la rechaza (401/403),
   * sin ella. Así una cookie vencida no deja la app sin búsquedas.
   */
  async #read<T>(context: string, run: (yt: Innertube) => Promise<T>): Promise<T> {
    const loggedIn = await this.isLoggedIn();
    try {
      return await run(await this.client());
    } catch (error) {
      const status = statusOf(error);
      if (loggedIn && (status === '401' || status === '403')) {
        try {
          return await run(await this.#anonymousClient());
        } catch (retry) {
          wrapError(retry, context, false);
        }
      }
      wrapError(error, context, loggedIn);
    }
  }

  async account(): Promise<AccountStatus> {
    if (!(await this.isLoggedIn())) return { connected: false };
    try {
      const yt = await this.client();
      const info = await yt.account.getInfo();
      const header = info.page.contents_memo?.getType(YTNodes.ActiveAccountHeader)?.[0];
      return {
        connected: true,
        name: header?.account_name?.toString() || 'Cuenta de Google',
        handle: header?.channel_handle?.toString() || undefined,
        avatar: bestThumbnail(header?.account_photo, 88),
      };
    } catch (error) {
      return { connected: true, name: 'Cuenta de Google', error: error instanceof Error ? error.message : String(error) };
    }
  }

  search(query: string, options: YtmSearchOptions = {}): Promise<Track[]> {
    return this.#read('búsqueda', (yt) => ytSearch(yt, query, options));
  }

  searchPlaylists(query: string, limit = 8): Promise<PlaylistSummary[]> {
    return this.#read('listas', (yt) => ytSearchPlaylists(yt, query, limit));
  }

  async playlistTracks(playlistId: string, limit = 100): Promise<Track[]> {
    // Tus «Me gusta» y listas privadas solo existen con tu sesión.
    if (playlistId === 'LM' || playlistId === 'VLLM') {
      try {
        return await ytPlaylistTracks(await this.client(), playlistId, limit);
      } catch (error) {
        wrapError(error, 'lista');
      }
    }
    return this.#read('lista', (yt) => ytPlaylistTracks(yt, playlistId, limit));
  }

  radio(videoId: string, limit = 25): Promise<Track[]> {
    return this.#read('radio', (yt) => ytRadio(yt, videoId, limit));
  }

  artistSongs(artistName: string, limit = 20, artistId?: string, years?: Years): Promise<Track[]> {
    return this.#read('canciones del artista', (yt) => ytArtistSongs(yt, artistName, { limit, artistId, years }));
  }

  artists(name: string): Promise<ArtistListing[]> {
    return name.trim() ? this.#read('buscar el artista', (yt) => ytArtists(yt, name)) : Promise.resolve([]);
  }

  artistPage(name: string, artistId?: string): Promise<ArtistPage | null> {
    return name.trim() || artistId ? this.#read('página del artista', (yt) => ytArtistPage(yt, name, artistId)) : Promise.resolve(null);
  }

  album(id: string): Promise<Track[]> {
    return this.#read('disco', (yt) => ytAlbum(yt, id));
  }

  async suggestions(input: string): Promise<string[]> {
    if (!input.trim()) return [];
    try {
      return await ytSuggestions(await this.client(), input);
    } catch {
      return [];
    }
  }

  async #requireLogin(): Promise<Innertube> {
    if (!(await this.isLoggedIn())) {
      throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Conecta tu cuenta de YouTube Music para usar tu biblioteca.'));
    }
    return this.client();
  }

  async myPlaylists(): Promise<PlaylistSummary[]> {
    const yt = await this.#requireLogin();
    try {
      const response = await yt.actions.execute('/browse', {
        client: 'YTMUSIC',
        browseId: 'FEmusic_liked_playlists',
        parse: true,
      });
      const items = response.contents_memo?.getType(YTNodes.MusicTwoRowItem) ?? [];
      return items
        .filter((it) => it.id && it.item_type === 'playlist')
        .map((it) => ({
          id: it.id!,
          title: it.title?.toString() ?? 'Lista',
          author: it.author?.name ?? it.subtitle?.toString(),
          thumbnail: bestThumbnail(it.thumbnail),
          count: it.item_count ?? undefined,
          url: `https://music.youtube.com/playlist?list=${it.id!.replace(/^VL/, '')}`,
          service: 'youtube' as const,
        }));
    } catch (error) {
      wrapError(error, 'tus listas');
    }
  }

  async likedSongs(limit = 200): Promise<Track[]> {
    await this.#requireLogin();
    return this.playlistTracks('LM', limit);
  }

  async createPlaylist(title: string, description: string, videoIds: string[]): Promise<CreatedPlaylist> {
    const yt = await this.#requireLogin();
    const ids = [...new Set(videoIds.filter(Boolean))];
    if (ids.length === 0) throw new Error(encodeBridgeError('NOT_FOUND', 'No hay canciones reproducibles para guardar.'));
    try {
      const created = await yt.playlist.create(title, ids.slice(0, 50), 'PRIVATE', description);
      const playlistId = created.playlist_id;
      if (!playlistId) throw new Error('YouTube no devolvió el id de la lista.');
      let added = Math.min(ids.length, 50);
      for (let i = 50; i < ids.length; i += 50) {
        await yt.playlist.addVideos(playlistId, ids.slice(i, i + 50));
        added += ids.slice(i, i + 50).length;
      }
      return { id: playlistId, url: `https://music.youtube.com/playlist?list=${playlistId}`, added, total: videoIds.length };
    } catch (error) {
      wrapError(error, 'crear lista');
    }
  }

  async rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void> {
    const yt = await this.#requireLogin();
    try {
      if (rating === 'like') await yt.interact.like(videoId);
      else if (rating === 'dislike') await yt.interact.dislike(videoId);
      else await yt.interact.removeRating(videoId);
    } catch (error) {
      wrapError(error, 'me gusta');
    }
  }
}
