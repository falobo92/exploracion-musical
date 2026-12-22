import type { Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';

/**
 * El orden final de una selección. Una sola regla para todos los caminos (catálogos, IA, escenas):
 *  1. primero lo comprobado, después lo que falta comprobar (y ahí, antes lo que tu IA recuerda bien);
 *  2. cada artista una vez antes de repetir a nadie;
 *  3. quienes hacen sobre todo el género pedido antes que quienes lo rozan.
 * Dentro de cada grupo se respeta el orden en que llegaron (el de la IA o el de la búsqueda).
 */

/** 0 = comprobada; 1 = falta la popularidad o el año, o la IA duda; 2 = falta el país. */
export function doubtLevel(t: Track, needsYear = false): 0 | 1 | 2 {
  if (t.countryUnchecked) return 2;
  // Solo la avala tu IA, y ni ella está segura.
  if (t.origin === 'ai' && t.certainty === 'media' && !t.countrySource && !t.genreSource) return 1;
  return t.popularityUnchecked || (needsYear && (!t.year || t.estimatedYear)) ? 1 : 0;
}

export interface RankOptions {
  /** Fuerza del género del artista (0 a 1); undefined si no se sabe. */
  strength?: (t: Track) => number | undefined;
  /** La búsqueda pide un período: una canción fechada va antes que una sin año. */
  needsYear?: boolean;
  /** El país importa (se pidió uno): sin comprobar va al final. */
  needsCountry?: boolean;
}

export function rankTracks(tracks: Track[], options: RankOptions = {}): Track[] {
  const level = (t: Track) => {
    const doubt = doubtLevel(t, options.needsYear);
    return doubt === 2 && !options.needsCountry ? 0 : doubt;
  };
  // En tres tramos: diferencias pequeñas entre etiquetas no deben deshacer el orden de llegada.
  const tier = (t: Track) => {
    const s = options.strength?.(t);
    return s === undefined ? 1 : s >= 0.6 ? 0 : s >= 0.35 ? 1 : 2;
  };
  const rows = tracks.map((track, index) => ({ track, index, level: level(track), tier: tier(track), round: 0 }));
  rows.sort((a, b) => a.level - b.level || a.tier - b.tier || a.index - b.index);
  const heard = new Map<string, number>();
  for (const row of rows) {
    const artist = artistLookupKey(row.track.artist) || row.track.id;
    row.round = heard.get(artist) ?? 0;
    heard.set(artist, row.round + 1);
  }
  return rows.sort((a, b) => a.level - b.level || a.round - b.round || a.tier - b.tier || a.index - b.index).map((r) => r.track);
}
