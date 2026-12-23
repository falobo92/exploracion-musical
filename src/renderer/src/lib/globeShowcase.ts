import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import type { Find } from './finds';
import { leadName } from './past';

const SHOWN = 12;

/**
 * Los discos que se ven en el globo sin haber buscado nada: primero los hallazgos del día, después lo tuyo y al
 * final los clásicos de cada lugar. Uno por país y por artista. Solo entran los que tienen carátula de verdad.
 */
export function buildShowcaseTracks(input: {
  finds: Find[];
  favorites: Track[];
  history: Array<{ track: Track }>;
  classics?: Track[];
}): Track[] {
  const out: Track[] = [];
  const countries = new Set<string>();
  const artists = new Set<string>();
  const add = (track: Track, note?: string) => {
    const artist = normalize(leadName(track));
    if (out.length >= SHOWN || !track.thumbnail || !track.countryCode || track.countryUnchecked || !artist || countries.has(track.countryCode) || artists.has(artist)) return;
    countries.add(track.countryCode);
    artists.add(artist);
    out.push(note && !track.note ? { ...track, note } : track);
  };
  for (const find of input.finds) add(find.track, find.why);
  // Lo tuyo no llena el globo: la portada es para salir a otra parte.
  const mine = out.length + 4;
  for (const track of [...input.favorites, ...input.history.map((h) => h.track)]) if (out.length < mine) add(track);
  for (const track of input.classics ?? []) add(track);
  return out;
}
