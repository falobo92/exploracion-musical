import type { Years } from '@shared/searchIntent';
import { genreId } from '@shared/genreTree';
import { artistLookupKey } from '@shared/musicbrainz';
import { leadArtist } from '@shared/trackMatch';
import type { ArtistIdentity, Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { bridge } from '@/platform/bridge';
import { usePlayer } from '@/stores/player';
import { cached } from './cache';
import { resolveOnYouTube } from './discovery';
import { chooseIdentity } from './identity';
import { isSingleTrack } from './quality';
import { activeDuring, genreStrength, onlyDuring } from './relevance';
import { findTaste, type Taste } from './taste';

/**
 * Una canción de verdad para una escena: de alguien que consta que es de ese país y que ya se encontró en YouTube Music.
 * Los modos ponen a sonar esto, nunca el nombre de un estilo como si fuera un título ni algo que luego no aparece.
 */
export interface Want {
  code: string;
  style: string;
}

export interface Found extends Taste {
  want: Want;
}

export interface SongOptions {
  /** Solo de ese momento: la canción está fechada ahí o consta que su autor solo pudo grabarla entonces. */
  years?: Years | null;
  /** Direcciones (`song.url`) que ya no valen. */
  skip?: ReadonlySet<string>;
  /** Si de esa escena no hay nada, vale otra del mismo país. */
  elsewhere?: boolean;
  /** Se necesita el fragmento de Apple, no la canción entera: no se busca en YouTube Music. */
  clip?: boolean;
}

const DAY = 86_400_000;
/** Canciones de Apple que se prueban en YouTube Music antes de pasar a otra cosa. */
const TRIES = 3;
/** Preguntar por artistas fuera del catálogo tarda: es lo último y con límite. */
const PATIENCE = 6000;

/** Lo que se le concede a Apple cuando el catálogo ya encontró una. */
const GRACE = 700;

const leadOf = (track: Track) => track.artist.split(/,| & /)[0].trim().toLowerCase();
const within = <T>(task: Promise<T>, ms: number): Promise<T | null> => Promise.race([task, new Promise<null>((done) => setTimeout(done, ms, null))]);
const anyOf = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

/** La canción de Apple, ya encontrada en YouTube Music. `null`: allí no está. */
async function confirm(taste: Taste): Promise<Taste | null> {
  const { song, track } = taste;
  try {
    const found = await cached(JSON.stringify(['onyt.v2', artistLookupKey(track.artist), track.title.toLowerCase()]), 30 * DAY,
      () => resolveOnYouTube(bridge, track.artist, track.title, undefined, {}, song.seconds), Boolean);
    if (!found?.videoId) return null;
    const { note: _note, ...rest } = track;
    return {
      song, track: {
        ...rest, id: found.id, videoId: found.videoId, kind: found.kind, artistId: found.artistId, nameShared: found.nameShared,
        thumbnail: track.thumbnail ?? found.thumbnail, durationSec: found.durationSec ?? track.durationSec, album: found.album ?? track.album,
      },
    };
  } catch {
    // YouTube no contestó, que no es lo mismo que no tenerla: el reproductor la buscará al llegarle el turno.
    return taste;
  }
}

/** Lo que Apple tiene de la escena, de alguien que consta que es de ahí. */
async function fromApple(want: Want, { years, skip, local }: { years?: Years | null; skip?: ReadonlySet<string>; local: boolean }): Promise<Taste | null> {
  const tried = new Set(skip);
  // Apple suele fechar por la reedición: si nada cae en esos años, vale quien no pudo grabar en otra época.
  const moments = years ? [{ years }, { active: years }] : [{}];
  // Con `cross` se pregunta por el estilo y el país con sus nombres: trae otras canciones que la consulta de la escena.
  for (const cross of years ? [false] : [false, true]) {
    for (const when of moments) {
      for (let i = 0; i < TRIES; i++) {
        const taste = await findTaste(bridge, { id: want.code, style: want.style, cross }, { ...when, skip: tried, local, strict: true, hurry: Boolean(years) }).catch(() => null);
        if (!taste || tried.has(taste.song.url)) break;
        tried.add(taste.song.url);
        const found = await confirm(taste);
        if (found) return found;
      }
    }
  }
  return null;
}

/** Artistas que YouTube Music trae al buscar la escena y que, según el catálogo, son de ese país. */
async function namedOnYouTube(want: Want, tags: string[]): Promise<ArtistIdentity[]> {
  const query = SCENES[want.code]?.find((s) => s.label === want.style)?.query;
  if (!query) return [];
  const names = [...new Set((await bridge.ytm.search(query, { limit: 20, kinds: ['song'] })).map((t) => t.artist.split(/,| & /)[0].trim()))].filter(Boolean);
  const known = await bridge.catalog!.identify(names.map((name) => ({ name })));
  return names.flatMap((name) => {
    const chosen = chooseIdentity(known[artistLookupKey(name)]?.map((a) => (a.countryCode || !a.countryHint ? a : { ...a, countryCode: a.countryHint })), [want.code]);
    if (!chosen?.certain || chosen.ambiguous || chosen.identity.countryCode !== want.code) return [];
    // Si consta su estilo y es otro, no representa a la escena; cuando el árbol no conoce la escena, no se puede saber.
    const own = chosen.identity.tags;
    return own.length && tags.some((tag) => genreId(tag)) && !genreStrength(own, tags) ? [] : [chosen.identity.countryHint ? { ...chosen.identity, countryCode: undefined } : chosen.identity];
  });
}

/** Artistas del catálogo que son de ahí y hacen sobre todo eso, con una canción de su propio canal. */
async function fromCatalog(want: Want, { years, skip }: { years?: Years | null; skip?: ReadonlySet<string> }): Promise<Taste | null> {
  const tags = SCENES[want.code]?.find((s) => s.label === want.style)?.tags ?? [];
  if (!tags.length || !bridge.catalog || !bridge.ytm?.artistSongs) return null;
  // Quien no tiene canal anotado se busca por su nombre: el catálogo ya calla a los que se confundirían con otro.
  const listed = (await bridge.catalog.artists({ countryCode: want.code, tags: tags.slice(0, 2), beginTo: years?.to, limit: 40 }).catch(() => []))
    .filter((a) => genreStrength(a.tags, tags) >= 0.45 && (!years || activeDuring(a, years)));
  const pool = listed.slice(0, 15);
  // El árbol de géneros no conoce el zamrock ni la chimurenga, pero YouTube sí: de lo que trae, quien consta de ahí.
  if (pool.length < 4) pool.push(...(await namedOnYouTube(want, tags).catch(() => [])).filter((a) => !pool.some((b) => b.name === a.name) && (!years || activeDuring(a, years))));
  const ask = async (artist: ArtistIdentity): Promise<Taste | null> => {
    const songs = (await bridge.ytm.artistSongs(artist.name, 8, artist.youtubeIds?.[0], years ?? undefined).catch(() => []))
      .filter((t) => t.videoId && !t.nameShared && !skip?.has(t.id) && isSingleTrack(t) && leadArtist(artist.name, t.artist)
        // La fecha del disco, o alguien que no pudo grabarla en otra época. Con más firmas, puede ser solo el autor de una versión.
        && (!years || (t.year ? Number(t.year) >= years.from && Number(t.year) <= years.to : onlyDuring(artist, years) && !/,| & /.test(t.artist))));
    if (!songs.length) return null;
    const song = anyOf(songs.slice(0, 4));
    return {
      song: { url: song.id, page: '', title: song.title, artist: song.artist, art: song.thumbnail, seconds: song.durationSec },
      track: { ...song, style: want.style, ...(artist.countryCode ? { countryCode: want.code, countrySource: artist.source ?? 'wikidata' } : { countryHint: want.code }) },
    };
  };
  // De a dos: la mitad de la espera cuando el primero no tiene nada de esos años.
  for (let i = 0; i < TRIES && pool.length; i++) {
    const pair = [0, 1].flatMap(() => pool.splice(Math.floor(Math.random() * pool.length), 1));
    const found = (await Promise.all(pair.map(ask))).find(Boolean);
    if (found) return found;
  }
  return null;
}

async function ownSong(want: Want, options: { years?: Years | null; skip?: ReadonlySet<string> }): Promise<Found | null> {
  const catalog = fromCatalog(want, options).catch(() => null);
  const local = () => fromApple(want, { ...options, local: true }).catch(() => null);
  if (options.years) {
    // Con años manda el catálogo: YouTube Music fecha por disco, Apple suele fechar la reedición. Y Apple solo admite
    // unas pocas consultas por minuto, que una lista de veinte escenas agotaría.
    const dated = await catalog ?? await local();
    return dated && { ...dated, want };
  }
  const apple = local();
  // Apple va primero si no se hace esperar; si el catálogo ya tiene una buena, no se la retiene.
  const first = await Promise.race([apple, catalog.then(async (song) => (song ? await within(apple, GRACE) ?? song : apple))]);
  const found = first ?? await catalog;
  return found && { ...found, want };
}

export async function songOf(want: Want, { years, skip, elsewhere, clip }: SongOptions = {}): Promise<Found | null> {
  if (clip) {
    for (const cross of [false, true]) {
      const taste = await findTaste(bridge, { id: want.code, style: want.style, cross }, { years, skip }).catch(() => null);
      if (taste) return { ...taste, want };
    }
    return null;
  }
  const own = await ownSong(want, { years, skip });
  if (own) return own;
  if (elsewhere) {
    const others = (SCENES[want.code] ?? []).filter((s) => s.label !== want.style).slice(0, 3);
    const found = await Promise.all(others.map((s) => ownSong({ code: want.code, style: s.label }, { years, skip })));
    const first = found.find(Boolean);
    if (first) return first;
  }
  // Una lista por años tiene más escenas donde buscar: no se espera por una.
  if (years) return null;
  const late = await within(fromApple(want, { years, skip, local: false }), PATIENCE);
  return late && { ...late, want };
}

/** Varias de la misma escena, de artistas distintos mientras se pueda. */
export async function songsOf(want: Want, count: number, onMore?: (soFar: Found[]) => void, options: Pick<SongOptions, 'years'> = {}): Promise<Found[]> {
  const out: Found[] = [];
  const skip = new Set<string>();
  const artists = new Set<string>();
  const spare: Found[] = [];
  for (let i = 0; i < count * 3 && out.length < count; i++) {
    const found = await songOf(want, { ...options, skip });
    if (!found || skip.has(found.song.url)) break;
    skip.add(found.song.url);
    const lead = leadOf(found.track);
    if (artists.has(lead)) spare.push(found);
    else {
      artists.add(lead);
      out.push(found);
      onMore?.([...out]);
    }
  }
  return [...out, ...spare].slice(0, count);
}

/** Busca de a tres, para no agotar a Apple, y avisa de cada una en cuanto llega. */
export async function findAll<T>(wants: readonly T[], find: (want: T, at: number) => Promise<Found | null>, onFound: (found: Found, at: number) => void, alive: () => boolean = () => true, lanes = 3): Promise<void> {
  let next = 0;
  const work = async () => {
    while (next < wants.length && alive()) {
      const at = next++;
      const found = await find(wants[at], at);
      if (found && alive()) onFound(found, at);
    }
  };
  await Promise.all(Array.from({ length: lanes }, work));
}

/** Lo que ya va sonando con ese nombre recibe más canciones; si se puso otra cosa, no se toca. */
export function growQueue(label: string, tracks: Track[]): void {
  const { queue, label: now } = usePlayer.getState();
  if (now !== label) return;
  const known = new Set(queue.map((t) => t.id));
  const fresh = tracks.filter((t) => !known.has(t.id));
  if (fresh.length) usePlayer.setState({ queue: [...queue, ...fresh] });
}
