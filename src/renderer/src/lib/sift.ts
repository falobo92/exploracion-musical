import { normalize } from '@shared/text';
import type { Track } from '@shared/types';
import { trackTrust, type Asked } from './trust';

/** Filtrar lo que la búsqueda ya encontró: no busca nada, solo deja a la vista una parte. El lugar va aparte (`resultPlace`). */
export interface Sift {
  /** Estilo, normalizado. */
  style: string;
  /** «1970». */
  decade: string;
  /** Solo las que una fuente respalda. */
  sure: boolean;
  /** Solo las que no están en el historial. */
  fresh: boolean;
}
export const NO_SIFT: Sift = { style: '', decade: '', sure: false, fresh: false };
export const siftCount = (s: Sift): number => [s.style, s.decade, s.sure, s.fresh].filter(Boolean).length;

/** El «lugar» de las canciones de las que no se sabe el país. */
export const UNPLACED = '?';

export const decadeOf = (track: Track): string => /^(\d{3})\d/.exec(track.year ?? '')?.[1].concat('0') ?? '';
const styleOf = (track: Track): string => normalize(track.style ?? '');

interface Context {
  asked: Asked;
  heard: Set<string>;
}

export function sift(tracks: Track[], by: Sift, { asked, heard }: Context): Track[] {
  if (!siftCount(by)) return tracks;
  return tracks.filter((t) =>
    (!by.style || styleOf(t) === by.style)
    && (!by.decade || decadeOf(t) === by.decade)
    && (!by.sure || trackTrust(t, asked).level === 'checked')
    && (!by.fresh || !heard.has(t.id)));
}

export interface Option { value: string; label: string; count: number }
/** Qué se puede elegir y cuántas quedarían, contando lo que ya se eligió en los demás. */
export function options(tracks: Track[], by: Sift, context: Context): { styles: Option[]; decades: Option[]; sure: number; fresh: number } {
  const count = (left: Track[], of: (t: Track) => string, label: (t: Track) => string): Option[] => {
    const rows = new Map<string, Option>();
    for (const t of left) {
      const value = of(t);
      if (!value) continue;
      const row = rows.get(value);
      if (row) row.count++;
      else rows.set(value, { value, label: label(t), count: 1 });
    }
    return [...rows.values()];
  };
  const without = (patch: Partial<Sift>) => sift(tracks, { ...by, ...patch }, context);
  return {
    styles: count(without({ style: '' }), styleOf, (t) => t.style!.trim()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es')),
    decades: count(without({ decade: '' }), decadeOf, decadeOf).sort((a, b) => a.value.localeCompare(b.value)),
    sure: sift(tracks, { ...by, sure: true }, context).length,
    fresh: sift(tracks, { ...by, fresh: true }, context).length,
  };
}
