import type { Years } from '@shared/searchIntent';
import { leadArtist } from '@shared/trackMatch';
import type { Track } from '@shared/types';
import { findAll, type Found } from './sceneSongs';
import type { ActiveScene } from './timeDial';

/**
 * La lista de un tramo del dial: una canción por escena cada vuelta, para que se alternen, y artistas sin repetir
 * mientras los haya.
 */
export interface EraListOptions {
  /** En el orden en que se quieren oír. */
  scenes: readonly ActiveScene[];
  count: number;
  /** Los años con que se piden. */
  years: Years;
  find: (scene: ActiveScene, skip: ReadonlySet<string>) => Promise<Found | null>;
  /** Cada canción en cuanto se confirma, en el orden definitivo. */
  onTrack: (track: Track) => void;
  alive?: () => boolean;
}

/** Años tras los que una fecha posterior es casi siempre la de una reedición en disco compacto o digital. */
const REISSUED = 15;

const artistOf = (track: Track) => track.artist.split(/,| & /)[0].trim();

/**
 * El año que consta, o nada. Lo anterior al tramo es seguro de otra época, y lo de pocos años después, también: es
 * cuando salió. Décadas más tarde es la fecha de una reedición, que no dice cuándo se grabó: la canción vale, porque
 * consta que su autor dejó de grabar poco después, pero ese año no se muestra. `null`: no entra.
 */
export function datedTrack(found: Found, years: Years): Track | null {
  const year = Number(found.track.year?.slice(0, 4) || found.song.year) || undefined;
  if (year && (year < years.from || (year > years.to && year <= years.to + REISSUED))) return null;
  const { year: _year, note: _note, ...track } = found.track;
  return year && year <= years.to ? { ...track, year: String(year) } : track;
}

export async function gatherEra({ scenes, count, years, find, onTrack, alive = () => true }: EraListOptions): Promise<Track[]> {
  const out: Track[] = [];
  const spare: Track[] = [];
  const skip = new Set<string>();
  const ids = new Set<string>();
  const artists: string[] = [];
  const keep = (track: Track) => {
    out.push(track);
    onTrack(track);
  };
  let pool = [...scenes];
  // Con techo: una escena que solo devuelve lo mismo no puede dejar la búsqueda dando vueltas.
  let tries = count * 3;
  while (out.length < count && pool.length && tries > 0 && alive()) {
    const batch = pool.slice(0, Math.min(count - out.length, tries));
    tries -= batch.length;
    const again: ActiveScene[] = [];
    await findAll(batch, async (scene) => {
      const found = await find(scene, skip).catch(() => null);
      if (!found || !alive() || skip.has(found.song.url)) return null;
      skip.add(found.song.url);
      again.push(scene);
      return found;
    }, (found) => {
      const track = datedTrack(found, years);
      if (!track || ids.has(track.id) || out.length >= count) return;
      ids.add(track.id);
      const artist = artistOf(track);
      if (artists.some((known) => leadArtist(known, artist))) return void spare.push(track);
      artists.push(artist);
      keep(track);
      // Son muchas escenas y casi todas salen de YouTube Music, que admite más a la vez que Apple.
    }, alive, 5);
    pool = [...pool.slice(batch.length), ...again];
  }
  // Solo si no hay otros: mejor repetir artista que dejar la lista corta.
  for (const track of spare) if (out.length < count && alive()) keep(track);
  return out;
}
