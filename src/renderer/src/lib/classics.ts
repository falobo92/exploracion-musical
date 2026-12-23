import { normalize } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';
import { CLASSICS, type Classic } from '@/data/classics';
import { leadName } from './past';

export const DAY = 24 * 3600_000;
/** Una portada con más de diez discos ya no se recorre con la mirada. */
const SHOWN = 10;

/** Cada día toca un tramo distinto de la lista: el globo no amanece siempre igual. */
export function classicsOfDay(now = Date.now()): Classic[] {
  const day = Math.floor(now / DAY);
  const from = (day * 7) % CLASSICS.length;
  return [...CLASSICS.slice(from), ...CLASSICS.slice(0, from)].slice(0, SHOWN);
}

/** La grabación de esa canción por ese artista, con su carátula. Una versión de otro no vale. */
export function pickRecording(classic: Classic, found: Track[]): Track | null {
  const artist = normalize(classic.artist);
  const hit = found.find((t) => t.thumbnail && t.videoId && songKey(t.title) === songKey(classic.title) && normalize(leadName(t)) === artist);
  return hit ? { ...hit, countryCode: classic.countryCode, countryUnchecked: undefined, city: classic.city, style: classic.style } : null;
}
