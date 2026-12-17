import { Log, YTMusic, YTNodes, type Innertube } from 'youtubei.js';
import type { PlaylistSummary, Track } from './types';
import { cleanTitle, normalize, parseViewCount, splitArtistTitle } from './text';

/**
 * Lectura de YouTube Music (InnerTube) común a la app de escritorio (con tu sesión) y al
 * servidor web (anónimo). Solo transforma lo que devuelve youtubei.js en `Track`.
 */

// El analizador avisa (con la clase entera) cada vez que YouTube estrena un nodo que aún no conoce,
// como «LiveBadge». No afecta a la búsqueda: solo los errores llegan a la consola.
Log.setLevel(Log.Level.ERROR);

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

/** Palabras de tipo que YouTube Music pone delante en la segunda columna («Canción • 3:15»). */
const TYPE_WORD = /^(canci[oó]n|song|v[ií]deo|video|episodio|episode|single|sencillo|ep|[aá]lbum|album)$/i;

/** El artista de la segunda columna: ni la palabra de tipo, ni la duración, ni las visitas. */
function artistFromColumn(text: string): string | undefined {
  const parts = text.split(' • ').map((p) => p.trim());
  return parts.find((p, i) => p && !(i === 0 && TYPE_WORD.test(p)) && !/^\d{1,2}(:\d{2}){1,2}$/.test(p) && !VIEWS_HINT.test(p));
}

