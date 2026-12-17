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
  const formation = intent.formed || ('formation' in intent && intent.formation);
  const released = intent.released ?? (formation ? undefined : decadeYears);
  /**
   * Una década («de los 70», el filtro «Años 80») no es una fecha exacta: YouTube Music casi nunca
   * informa el año en sus resultados. Una pista sin año puede entrar si su artista estaba en
   * actividad en esa década (lo dice MusicBrainz). Con años escritos («entre 2024 y 2026»), no.
   */
  const undatedOk = Boolean(released) && !intent.released;
  const recent = intent.emerging ? emergingYears(released ?? intent.formed) : undefined;
  const formed = intent.formed ?? (formation ? decadeYears : undefined) ?? recent;
  const focused = Boolean(formed || released);
  const needsIdentity = Boolean(formed || intent.bands || (focused && genres.length) || undatedOk);
  const fitsDate = (year?: string) => !released || inYears(year, released);
  /** ¿Pudo grabar en el período? Exige pruebas: una fecha de inicio (o de nacimiento) anterior a su final. */
  const activeIn = (artist: ArtistIdentity | undefined) => {
    if (!released || !artist) return false;
    const begin = Number(artist.begin?.slice(0, 4));
    const end = Number(artist.end?.slice(0, 4));
    if (!begin) return false;
    // Una persona suele empezar a publicar pasados los quince años.
    const start = (artist.type ?? '').toLowerCase() === 'person' ? begin + 15 : begin;
    return start <= released.to && (!end || end >= released.from);
  };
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

  return { ...intent, released, formed, focused, needsIdentity, undatedOk, fitsDate, fitsArtist, activeIn };
}

/**
 * En una búsqueda de lanzamientos, no atribuir a un estreno el año de un álbum recopilatorio.
 * Con `undatedOk` (una década), una pista sin año pasa este filtro: se juzga después por su artista.
 */
export function releaseFits(track: Track, period?: Years, undatedOk = false): boolean {
  if (!period) return true;
  if (!track.year?.match(/^\d{4}/)) return undatedOk;
  return inYears(track.year, period) && !/\b(remaster(?:ed|izado)?|greatest hits|grandes exitos)\b/.test(normalize([track.title, track.album].join(' ')));
}
