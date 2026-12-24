import type { ArtistIdentity, Track } from '@shared/types';
import { emergingYears, inYears, searchIntent, type Years } from '@shared/searchIntent';
import { isCollection, isRemaster, normalize } from '@shared/text';
import { sameArtist } from '@shared/trackMatch';
import { plausibleTags } from '@shared/genreEra';
import type { Interpretation } from './interpret';
import type { ScenePlan } from './sceneIntent';
import { genresOf } from './identity';

const words = (s: string) => ' ' + normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

/**
 * Una etiqueta de subgénero como «indie rock» también acredita «rock», pero «post-punk» no es
 * punk ni «proto-metal» es metal. El rock es la excepción: es el tronco de todos ellos.
 */
export function tagMatches(tag: string, genre: string): boolean {
  const text = words(tag);
  const wanted = words(genre);
  if (wanted === ' rock ') return text.includes(wanted) || /\b(post ?punk|shoegaze|grunge|rockabilly|emo|alt rock)\b/.test(text);
  return text.includes(wanted) && !/ (?:post|proto|pre|anti) $/.test(text.slice(0, text.indexOf(wanted) + 1));
}
export function matchesGenre(tags: string[], genres: string[]): boolean {
  return genres.some((genre) => tags.some((tag) => tagMatches(tag, genre)));
}

/**
 * Cuánto define ese género al artista (0 a 1). Las etiquetas llegan de más a menos votadas: «hip hop»
 * en primer lugar no vale lo mismo que en quinto, detrás de «j-pop», «dance-pop» y «k-pop».
 */
export function genreStrength(tags: string[], genres: string[]): number {
  if (!genres.length || !tags.length) return 0;
  const hits = tags.map((tag, i) => (genres.some((g) => tagMatches(tag, g)) ? Math.max(0.3, 1 - i * 0.18) : 0));
  return Math.max(...hits) * (0.65 + 0.35 * (hits.filter(Boolean).length / tags.length));
}

/** Igual, pero de «cumbia psicodélica» vale más quien hace las dos cosas que quien solo hace cumbia. */
export function genreFit(tags: string[], genres: string[]): number {
  const covered = genres.filter((g) => tags.some((tag) => tagMatches(tag, g))).length;
  return genreStrength(tags, genres) * (0.6 + (0.4 * covered) / Math.max(1, genres.length));
}

/** ¿Pudo grabar en el período? Exige pruebas: una fecha de inicio (o de nacimiento) anterior a su final. */
export function activeDuring(artist: Pick<ArtistIdentity, 'type' | 'begin' | 'end'> | undefined, years: Years | undefined): boolean {
  if (!years || !artist) return false;
  const begin = Number(artist.begin?.slice(0, 4));
  const end = Number(artist.end?.slice(0, 4));
  if (!begin) return false;
  // Una persona suele empezar a publicar pasados los quince años.
  const start = (artist.type ?? '').toLowerCase() === 'person' ? begin + 15 : begin;
  return start <= years.to && (!end || end >= years.from);
}

/**
 * ¿Solo pudo grabar entonces? Quien sigue en activo pudo hacerlo ayer, y quien empezó cuarenta años antes, entonces: sin
 * fecha en la canción, estar activo en 1970 no dice que sea de 1970. Vale una carrera que cae alrededor del tramo.
 */
export function onlyDuring(artist: Pick<ArtistIdentity, 'type' | 'begin' | 'end'> | undefined, years: Years): boolean {
  if (!artist || !activeDuring(artist, years)) return false;
  const start = Number(artist.begin?.slice(0, 4)) + ((artist.type ?? '').toLowerCase() === 'person' ? 15 : 0);
  const end = Number(artist.end?.slice(0, 4));
  return Boolean(end) && end <= years.to + 15 && start >= years.from - 20;
}

