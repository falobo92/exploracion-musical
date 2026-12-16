import type { ArtistIdentity, Track } from '@shared/types';
import { emergingYears, inYears, searchIntent, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import type { Interpretation } from './interpret';
import { genresOf } from './identity';

/** Una etiqueta de subgénero como «indie rock» también acredita «rock». */
function matchesGenre(tags: string[], genres: string[]): boolean {
  const words = (s: string) => ' ' + normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  return genres.some((genre) => tags.some((tag) =>
    words(tag).includes(words(genre)) ||
    (genre === 'rock' && /\b(post[- ]?punk|shoegaze|grunge|rockabilly|emo)\b/i.test(tag)),
  ));
}

/** Mismas condiciones para la IA, las listas y los catálogos, incluidos los resultados parciales. */
export function relevance(text: string, decade: string, interp: Interpretation | null) {
  const intent = interp?.intent ?? searchIntent(text);
  const genres = interp?.genres ?? [];
  const selected = Number(decade || interp?.decade);
  const decadeYears = selected ? { from: selected, to: selected + 9 } : undefined;
  const released = intent.released ?? (intent.formed ? undefined : decadeYears);
  const recent = intent.emerging ? emergingYears(released ?? intent.formed) : undefined;
  const formed = intent.formed ?? recent;
  const focused = Boolean(formed || released);
  const needsIdentity = Boolean(formed || intent.bands || (focused && genres.length));
  const fitsDate = (year?: string) => !released || inYears(year, released);
  const fitsArtist = (artist: ArtistIdentity | undefined, pick = false, debut?: string) => {
    const type = artist?.type?.toLowerCase();
    if (intent.bands && (type ? type !== 'group' : !pick)) return false;
    // MusicBrainz registra la fecha de nacimiento para personas. Nunca la uses como debut.
    const began = type === 'group' ? artist?.begin : undefined;
    if (formed && !inYears(began || debut, formed)) return false;
    if (released && began && Number(began.slice(0, 4)) > released.to) return false;
    if (released && artist?.end && Number(artist.end.slice(0, 4)) < released.from) return false;
    if (genres.length && artist && !matchesGenre(artist.tags, genres) && genresOf(artist).length) return false;
    if (focused && genres.length && !pick && !matchesGenre(artist?.tags ?? [], genres)) return false;
    return true;
  };

  return { ...intent, released, formed, focused, needsIdentity, fitsDate, fitsArtist };
}

/** En una búsqueda de lanzamientos, no atribuir a un estreno el año de un álbum recopilatorio. */
export function releaseFits(track: Track, period?: Years): boolean {
  return !period || (inYears(track.year, period) && !/\b(remaster(?:ed|izado)?|greatest hits|grandes exitos)\b/.test(normalize([track.title, track.album].join(' '))));
}
