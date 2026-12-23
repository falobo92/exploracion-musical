import type { AtlasBridge } from '@shared/bridge';
import type { SceneSong } from '@shared/previews';
import { artistLookupKey } from '@shared/musicbrainz';
import { normalize } from '@shared/text';
import type { Years } from '@shared/searchIntent';
import type { Track } from '@shared/types';
import { SCENES } from '@/data/scenes';
import { countryByCode } from '@/data/countries';
import { cached } from './cache';
import { findPreview } from './discArt';

/** Diez segundos de una canción de la escena que se propone: basta para saber si quieres más. */
export const TASTE = 10_000;

/** Un lugar y un estilo de los que se quiere oír algo. */
export interface TasteOf {
  id: string;
  style: string;
  cross?: boolean;
}

export interface Taste {
  song: SceneSong;
  /** La misma canción, lista para ponerla entera. */
  track: Track;
}

const leadOf = (artist: string) => artist.split(/,| & | feat\.? /i)[0].trim();

/** Lo que se le pide a Apple: la búsqueda de la escena, que ya distingue «Rara» de lo raro. */
export function tasteQuery({ id, style, cross }: TasteOf): string {
  const scene = !cross && SCENES[id]?.find((s) => normalize(s.label) === normalize(style));
  return scene ? scene.query : `${style} ${countryByCode(id)?.name ?? ''}`.trim();
}

const trackOf = (song: SceneSong, of: TasteOf): Track => ({
  id: `apple:${normalize(`${song.artist} ${song.title}`).replace(/\W+/g, '-')}`,
  title: song.title,
  artist: song.artist,
  album: song.album,
  thumbnail: song.art,
  durationSec: song.seconds,
  style: of.style,
  countryCode: of.id,
  countrySource: 'wikidata',
  note: 'La del fragmento que oíste',
});

/**
 * Elige una canción de quien consta que es de ahí. Lo demás calla: en la prueba con escenas reales, lo que no constaba
 * eran sobre todo parecidos de nombre, y un fragmento equivocado presenta mal a la escena entera.
 * `skip`: lo que ya sonó en este paseo.
 */
export async function pickTaste(bridge: Pick<AtlasBridge, 'catalog'>, of: TasteOf, songs: SceneSong[], { years, skip, random = Math.random }: { years?: Years | null; skip?: ReadonlySet<string>; random?: () => number } = {}): Promise<Taste | null> {
  // El año de Apple puede ser el de una reedición: descarta lo de fuera, pero no demuestra nada.
  const timely = songs.filter((s) => !skip?.has(s.url) && (!years || !s.year || (s.year >= years.from && s.year <= years.to)));
  if (!timely.length) return null;
  const known = await bridge.catalog?.identify(timely.map((s) => ({ name: leadOf(s.artist) }))).catch(() => undefined) ?? {};
  const local = timely.filter((song) => known[artistLookupKey(leadOf(song.artist))]?.some((a) => (a.countryCode ?? a.countryHint) === of.id));
  // Apple ordena por afinidad: más allá de las primeras, lo que llega se parece solo en el nombre.
  const pool = local.slice(0, 8);
  const song = pool[Math.floor(random() * pool.length)];
  return song ? { song, track: trackOf(song, of) } : null;
}

const DAY = 86_400_000;
export async function findTaste(bridge: AtlasBridge, of: TasteOf, options?: { years?: Years | null; skip?: ReadonlySet<string> }): Promise<Taste | null> {
  const query = tasteQuery(of);
  const songs = await cached(JSON.stringify(['taste.v1', query]), 7 * DAY, () => findPreview.scene(query), (list) => list.length > 0);
  return pickTaste(bridge, of, songs, options);
}
