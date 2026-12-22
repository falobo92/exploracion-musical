import type { CrateDisc } from '@shared/crates';
import { normalize } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';
import { matchesGenre } from './relevance';

const only = <T>(list: T[]): T | undefined => (new Set(list).size === 1 ? list[0] : undefined);
const discName = (title: string) => normalize(title).replace(/\s*[([].*$/, '').trim() || normalize(title);
const brings = (disc: CrateDisc, songs: Set<string>) => songs.has(songKey(disc.title)) || disc.songs.some((s) => songs.has(songKey(s.title)));

/**
 * El país que señalan los discos que traen esa canción; si ninguno la trae, los que se llaman como su álbum.
 * Dos bandas llamadas Rayuela tienen un disco «Rayuela»: la canción las distingue y el título no.
 * `sure`: Discogs no lo deduce de una reedición, ni sale de un sencillo suelto cuando otro disco dice otra cosa.
 */
export function discCountry(discs: CrateDisc[], tracks: Track[]): { code: string; sure: boolean } | undefined {
  const placed = discs.filter((d) => d.countryCode);
  const songs = new Set(tracks.map((t) => songKey(t.title)));
  const albums = new Set(tracks.flatMap((t) => (t.album ? [discName(t.album)] : [])));
  const bySong = placed.filter((d) => brings(d, songs));
  const own = bySong.length ? bySong : placed.filter((d) => albums.has(discName(d.title)));
  const code = only(own.map((d) => d.countryCode!));
  const disputed = placed.some((d) => d.countryCode !== code);
  return code ? { code, sure: own.some((d) => !d.countryGuessed && (!disputed || (bySong.length > 0 && d.songs.length > 1))) } : undefined;
}

export interface CrateProof {
  /** El disco donde sale la canción es de ese estilo: vale aunque la ficha sea de otro que se llama igual. */
  song: boolean;
  /** Buena parte de los discos del artista en ese país lo son: vale si la ficha no dice qué hace. */
  artist: boolean;
  /** Discogs conoce sus discos, sean del estilo que sean. */
  known: boolean;
}

/** Con menos discos de ese estilo que esto, fue una excepción en su carrera. */
const USUAL = 1 / 3;

/** Lo que dicen del estilo los discos de Discogs de quien toca la canción. `countries`: de dónde puede ser. */
export function styleProof(discs: CrateDisc[], track: Track, genres: string[], countries: string[] = [], usual = USUAL): CrateProof {
  const here = discs.filter((d) => !countries.length || !d.countryCode || countries.includes(d.countryCode));
  const inStyle = here.filter((d) => matchesGenre(d.tags, genres));
  const songs = new Set([songKey(track.title)]);
  return {
    song: inStyle.some((d) => brings(d, songs)),
    artist: inStyle.length > 0 && inStyle.length >= here.length * usual,
    known: here.some((d) => d.tags.length > 0),
  };
}
