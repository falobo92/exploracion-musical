import { YTMusic, YTNodes, type Innertube } from 'youtubei.js';
import type { PlaylistSummary, Track } from './types';
import { cleanTitle, normalize, parseViewCount, splitArtistTitle } from './text';

/**
 * Lectura de YouTube Music (InnerTube) común a la app de escritorio (con tu sesión) y al
 * servidor web (anónimo). Solo transforma lo que devuelve youtubei.js en `Track`.
 */

/** Parámetro de búsqueda de YouTube Music para "Listas de la comunidad". */
const COMMUNITY_PLAYLISTS_PARAMS = 'EgeKAQQoAEABagwQBRAEEBUQEBAKEBE%3D';

type ListItem = YTNodes.MusicResponsiveListItem;
type Person = { name: string; channel_id?: string };

export function bestThumbnail(thumbs: Array<{ url: string; width?: number }> | undefined, target = 226): string | undefined {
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

export function fromListItem(item: ListItem): Track | null {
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

export function dedupe(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

export interface SearchOptions {
  limit?: number;
  kinds?: Array<'song' | 'video'>;
}

const listItems = (result: { contents?: unknown } | null | undefined): ListItem[] =>
  ((result?.contents as unknown[] | undefined) ?? [])
    .flatMap((section) => {
      const s = section as { contents?: unknown };
      return Array.isArray(s?.contents) ? (s.contents as unknown[]) : [];
    })
    .filter((n): n is ListItem => (n as ListItem)?.is?.(YTNodes.MusicResponsiveListItem) ?? false);

export async function ytSearch(yt: Innertube, query: string, options: SearchOptions = {}): Promise<Track[]> {
  const limit = options.limit ?? 20;
  const kinds = options.kinds ?? ['song', 'video'];
  const errors: unknown[] = [];
  const attempt = (type: 'song' | 'video') =>
    kinds.includes(type)
      ? yt.music.search(query, { type }).catch((error: unknown) => {
          errors.push(error);
          return null;
        })
      : null;
  const [songs, videos] = await Promise.all([attempt('song'), attempt('video')]);
  // Si fallaron todas las búsquedas pedidas, es un error (no «sin resultados»).
  if (errors.length && errors.length === kinds.length) throw errors[0];
  const collect = (result: YTMusic.Search | null) =>
    listItems(result)
      .map(fromListItem)
      .filter((t): t is Track => t !== null);
  // Canciones del catálogo primero; los vídeos completan (o sustituyen si la región no tiene catálogo).
  return dedupe([...collect(songs), ...collect(videos)]).slice(0, limit);
}

export async function ytSearchPlaylists(yt: Innertube, query: string, limit = 8): Promise<PlaylistSummary[]> {
  const response = await yt.actions.execute('/search', {
    client: 'YTMUSIC',
    query,
    params: decodeURIComponent(COMMUNITY_PLAYLISTS_PARAMS),
  });
  const search = new YTMusic.Search(response, yt.actions, true);
  return listItems(search)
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
}

export async function ytPlaylistTracks(yt: Innertube, playlistId: string, limit = 100): Promise<Track[]> {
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
}

export async function ytRadio(yt: Innertube, videoId: string, limit = 25): Promise<Track[]> {
  const panel = await yt.music.getUpNext(videoId, true);
  const tracks = (panel.contents ?? [])
    .filter((n): n is YTNodes.PlaylistPanelVideo => n?.is?.(YTNodes.PlaylistPanelVideo) ?? false)
    .map(fromPanelVideo)
    .filter((t): t is Track => t !== null && t.videoId !== videoId);
  return dedupe(tracks).slice(0, limit);
}

export async function ytSuggestions(yt: Innertube, input: string): Promise<string[]> {
  if (!input.trim()) return [];
  const sections = await yt.music.getSearchSuggestions(input);
  return sections
    .flatMap((s) => s.contents ?? [])
    .map((c) => (c as { suggestion?: { toString(): string } }).suggestion?.toString() ?? '')
    .filter(Boolean)
    .slice(0, 8);
}
