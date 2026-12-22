import type { ArtistIdentity } from './types';
import { normalize } from './text';

/**
 * Estilos con fecha de nacimiento clara: nadie pudo hacerlos mucho antes.
 * Los catálogos se equivocan a veces (Wikidata asigna «new wave» a Antonio Prieto, nacido en 1926,
 * confundiendo la Nueva Ola chilena de los 60 con el new wave de los 80). Sin esta comprobación,
 * esa etiqueta lo hacía pasar por artista de post-punk chileno.
 */
const ORIGINS: Array<[RegExp, number]> = [
  [/\b(post ?punk|coldwave|darkwave|gothic rock|goth rock|no wave|new wave|synth ?pop|minimal wave|new romantic)\b/, 1977],
  [/\bpunk\b/, 1975],
  [/\b(hip ?hop|rap)\b/, 1977],
  [/\b(techno|house|acid house|jungle|drum and bass|trance|electro ?clash)\b/, 1984],
  [/\b(shoegaze|dream pop|grunge|britpop|post ?rock|math rock|emo)\b/, 1985],
  [/\b(reggaeton|dembow)\b/, 1990],
  [/\b(trap|drill|grime|dubstep)\b/, 1995],
];

const words = (tag: string) => ' ' + normalize(tag).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

/** Año en que nació el estilo (undefined si no tiene una fecha clara). */
export function genreOrigin(tag: string): number | undefined {
  const text = words(tag);
  for (const [pattern, year] of ORIGINS) if (pattern.test(text)) return year;
  return undefined;
}

/**
 * ¿Es imposible que este artista haga ese estilo? Una persona nacida más de 40 años antes de que
 * existiera, un grupo formado más de 15 años antes, o cualquiera que murió o se separó antes.
 */
export function eraConflict(identity: Pick<ArtistIdentity, 'type' | 'begin' | 'end'>, tag: string): boolean {
  const origin = genreOrigin(tag);
  if (!origin) return false;
  const end = Number(identity.end?.slice(0, 4)) || undefined;
  if (end && end < origin) return true;
  const begin = Number(identity.begin?.slice(0, 4)) || undefined;
  if (!begin) return false;
  return identity.type?.toLowerCase() === 'group' ? begin < origin - 15 : begin < origin - 40;
}

/** Las etiquetas de estilo del artista que su época hace posibles. */
export function plausibleTags(identity: Pick<ArtistIdentity, 'type' | 'begin' | 'end' | 'tags'>): string[] {
  return identity.tags.filter((tag) => !eraConflict(identity, tag));
}
