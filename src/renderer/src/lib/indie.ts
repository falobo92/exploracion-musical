import type { AtlasBridge } from '@shared/bridge';
import type { IndieOrder, IndieRelease } from '@shared/bandcamp';
import type { Years } from '@shared/searchIntent';
import { inYears } from '@shared/searchIntent';
import { artistLookupKey } from '@shared/musicbrainz';
import { normalize } from '@shared/text';
import { bestRecording } from '@shared/trackMatch';
import type { ArtistIdentity, OwnRelease, Popularity, Track } from '@shared/types';
import { countryByName } from '@/data/countries';

/**
 * Artistas que publican por su cuenta en Bandcamp, convertidos en fichas como las de los catálogos.
 * Dicen ellos mismos de dónde son y qué hacen. La canción se busca después en YouTube Music por
 * artista y título a la vez: así un tocayo no se cuela.
 */

/** Bandcamp nació en 2008; antes de esa fecha solo hay reediciones, con el año de la reedición. */
const FIRST_YEAR = 2009;
const HOMES: Record<string, string> = { uk: 'GB', usa: 'US', 'u s a': 'US', scotland: 'GB', england: 'GB', wales: 'GB', 'northern ireland': 'GB' };
/** En Estados Unidos y Canadá el lugar termina en el estado o la provincia. */
const STATES = new Set(('alabama alaska arizona arkansas california colorado connecticut delaware florida hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia washington wisconsin wyoming|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|rhode island|south carolina|south dakota|west virginia|washington d c')
  .split('|').flatMap((part, i) => (i ? [part] : part.split(' '))));
const PROVINCES = new Set(['ontario', 'quebec', 'british columbia', 'alberta', 'manitoba', 'saskatchewan', 'nova scotia', 'new brunswick', 'newfoundland and labrador', 'prince edward island']);

/** «Valdivia, Chile» → CL. Georgia (el estado o el país) no se adivina. */
export function placeCountry(place?: string): string | undefined {
  const last = normalize(place?.split(',').at(-1) ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!last || last === 'georgia') return undefined;
  return HOMES[last] ?? (STATES.has(last) ? 'US' : PROVINCES.has(last) ? 'CA' : countryByName(last)?.code);
}

/** Fuentes que traen, con el artista, la canción concreta que hay que buscar. */
export const bringsSong = (source?: string): source is 'bandcamp' | 'discogs' => source === 'bandcamp' || source === 'discogs';

export interface IndieRequest {
  countryCode?: string;
  /** Con varios países permitidos (o «todos menos…»), solo quien declara uno de ellos. */
  countries?: string[];
  tags: string[];
  popularity: Popularity;
  released?: Years;
  /** Bandas nuevas: lo recién publicado va antes que lo más vendido. */
  fresh?: boolean;
}

export const indieCovers = (released?: Years): boolean => !released || released.from >= FIRST_YEAR;

function ordersFor({ popularity, fresh }: IndieRequest): IndieOrder[] {
  if (fresh) return ['top', 'new', 'rand'];
  return popularity === 'hidden' ? ['rand', 'new'] : ['top', 'rand'];
}

