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
  const people = peopleOf(item);
  const metadata = new Set([item.title, item.album?.name, ...people.map((p) => p.name)].filter(Boolean).map((s) => normalize(s!)));
  const direct = item.views && !metadata.has(normalize(item.views)) ? parseViewCount(item.views) : undefined;
  if (direct !== undefined) return direct;
  // La primera columna es el título. En la segunda, el primer campo (tras el tipo) es el artista.
  // Los nombres enlazados también pueden ser álbumes; ninguno aporta visitas.
  const flex = item.flex_columns?.slice(1) ?? [];
  const columns = [...flex, ...(item.fixed_columns ?? [])];
  for (const [index, col] of columns.entries()) {
    const runs = col?.title?.runs;
    for (const run of runs ?? []) {
      if ('endpoint' in run && run.endpoint) metadata.add(normalize(run.text));
    }
    const text = runs?.length ? runs.map((run) => run.text).join('') : col?.title?.toString?.() ?? '';
    const fields = text.split('•').map((field) => field.trim()).filter(Boolean);
    if (index === 0 && flex.length) {
      if (TYPE_WORD.test(fields[0] ?? '')) fields.shift();
      if (fields.length > 1 || !people.length) fields.shift();
    }
    for (const field of fields) {
      // Un año o un número sin unidad no identifican una columna de visitas.
      if (metadata.has(normalize(field)) || /^\d[\d.,\s]*$/.test(field)) continue;
      const n = parseViewCount(field);
      if (n !== undefined) return n;
    }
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

const YEAR_EXACT = /^[12]\d{3}$/;
const MAX_ALBUM_FETCHES = 3;

const stripTopic = (name: string): string => name.replace(/\s*-\s*topic$/i, '').trim();
const artistKey = (name: string): string => normalize(stripTopic(name));

function yearFromSubtitle(subtitle: { runs?: Array<{ text: string }>; toString?: () => string } | undefined): string | undefined {
  const fromRuns = subtitle?.runs?.map((r) => r.text.trim()).find((text) => YEAR_EXACT.test(text));
  if (fromRuns) return fromRuns;
  const parts = (subtitle?.toString?.() ?? '').split(/[•·]/).map((p) => p.trim());
  return parts.find((p) => YEAR_EXACT.test(p));
}

function yearOfRelease(item: YTNodes.MusicTwoRowItem): string | undefined {
  const direct = item.year?.trim();
  if (direct && YEAR_EXACT.test(direct)) return direct;
  return yearFromSubtitle(item.subtitle);
}

function yearOfAlbum(album: YTMusic.Album): string | undefined {
  const header = album.header;
  const direct = header && 'year' in header && typeof header.year === 'string' ? header.year.trim() : undefined;
  if (direct && YEAR_EXACT.test(direct)) return direct;
  return yearFromSubtitle(header?.subtitle);
}

function thumbnailsOfAlbum(album: YTMusic.Album): Array<{ url: string; width?: number }> | undefined {
  const header = album.header;
  if (!header) return undefined;
  if ('thumbnails' in header && Array.isArray(header.thumbnails)) return header.thumbnails;
  if ('thumbnail' in header && header.thumbnail && 'contents' in header.thumbnail) {
    return (header.thumbnail as { contents?: Array<{ url: string; width?: number }> }).contents;
  }
  return undefined;
}

function rememberEarliestYear(map: Map<string, string>, key: string, year: string | undefined): void {
  if (!key || !year || !YEAR_EXACT.test(year)) return;
  const prev = map.get(key);
  if (!prev || Number(year) < Number(prev)) map.set(key, year);
}

interface ArtistRelease {
  id?: string;
  title: string;
  year?: string;
  thumbnail?: string;
}

interface TopTrackEntry {
  track: Track;
  albumId?: string;
}

/** «533K monthly audience», «8.32K subscribers», «1,2 M de oyentes» → número aproximado. */
function audienceOf(item: ListItem): number {
  const m = (item.subtitle?.toString?.() ?? '').match(/(\d+(?:[.,]\d+)?)\s*([KMB])?/i);
  return m ? Number(m[1].replace(',', '.')) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] ?? '').toUpperCase()] ?? 1) : 0;
}

/**
 * ¿El nombre lo comparten varios artistas de verdad? Tres o más iguales, o un segundo con público
 * propio. Un canal vacío o repetido del mismo artista no cuenta.
 */
const isSharedName = (same: ListItem[]): boolean => same.length >= 3 || (same.length === 2 && Math.min(...same.map(audienceOf)) >= 1000);

/**
 * Canciones principales (y lanzamientos recientes) de un artista concreto en YouTube Music.
 * Solo acepta coincidencia exacta tras normalizar el nombre; ante cualquier error devuelve [].
 */
