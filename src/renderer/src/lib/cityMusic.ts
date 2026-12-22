import { cityName } from '@shared/cities';
import type { ArtistIdentity, Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { aiFits } from '@/lib/discovery';
import { loadCatalog } from '@/lib/catalog';
import { describeArtist, identityUrl } from '@/lib/identity';
import { isSingleTrack } from '@/lib/quality';
import { bridge, errorMessage } from '@/platform/bridge';
import { explorationRunId, useExplore } from '@/stores/explore';
import { playerSelection, usePlayer } from '@/stores/player';

/** Escuchar una ciudad o a uno de sus músicos, con lo que ya sabe el catálogo: sin IA ni consultas de más. */

/** Lo que el catálogo sabe del músico, puesto en su canción. */
export function withArtist(track: Track, artist: ArtistIdentity): Track {
  const about = describeArtist(artist);
  return {
    ...track,
    countryCode: artist.countryCode,
    countrySource: artist.countryCode ? 'wikidata' : undefined,
    countryHint: artist.countryHint,
    city: artist.area,
    style: artist.tags[0] ?? track.style,
    ...(about ? { about, aboutSource: 'wikidata' as const, aboutUrl: identityUrl(artist) } : {}),
    origin: 'wikidata',
  };
}

/** Lo que se encontró de un músico, o por qué no hay nada que poner. */
export type ArtistSongs = { tracks: Track[]; why?: 'none' | 'shared' };
const heard = new Map<string, ArtistSongs>();

/**
 * Las canciones de la página del músico en YouTube Music. El canal del catálogo a veces es el de sus
 * vídeos, sin canciones: entonces se busca su página por el nombre, y no vale si lo llevan varios.
 */
export async function songsOf(artist: ArtistIdentity): Promise<ArtistSongs> {
  const key = artist.wikidataId ?? artist.name;
  const known = heard.get(key);
  if (known) return known;
  const channel = artist.youtubeIds?.[0];
  const own = (list: Track[]) => list
    // En su propia página, una canción sin firma o a dúo también es suya.
    .map((t) => withArtist(/^(?:n\/a|desconocido)?$/i.test(t.artist.trim()) ? { ...t, artist: artist.name } : t, artist))
    .filter((t) => isSingleTrack(t));
  let tracks = channel ? own(await bridge.ytm.artistSongs(artist.name, 20, channel)) : [];
  let why: ArtistSongs['why'];
  if (!tracks.length) {
    const found = await bridge.ytm.artistSongs(artist.name, 20);
    const shared = found.some((t) => t.nameShared);
    tracks = shared ? [] : own(found);
    if (!tracks.length) why = shared ? 'shared' : 'none';
  }
  const result: ArtistSongs = { tracks, why };
  // Sin resultados puede ser un corte de red: se vuelve a probar al pedirlo otra vez.
  if (why !== 'none') heard.set(key, result);
  return result;
}

const AT_ONCE = 4;

/** Reparte entre los conocidos y los que casi nadie oye: el catálogo los da en ese orden. */
export function pickArtists(artists: ArtistIdentity[], most: number, random: () => number = Math.random): ArtistIdentity[] {
  return artists.map((artist, i) => ({ artist, key: random() + (i / Math.max(1, artists.length)) * 0.35 })).sort((a, b) => a.key - b.key).slice(0, most).map((x) => x.artist);
}

/** Una canción de cada músico de la ciudad. Suena en cuanto hay una, si no elegiste otra cosa. */
export async function listenToCity(code: string, name: string, play = true): Promise<void> {
  const store = useExplore.getState();
  const said = cityName(name)!;
  const { criteria } = store;
  const popularity = store.popularityPinned ? criteria.popularity : 'any';
  store.showTracks([], said, { ...criteria, popularity, text: '', countryCode: '', scene: '', decade: '' });
  const run = explorationRunId();
  const live = () => explorationRunId() === run;
  let selection = playerSelection();
  let tracks: Track[] = [];
  let playing = false;
  useExplore.setState({
    status: 'running',
    progress: `Buscando músicos de ${said}…`,
    note: {
      title: said, interpretation: `Una canción de cada músico de ${said}, ${countryByCode(code)?.name ?? ''}.`, chips: [], story: '', storyStatus: 'none', countries: [code], strictCountries: [code], city: { code, name },
      method: 'Los músicos salen del catálogo de la app, hecho con Wikidata, por su lugar de nacimiento o de formación. Las canciones, de YouTube Music.',
    },
  });
  try {
    const { artists, others } = (await loadCatalog()).from(code, name);
    // Primero quienes tienen perfil; los demás, solo si faltan canciones.
    const queue = [...pickArtists(artists, criteria.count * 2), ...pickArtists(others, criteria.count)];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let artist = queue.shift(); artist && live() && tracks.length < criteria.count; artist = queue.shift()) {
        const own = (await songsOf(artist).catch(() => undefined))?.tracks ?? [];
        const found = (popularity === 'any' ? undefined : own.find((t) => t.views !== undefined && aiFits(t, popularity))) ?? own[0];
        if (!found || !live() || tracks.length >= criteria.count || tracks.some((t) => t.id === found.id)) continue;
        tracks = [...tracks, found];
        useExplore.setState({ results: tracks });
        // Si entretanto elegiste otra música, manda la tuya.
        if (!play || playerSelection() !== selection) continue;
        if (!playing) {
          playing = true;
          usePlayer.getState().playList(tracks, 0, said);
          selection = playerSelection();
        } else {
          const { queue: list, index, setUpcoming } = usePlayer.getState();
          const heard = new Set(list.slice(0, index + 1).map((t) => t.id));
          setUpcoming(tracks.filter((t) => !heard.has(t.id)));
        }
      }
    }));
    if (live()) useExplore.setState({ status: 'done', progress: '', error: tracks.length ? null : `No encontré canciones de músicos de ${said} en YouTube Music.` });
  } catch (error) {
    if (live()) useExplore.setState({ status: tracks.length ? 'done' : 'error', progress: '', error: errorMessage(error) });
  }
}

/** Pone las canciones de un músico. Si no hay, dice por qué. */
export async function listenToArtist(artist: ArtistIdentity): Promise<ArtistSongs['why'] | 'failed'> {
  const selection = playerSelection();
  try {
    const { tracks, why } = await songsOf(artist);
    // Si entretanto elegiste otra música, manda la tuya.
    if (tracks.length && playerSelection() === selection) usePlayer.getState().playList(tracks, 0, artist.name);
    return why;
  } catch {
    return 'failed';
  }
}