/** Junta los discos de cada artista en una sola ficha. */
export function indieIdentities(lists: Array<{ tag?: string; list: IndieRelease[] }>, request: IndieRequest): ArtistIdentity[] {
  const found = new Map<string, ArtistIdentity>();
  const longest = Math.max(0, ...lists.map(({ list }) => list.length));
  // Por turnos: el primero de cada lista, luego el segundo…
  for (let i = 0; i < longest; i++) {
    for (const { tag, list } of lists) {
      const release = list[i];
      if (!release) continue;
      const year = release.date?.slice(0, 4);
      if (request.released && (!year || !inYears(year, request.released))) continue;
      const own = !release.label;
      const country = request.countryCode ?? placeCountry(release.place);
      if (request.countries && !(country && request.countries.includes(country))) continue;
      const key = artistLookupKey(release.artist);
      if (!key) continue;
      const item = { title: release.title, track: release.track, year, url: release.url };
      const previous = found.get(key);
      if (previous) {
        if (!previous.releases!.some((r) => r.url === item.url)) previous.releases!.push(item);
        if (tag && !previous.tags.includes(tag)) previous.tags.push(tag);
        if (own && !previous.countryCode) previous.countryCode = country;
        continue;
      }
      const parts = release.place?.split(',').map((part) => part.trim()) ?? [];
      found.set(key, {
        name: release.artist,
        source: 'bandcamp',
        // Si publica un sello, el lugar es el del sello: solo orienta.
        countryCode: own ? country : undefined,
        countryHint: country,
        area: own && parts.length > 1 ? parts[0] : undefined,
        tags: tag ? [tag] : [],
        score: 100,
        url: release.url,
        releases: [item],
      });
    }
  }
  return [...found.values()];
}

export async function indieArtists(bridge: AtlasBridge, request: IndieRequest): Promise<ArtistIdentity[]> {
  if (!bridge.indie || !indieCovers(request.released) || request.popularity === 'known') return [];
  const tags: Array<string | undefined> = request.tags.length ? request.tags.slice(0, 2) : [undefined];
  if (!request.countryCode && !tags[0]) return [];
  const orders = ordersFor(request);
  const queries = tags.flatMap((tag, i) => orders.slice(0, i ? 1 : undefined).map((order) => ({ tag, order })));
  const lists = await Promise.all(queries.map(async ({ tag, order }) => ({
    tag,
    list: await bridge.indie!.releases({ countryCode: request.countryCode, tag, order }).catch(() => []),
  })));
  return indieIdentities(lists, request);
}

/** El vídeo que alguien enlazó en la ficha del disco. De muchos discos viejos es lo único que hay. */
async function ownVideo(bridge: AtlasBridge, artist: ArtistIdentity, release: OwnRelease, accept: (track: Track) => boolean): Promise<Track | null> {
  const { id, seconds } = release.video!;
  const track: Track = {
    id: `yt:${id}`, videoId: id, kind: 'video', title: release.track ?? release.title, artist: artist.name, album: release.title,
    year: release.year, durationSec: seconds, thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  };
  return accept(track) && (await bridge.crates?.alive(id).catch(() => false)) ? track : null;
}

/**
 * La canción de uno de sus discos en YouTube Music. Tienen que coincidir el artista y el título. De paso
 * anota en la ficha cuál es su canal, para no confundirlo después con otro del mismo nombre.
 */
export async function indieSong(bridge: AtlasBridge, artist: ArtistIdentity, accept: (track: Track) => boolean = () => true): Promise<Track | null> {
  for (const release of (artist.releases ?? []).slice(0, 2)) {
    const title = release.track ?? release.title;
    // YouTube Music fecha una reedición con el año de la reedición; el disco original dice cuándo se grabó.
    const dated = (t: Track): Track => (release.video && release.year ? { ...t, year: release.year } : t);
    const find = async (kind: 'song' | 'video') =>
      bestRecording((await bridge.ytm.search(`${artist.name} ${title}`, { limit: 10, kinds: [kind] }).catch(() => [])).map(dated).filter(accept), artist.name, title);
    // El vídeo solo si no está como canción: son dos consultas distintas.
    const match = (await find('song')) ?? (release.video ? await ownVideo(bridge, artist, release, accept) : await find('video'));
    if (!match) continue;
    if (match.artistId && match.kind === 'song' && !artist.youtubeIds?.includes(match.artistId)) artist.youtubeIds = [...(artist.youtubeIds ?? []), match.artistId];
    return { ...match, year: match.year ?? release.year, nameShared: undefined, origin: artist.source === 'discogs' ? 'discogs' : 'bandcamp' };
  }
  return null;
}