export function fromListItem(item: ListItem, fallbackArtist?: string): Track | null {
  const videoId = item.id;
  if (!videoId || !item.title) return null;
  if (item.item_type !== 'song' && item.item_type !== 'video' && item.item_type !== 'unknown' && item.item_type !== undefined) {
    return null;
  }

  let people = peopleOf(item).filter((p) => p.name);
  let title = item.title;
  if (people.length === 0) {
    // En listas, la segunda columna trae el artista ("Artista • 1,2 M de vistas"). En la tarjeta de
    // un artista dice solo "Canción • 3:15": entonces el artista es el de la tarjeta.
    const second = item.flex_columns?.[1]?.title?.toString?.() ?? '';
    const name = artistFromColumn(second) ?? fallbackArtist;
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

/** Tarjeta destacada de la búsqueda general («Mejor resultado»): suele ser la versión oficial. */
function fromCardShelf(card: YTNodes.MusicCardShelf): Track | null {
  const payload = (card.on_tap as { payload?: { videoId?: string; watchEndpointMusicSupportedConfigs?: unknown } } | undefined)
    ?.payload;
  const videoId = payload?.videoId;
  const title = card.title?.toString?.() ?? '';
  if (!videoId || !title) return null;
  // «Canción • Artista • Álbum • 3:12» o «Vídeo • Artista • 1,2 M visualizaciones • 10:24».
  const parts = (card.subtitle?.toString?.() ?? '').split(' • ').map((x) => x.trim());
  const kindWord = parts[0] ?? '';
  if (!/canci|song|v[ií]deo|video/i.test(kindWord)) return null;
  let artist = (parts[1] || '').replace(/\s*(?:-\s*topic|vevo|official|oficial)$/i, '').trim() || 'Desconocido';
  let name = title;
  if (!/canci|song/i.test(kindWord)) {
    // «Los Prisioneros - El baile de los que sobran» subido por «EmiMusicChile».
    const split = splitArtistTitle(title);
    if (split.artist) {
      artist = split.artist;
      name = split.title;
    }
  }
  const duration = parts.find((x) => /^\d{1,2}(:\d{2}){1,2}$/.test(x));
  const durationSec = duration
    ? duration.split(':').reduce((acc, n) => acc * 60 + Number(n), 0)
    : undefined;
  const views = parts.find((x) => VIEWS_HINT.test(x));
  const config = JSON.stringify(payload?.watchEndpointMusicSupportedConfigs ?? '');
  const song = /canci|song/i.test(kindWord) || config.includes('ATV') || config.includes('OFFICIAL_SOURCE_MUSIC');
  const thumbs = (card.thumbnail as { contents?: Array<{ url: string; width?: number }> } | undefined)?.contents;
  const album = /canci|song/i.test(kindWord) && parts[2] && parts[2] !== duration ? parts[2] : undefined;
  return {
    id: `yt:${videoId}`,
    videoId,
    title: cleanTitle(name) || name,
    artist,
    album,
    durationSec,
    thumbnail: bestThumbnail(thumbs),
    kind: song ? 'song' : 'video',
    views: views ? parseViewCount(views) : undefined,
  };
}

/**
 * Desde algunas redes YouTube Music responde «No hay resultados» a TODO lo filtrado como
 * canción (el catálogo está, pero el filtro no). Si se detecta, se pasa a la búsqueda general
 * (tarjeta destacada + resultados) en vez de gastar una petición inútil en cada búsqueda.
 */
let songFilterMisses = 0;
/** Mientras tanto, solo búsqueda general; después se vuelve a probar el filtro (nunca para siempre). */
let songFilterRetryAt = 0;
const SONG_FILTER_BROKEN = 3;
const SONG_FILTER_PAUSE_MS = 10 * 60_000;

function collect(result: { contents?: unknown } | null): Track[] {
  return listItems(result)
    .map((item) => fromListItem(item))
    .filter((t): t is Track => t !== null);
}

function collectGeneral(result: YTMusic.Search | null): Track[] {
  if (!result) return [];
  const tracks: Track[] = [];
  for (const section of result.contents ?? []) {
    if (section.is(YTNodes.MusicCardShelf)) {
      const top = fromCardShelf(section);
      if (top) tracks.push(top);
      // Tarjeta de un artista («Artista • 2,3 M de suscriptores»): sus canciones son suyas.
      const subtitle = section.subtitle?.toString?.() ?? '';
      const owner = /^(artista|artist)\b/i.test(subtitle) ? section.title?.toString?.() : undefined;
      for (const node of (section.contents ?? []) as unknown[]) {
        const item = node as ListItem;
        if (item?.is?.(YTNodes.MusicResponsiveListItem)) {
          const track = fromListItem(item, owner);
          if (track) tracks.push(track);
        }
      }
    }
  }
  return [...tracks, ...collect(result)];
}

export async function ytSearch(yt: Innertube, query: string, options: SearchOptions = {}): Promise<Track[]> {
  const limit = options.limit ?? 20;
  const kinds = options.kinds ?? ['song', 'video'];
  const wantSongs = kinds.includes('song');
  const errors: unknown[] = [];
  // Un tropiezo puntual (429, red) se reintenta una vez antes de darlo por perdido.
  const attempt = <T>(run: () => Promise<T>) =>
    run()
      .catch(async () => {
        await new Promise((r) => setTimeout(r, 400));
        return run();
      })
      .catch((error: unknown) => {
        errors.push(error);
        return null;
      });
  const general = () => attempt(() => yt.music.search(query));
  const filterBroken = Date.now() < songFilterRetryAt;

  const [songs, videos, all] = await Promise.all([
    wantSongs && !filterBroken ? attempt(() => yt.music.search(query, { type: 'song' })) : null,
    kinds.includes('video') ? attempt(() => yt.music.search(query, { type: 'video' })) : null,
    wantSongs && filterBroken ? general() : null,
  ]);
  const requested = (wantSongs ? 1 : 0) + (kinds.includes('video') ? 1 : 0);
  if (errors.length && errors.length >= requested) throw errors[0];

  let songTracks = collect(songs);
  let generalTracks = collectGeneral(all);
  if (wantSongs && !filterBroken && songs && songTracks.length === 0) {
    // ¿Sin canciones o filtro roto? La búsqueda general lo aclara (y rescata la versión oficial).
    generalTracks = collectGeneral(await general());
    if (generalTracks.some((t) => t.kind === 'song') && ++songFilterMisses >= SONG_FILTER_BROKEN) {
      songFilterRetryAt = Date.now() + SONG_FILTER_PAUSE_MS;
      songFilterMisses = 0;
    }
  } else if (songTracks.length) {
    songFilterMisses = 0;
  }
  if (!wantSongs) generalTracks = [];
  if (!kinds.includes('video')) {
    songTracks = songTracks.filter((t) => t.kind === 'song');
    generalTracks = generalTracks.filter((t) => t.kind === 'song');
  }
  // Canciones del catálogo primero; la tarjeta destacada después; los vídeos completan.
  return dedupe([...songTracks, ...generalTracks.slice(0, 1), ...collect(videos), ...generalTracks.slice(1)]).slice(0, limit);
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