/** Mismas condiciones para la IA, las listas y los catálogos, incluidos los resultados parciales. */
export function relevance(text: string, decade: string, interp: Interpretation | null, scene?: ScenePlan | null) {
  const intent = interp?.intent ?? searchIntent(text);
  const genres = scene?.genres ?? interp?.genres ?? [];
  const selected = Number(decade || interp?.decade);
  const decadeYears = selected ? { from: selected, to: selected + 9 } : undefined;
  const formation = intent.formed || ('formation' in intent && intent.formation);
  const released = scene?.released ?? intent.released ?? (formation ? undefined : decadeYears);
  /**
   * Una década («de los 70», el filtro «Años 80») no es una fecha exacta: YouTube Music casi nunca
   * informa el año en sus resultados. Una pista sin año puede entrar si su artista estaba en
   * actividad en esa década (lo dice MusicBrainz). Con años escritos («entre 2024 y 2026»), no.
   */
  const undatedOk = Boolean(released) && !intent.released;
  const recent = intent.emerging ? emergingYears(released ?? intent.formed) : undefined;
  const formed = scene?.formed ?? intent.formed ?? (formation ? decadeYears : undefined) ?? recent;
  const focused = Boolean(formed || released);
  const needsIdentity = Boolean(formed || intent.bands || (focused && genres.length) || undatedOk);
  const fitsDate = (year?: string) => !released || inYears(year, released);
  const activeIn = (artist: ArtistIdentity | undefined) => activeDuring(artist, released);
  const fitsArtist = (artist: ArtistIdentity | undefined, pick = false, debut?: string) => {
    const type = artist?.type?.toLowerCase();
    if (intent.bands && (type ? type !== 'group' : !pick)) return false;
    // MusicBrainz registra la fecha de nacimiento para personas. Nunca la uses como debut.
    const began = type === 'group' ? artist?.begin : undefined;
    if (formed && !inYears(began || debut, formed)) return false;
    if (released && began && Number(began.slice(0, 4)) > released.to) return false;
    if (released && artist?.end && Number(artist.end.slice(0, 4)) < released.from) return false;
    if (genres.length && artist && !matchesGenre(plausibleTags(artist), genres) && genresOf(artist).length) return false;
    if (focused && genres.length && !pick && !matchesGenre(artist ? plausibleTags(artist) : [], genres)) return false;
    return true;
  };

  return { ...intent, released, formed, focused, needsIdentity, undatedOk, fitsDate, fitsArtist, activeIn };
}

/** «イッサイガッサイ ～2019 Ver.～» o «(Live at…, 2024)» en una búsqueda de los 90. Una remasterización no cuenta. */
function titleContradicts(title: string, period: Years): boolean {
  if (/remaster|reissue|reedici[oó]n/i.test(title)) return false;
  const [, ...marked] = title.split(/[([～~]|\s[-–—]\s/);
  const years = marked.flatMap((part) => part.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? []);
  return years.length > 0 && !years.some((y) => inYears(y, period));
}

/**
 * En una búsqueda de lanzamientos, no atribuir a un estreno el año de un álbum recopilatorio.
 * Con `undatedOk` (una década), una pista sin año pasa este filtro: se juzga después por su artista.
 */
export function releaseFits(track: Track, period?: Years, undatedOk = false): boolean {
  if (!period) return true;
  if (titleContradicts(track.title, period)) return false;
  if (!track.year?.match(/^\d{4}/)) return undatedOk;
  return inYears(track.year, period) && !isRemaster(track.title) && !isCollection(track.album ?? '');
}

/**
 * ¿La frase resultó ser el nombre de un artista? «Daft Punk» lleva un género dentro, pero lo que
 * llega son sus canciones: la nota debe hablar del artista y no del punk.
 */
export function searchedArtist(text: string, tracks: Track[]): string | undefined {
  const wanted = normalize(text);
  if (!wanted) return undefined;
  const own = tracks.filter((t) => sameArtist(text, t.artist.split(',')[0]) && normalize(t.artist.split(',')[0]) === wanted);
  return own.length >= 3 && own.length * 2 > tracks.length ? own[0].artist.split(',')[0].trim() : undefined;
}
