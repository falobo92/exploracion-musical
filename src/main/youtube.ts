import type { Session } from 'electron';
import { Innertube, YTNodes } from 'youtubei.js';
import { encodeBridgeError, type YtmSearchOptions } from '@shared/bridge';
import type { AccountStatus, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { bestThumbnail, ytPlaylistTracks, ytRadio, ytSearch, ytSearchPlaylists, ytSuggestions } from '@shared/ytCore';
import { cookieHeader, hasCookie } from './session';

/**
 * YouTube Music / YouTube a través de la API interna de la web (InnerTube) usando
 * las cookies de TU sesión iniciada en la app. Sin claves, sin cuota de la Data API.
 */

const YT_URL = 'https://www.youtube.com';
const AUTH_COOKIES = ['SAPISID', '__Secure-3PAPISID'];

function wrapError(error: unknown, context: string): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|net::/i.test(message)) {
    throw new Error(encodeBridgeError('NETWORK', `Sin conexión con YouTube (${context}).`));
  }
  const status = /failed with status code (\d{3})/.exec(message)?.[1];
  if (status === '400') {
    throw new Error(encodeBridgeError('UPSTREAM', `YouTube rechazó la petición (${context}). Prueba de nuevo en unos segundos.`));
  }
  if (/401|403|login|sign in/i.test(message)) {
    throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Tu sesión de YouTube expiró. Vuelve a conectar la cuenta.'));
  }
  throw new Error(encodeBridgeError('UPSTREAM', `YouTube (${context}): ${message.slice(0, 200)}`));
}

export class YouTubeService {
  #client: Promise<Innertube> | null = null;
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
        try {
          return await Innertube.create({ ...base, generate_session_locally: false });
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

  async search(query: string, options: YtmSearchOptions = {}): Promise<Track[]> {
    try {
      return await ytSearch(await this.client(), query, options);
    } catch (error) {
      wrapError(error, 'búsqueda');
    }
  }

  async searchPlaylists(query: string, limit = 8): Promise<PlaylistSummary[]> {
    try {
      return await ytSearchPlaylists(await this.client(), query, limit);
    } catch (error) {
      wrapError(error, 'listas');
    }
  }

  async playlistTracks(playlistId: string, limit = 100): Promise<Track[]> {
    try {
      return await ytPlaylistTracks(await this.client(), playlistId, limit);
    } catch (error) {
      wrapError(error, 'lista');
    }
  }

  async radio(videoId: string, limit = 25): Promise<Track[]> {
    try {
      return await ytRadio(await this.client(), videoId, limit);
    } catch (error) {
      wrapError(error, 'radio');
    }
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