export async function ytArtistSongs(yt: Innertube, artistName: string, options: { limit?: number; artistId?: string } = {}): Promise<Track[]> {
  const limit = options.limit ?? 20;
  const target = artistKey(artistName);
  if (!target || limit <= 0) return [];

  const linkedId = /^UC[\w-]{22}$/.test(options.artistId ?? '') ? options.artistId : undefined;
  let matchedId = linkedId;
  let matchedName = artistName.trim();
  let nameShared = false;
  if (!matchedId) {
    let search: YTMusic.Search;
    try {
      search = await yt.music.search(matchedName, { type: 'artist' });
    } catch {
      return [];
    }
    const same = listItems(search).filter((item) => item.item_type === 'artist' && item.id && artistKey(item.name ?? item.title ?? '') === target);
    const matchedItem = same[0];
    if (!matchedItem?.id) return [];
    nameShared = isSharedName(same);
    matchedId = matchedItem.id;
    matchedName = stripTopic(matchedItem.name ?? matchedItem.title ?? '') || matchedName;
  }

  let artist: YTMusic.Artist;
  try {
    artist = await yt.music.getArtist(matchedId);
  } catch {
    return [];
  }

  const topEntries: TopTrackEntry[] = [];
  const releases: ArtistRelease[] = [];
  const seenRelease = new Set<string>();

  for (const section of artist.sections ?? []) {
    if (section?.is?.(YTNodes.MusicShelf)) {
      for (const node of section.contents ?? []) {
        const item = node as ListItem;
        if (!item?.is?.(YTNodes.MusicResponsiveListItem)) continue;
        const track = fromListItem(item, matchedName);
        if (track) topEntries.push({ track, albumId: item.album?.id });
      }
      continue;
    }
    if (!section?.is?.(YTNodes.MusicCarouselShelf)) continue;
    for (const node of section.contents ?? []) {
      const twoRow = node as YTNodes.MusicTwoRowItem;
      if (twoRow?.is?.(YTNodes.MusicTwoRowItem)) {
        if (twoRow.item_type !== 'album') continue;
        const title = twoRow.title?.toString?.()?.trim() ?? '';
        const key = twoRow.id ?? normalize(title);
        if (!key || seenRelease.has(key)) continue;
        seenRelease.add(key);
        releases.push({
          id: twoRow.id,
          title,
          year: yearOfRelease(twoRow),
          thumbnail: bestThumbnail(twoRow.thumbnail),
        });
        continue;
      }
      const item = node as ListItem;
      if (item?.is?.(YTNodes.MusicResponsiveListItem) && item.item_type === 'song') {
        const track = fromListItem(item, matchedName);
        if (track) topEntries.push({ track, albumId: item.album?.id });
      }
    }
  }

  // Cruza las canciones destacadas con álbumes y sencillos del propio artista para completar años.
  const yearByReleaseId = new Map<string, string>();
  const yearByTitle = new Map<string, string>();
  const yearByTrackId = new Map<string, string>();
  for (const rel of releases) {
    if (rel.id && rel.year) yearByReleaseId.set(rel.id, rel.year);
    rememberEarliestYear(yearByTitle, normalize(rel.title), rel.year);
  }

  const fillYears = () => {
    for (const entry of topEntries) {
      if (entry.track.year) continue;
      const byTrack = yearByTrackId.get(entry.track.id);
      const byId = entry.albumId ? yearByReleaseId.get(entry.albumId) : undefined;
      const byAlbum = entry.track.album ? yearByTitle.get(normalize(entry.track.album)) : undefined;
      const byTitle = yearByTitle.get(normalize(entry.track.title));
      const found = byTrack ?? byId ?? byAlbum ?? byTitle;
      if (found) entry.track.year = found;
    }
  };
  fillYears();

  // Si aún faltan años o canciones para llegar al límite, consulta como mucho unos pocos lanzamientos.
  const uniqueTopCount = dedupe(topEntries.map((e) => e.track)).length;
  const missingYear = topEntries.some((e) => !e.track.year);
  const albumTracks: Track[] = [];

  if (missingYear || uniqueTopCount < limit) {
    const wantedIds = new Set<string>();
    const wantedAlbumNames = new Set<string>();
    for (const entry of topEntries) {
      if (entry.track.year) continue;
      if (entry.albumId) wantedIds.add(entry.albumId);
      if (entry.track.album) wantedAlbumNames.add(normalize(entry.track.album));
    }

    const withId = releases.filter((r): r is ArtistRelease & { id: string } => Boolean(r.id));
    const prioritized = [
      ...withId.filter((r) => wantedIds.has(r.id) || wantedAlbumNames.has(normalize(r.title))),
      ...withId.filter((r) => !wantedIds.has(r.id) && !wantedAlbumNames.has(normalize(r.title))),
    ].slice(0, MAX_ALBUM_FETCHES);

    if (prioritized.length > 0) {
      const settled = await Promise.allSettled(prioritized.map((rel) => yt.music.getAlbum(rel.id)));
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i];
        if (res.status !== 'fulfilled') continue;
        const rel = prioritized[i];
        const album = res.value;
        const albumTitle = album.header?.title?.toString?.()?.trim() || rel.title || undefined;
        const albumYear = yearOfAlbum(album) ?? rel.year;
        const albumThumb = rel.thumbnail ?? bestThumbnail(thumbnailsOfAlbum(album));

        if (albumYear) {
          yearByReleaseId.set(rel.id, albumYear);
          if (albumTitle) rememberEarliestYear(yearByTitle, normalize(albumTitle), albumYear);
        }

        for (const node of album.contents ?? []) {
          const item = node as ListItem;
          if (!item?.is?.(YTNodes.MusicResponsiveListItem)) continue;
          const track = fromListItem(item, matchedName);
          if (!track) continue;
          if (!track.album && albumTitle) track.album = albumTitle;
          if (!track.year && albumYear) track.year = albumYear;
          if (!track.thumbnail && albumThumb) track.thumbnail = albumThumb;
          if (track.year) {
            yearByTrackId.set(track.id, track.year);
            rememberEarliestYear(yearByTitle, normalize(track.title), track.year);
          }
          albumTracks.push(track);
        }
      }
      fillYears();
    }
  }

  const tracks = [...topEntries.map((e) => e.track), ...albumTracks];
  const matched = linkedId ? tracks.filter((t) => t.artistId ? t.artistId === linkedId : artistKey(t.artist) === target) : tracks;
  return dedupe(matched.map((t) => ({ ...t, ...(linkedId && !t.artistId ? { artistId: linkedId } : {}), ...(nameShared ? { nameShared } : {}) }))).slice(0, limit);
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
