import type { Session } from 'electron';
import { Innertube, YTMusic, YTNodes } from 'youtubei.js';
import { encodeBridgeError, type YtmSearchOptions } from '@shared/bridge';
import type { AccountStatus, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { cleanTitle, normalize, parseViewCount, splitArtistTitle } from '@shared/text';
import { cookieHeader, hasCookie } from './session';

/**
 * YouTube Music / YouTube a través de la API interna de la web (InnerTube) usando
 * las cookies de TU sesión iniciada en la app. Sin claves, sin cuota de la Data API.
 */

const YT_URL = 'https://www.youtube.com';
const AUTH_COOKIES = ['SAPISID', '__Secure-3PAPISID'];
/** Parámetro de búsqueda de YouTube Music para "Listas de la comunidad". */
const COMMUNITY_PLAYLISTS_PARAMS = 'EgeKAQQoAEABagwQBRAEEBUQEBAKEBE%3D';

type ListItem = YTNodes.MusicResponsiveListItem;
type Person = { name: string; channel_id?: string };

function bestThumbnail(thumbs: Array<{ url: string; width?: number }> | undefined, target = 226): string | undefined {
  if (!thumbs || thumbs.length === 0) return undefined;
  const sorted = [...thumbs].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  const pick = sorted.find((t) => (t.width ?? 0) >= target) ?? sorted[sorted.length - 1];
  return pick.url.startsWith('//') ? `https:${pick.url}` : pick.url;
}

function peopleOf(item: { artists?: Person[]; authors?: Person[]; author?: Person }): Person[] {
  if (item.artists?.length) return item.artists;
  if (item.authors?.length) return item.authors;
  if (item.author?.name) return [item.author];
  return [];
}

const VIEWS_HINT = /view|vista|visualiz|reproduc|play|просмотр|wiedergab|aufruf|lectures|vues|riproduz|visualiza/i;

/** Busca el texto de visitas en las columnas de un MusicResponsiveListItem ("Artista • 1,2 M de vistas"). */
function viewsOfListItem(item: ListItem): number | undefined {
  const direct = parseViewCount(item.views);
  if (direct !== undefined) return direct;
  const candidates: string[] = [];
  for (const col of item.flex_columns ?? []) {
    const runs = col?.title?.runs;
    if (runs?.length) for (const run of runs) candidates.push(run.text);
    else candidates.push(col?.title?.toString?.() ?? '');
  }
  for (const col of item.fixed_columns ?? []) candidates.push(col?.title?.toString?.() ?? '');
  for (const text of candidates) {
    if (text && VIEWS_HINT.test(text)) {
      const n = parseViewCount(text);
      if (n !== undefined) return n;
    }
  }
  // Canciones: "1,2 M de reproducciones" a veces va sin palabra, solo "1,2 M".
  for (const text of candidates) {
    if (/^\s*\d[\d.,\s]*\s*(?:k|m|b|mil|mill\.?|mil\s*m)\s*$/i.test(text ?? '')) return parseViewCount(text);
  }
  return undefined;
}

function fromListItem(item: ListItem): Track | null {
  const videoId = item.id;
  if (!videoId || !item.title) return null;
  if (item.item_type !== 'song' && item.item_type !== 'video' && item.item_type !== 'unknown' && item.item_type !== undefined) {
    return null;
  }

  let people = peopleOf(item).filter((p) => p.name);
  let title = item.title;
  if (people.length === 0) {
    // En listas, la segunda columna trae el artista ("Artista • 1,2 M de vistas").
    const second = item.flex_columns?.[1]?.title?.toString?.() ?? '';
    const name = second.split(' • ')[0]?.trim();
    if (name) people = [{ name }];
  }
  if (item.item_type !== 'song') {
    // En vídeos, "Artista - Título" en el título es más fiable que el nombre del canal que lo subió.
    const split = splitArtistTitle(title);
    if (split.artist) {
      const sameChannel = people[0] && normalize(people[0].name) === normalize(split.artist);
      people = [{ name: split.artist, channel_id: sameChannel ? people[0].channel_id : undefined }];
      title = split.title;
    }
  }

  const artist = people.map((p) => p.name).join(', ') || 'Desconocido';
  return {
    id: `yt:${videoId}`,
    videoId,
    title: cleanTitle(title) || title,
    artist,
    artistId: people[0]?.channel_id,
    album: item.album?.name,
    year: item.year,
    durationSec: item.duration?.seconds || undefined,
    thumbnail: bestThumbnail(item.thumbnails),
    kind: item.item_type === 'song' ? 'song' : 'video',
    views: viewsOfListItem(item),
  };
}

function fromPanelVideo(item: YTNodes.PlaylistPanelVideo): Track | null {
  if (!item.video_id) return null;
  const people = item.artists?.length ? item.artists : item.author ? [{ name: item.author }] : [];
  return {
    id: `yt:${item.video_id}`,
    videoId: item.video_id,
    title: cleanTitle(item.title?.toString() ?? ''),
    artist: people.map((p) => p.name).join(', ') || 'Desconocido',
    artistId: people[0] && 'channel_id' in people[0] ? (people[0] as Person).channel_id : undefined,
    album: item.album?.name,
    year: item.album?.year,
    durationSec: item.duration?.seconds || undefined,
    thumbnail: bestThumbnail(item.thumbnail),
    kind: item.album ? 'song' : 'video',
    // PlaylistPanelVideo no expone visitas en youtubei.js 18.3; por si una versión futura las añade.
    views: parseViewCount(
      (item as unknown as { views?: unknown; short_view_count?: unknown }).views?.toString?.() ??
        (item as unknown as { short_view_count?: unknown }).short_view_count?.toString?.(),
    ),
  };
}

function dedupe(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

function wrapError(error: unknown, context: string): never {
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|net::/i.test(message)) {
    throw new Error(encodeBridgeError('NETWORK', `Sin conexión con YouTube (${context}).`));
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
    return this.ses.fetch(url, {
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
    const limit = options.limit ?? 20;
    const kinds = options.kinds ?? ['song', 'video'];
    try {
      const yt = await this.client();
      const [songs, videos] = await Promise.all([
        kinds.includes('song') ? yt.music.search(query, { type: 'song' }).catch(() => null) : null,
        kinds.includes('video') ? yt.music.search(query, { type: 'video' }).catch(() => null) : null,
      ]);
      const collect = (result: YTMusic.Search | null) =>
        (result?.contents ?? [])
          .flatMap((section) => ('contents' in section && Array.isArray(section.contents) ? section.contents : []))
          .filter((n): n is ListItem => n?.is?.(YTNodes.MusicResponsiveListItem) ?? false)
          .map(fromListItem)
          .filter((t): t is Track => t !== null);
      // Canciones del catálogo primero; los vídeos completan (o sustituyen si tu región no tiene catálogo).
      return dedupe([...collect(songs), ...collect(videos)]).slice(0, limit);
    } catch (error) {
      wrapError(error, 'búsqueda');
    }
  }

  async searchPlaylists(query: string, limit = 8): Promise<PlaylistSummary[]> {
    try {
      const yt = await this.client();
      const response = await yt.actions.execute('/search', {
        client: 'YTMUSIC',
        query,
        params: decodeURIComponent(COMMUNITY_PLAYLISTS_PARAMS),
      });
      const search = new YTMusic.Search(response, yt.actions, true);
      const items = (search.contents ?? [])
        .flatMap((section) => ('contents' in section && Array.isArray(section.contents) ? section.contents : []))
        .filter((n): n is ListItem => n?.is?.(YTNodes.MusicResponsiveListItem) ?? false);
      return items
        .filter((it) => it.id && (it.item_type === 'playlist' || it.id.startsWith('VL')))
        .slice(0, limit)
        .map((it) => ({
          id: it.id!,
          title: it.title ?? 'Lista',
          author: it.author?.name ?? it.flex_columns?.[1]?.title?.toString?.().split(' • ')[0],
          thumbnail: bestThumbnail(it.thumbnails),
          count: it.item_count,
          url: `https://music.youtube.com/playlist?list=${it.id!.replace(/^VL/, '')}`,
          service: 'youtube' as const,
        }));
    } catch (error) {
      wrapError(error, 'listas');
    }
  }

  async playlistTracks(playlistId: string, limit = 100): Promise<Track[]> {
    try {
      const yt = await this.client();
      let playlist = await yt.music.getPlaylist(playlistId);
      const tracks: Track[] = [];
      const push = (items: unknown[] | undefined) => {
        for (const node of items ?? []) {
          const item = node as ListItem;
          if (!item?.is?.(YTNodes.MusicResponsiveListItem)) continue;
          const track = fromListItem(item);
          if (track) tracks.push(track);
        }
      };
      push(playlist.items as unknown[]);
      let guard = 0;
      while (tracks.length < limit && playlist.has_continuation && guard++ < 5) {
        playlist = await playlist.getContinuation();
        push(playlist.items as unknown[]);
      }
      return dedupe(tracks).slice(0, limit);
    } catch (error) {
      wrapError(error, 'lista');
    }
  }

  async radio(videoId: string, limit = 25): Promise<Track[]> {
    try {
      const yt = await this.client();
      const panel = await yt.music.getUpNext(videoId, true);
      const tracks = (panel.contents ?? [])
        .filter((n): n is YTNodes.PlaylistPanelVideo => n?.is?.(YTNodes.PlaylistPanelVideo) ?? false)
        .map(fromPanelVideo)
        .filter((t): t is Track => t !== null && t.videoId !== videoId);
      return dedupe(tracks).slice(0, limit);
    } catch (error) {
      wrapError(error, 'radio');
    }
  }

  async suggestions(input: string): Promise<string[]> {
    if (!input.trim()) return [];
    try {
      const yt = await this.client();
      const sections = await yt.music.getSearchSuggestions(input);
      return sections
        .flatMap((s) => s.contents ?? [])
        .map((c) => (c as { suggestion?: { toString(): string } }).suggestion?.toString() ?? '')
        .filter(Boolean)
        .slice(0, 8);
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
