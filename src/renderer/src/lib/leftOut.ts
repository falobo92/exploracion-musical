import { artistLookupKey } from '@shared/musicbrainz';
import { songKey } from '@shared/trackMatch';
import type { Track } from '@shared/types';

/** Por qué una canción encontrada no quedó en la lista. */
export type WhyOut = 'spare' | 'unsure' | 'genre' | 'year' | 'country' | 'popularity' | 'missing';

export interface LeftOut {
  track: Track;
  /** Falta mientras la búsqueda sigue: se vio en la lista y ya no está. */
  why?: WhyOut;
}

/** De lo que más se acerca a lo pedido a lo que menos. */
export const WHY_OUT: Array<{ why: WhyOut | undefined; label: string }> = [
  { why: 'spare', label: 'Cumplían, pero la lista ya estaba llena' },
  { why: 'unsure', label: 'No pude comprobar que cumplan' },
  { why: undefined, label: 'Salieron de la lista al comprobarlas' },
  { why: 'missing', label: 'Las propuso tu IA, pero no las encontré en YouTube Music' },
  { why: 'genre', label: 'De otro estilo, según los catálogos' },
  { why: 'year', label: 'De otra época, o sin año' },
  { why: 'country', label: 'De un lugar que no pediste' },
  { why: 'popularity', label: 'Más o menos conocidas de lo que pediste' },
];

export const MOST_LEFT_OUT = 40;

const sameSong = (t: Track) => `${artistLookupKey(t.artist.split(',')[0])}::${songKey(t.title)}`;

/**
 * Lo que quedó fuera, sin repetir ni nombrar lo que está en la lista. Primero lo que se alcanzó a ver:
 * es lo que alguien echaría de menos. El motivo que se conozca de una canción vale para todas sus copias.
 */
export function mergeLeftOut(shown: Track[], seen: Iterable<Track>, ...found: Array<LeftOut[] | undefined>): LeftOut[] {
  const rows = found.flatMap((list) => list ?? []);
  const reasons = new Map<string, WhyOut>();
  for (const { track, why } of rows) if (why) for (const key of [track.id, sameSong(track)]) if (!reasons.has(key)) reasons.set(key, why);
  const taken = new Set(shown.flatMap((t) => [t.id, sameSong(t)]));
  const out: LeftOut[] = [];
  for (const { track, why } of [...[...seen].map((t): LeftOut => ({ track: t })), ...rows]) {
    const song = sameSong(track);
    if (taken.has(track.id) || taken.has(song)) continue;
    taken.add(track.id).add(song);
    out.push({ track, why: why ?? reasons.get(track.id) ?? reasons.get(song) });
    if (out.length >= MOST_LEFT_OUT) break;
  }
  return out;
}
