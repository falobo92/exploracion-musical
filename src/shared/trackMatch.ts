import { artistLookupKey } from './musicbrainz';
import { cleanTitle, normalize, splitArtistTitle } from './text';
import type { Track } from './types';

/** Mantiene palabras cortas y alfabetos no latinos. «Fe» no equivale a «Fe en ti». */
export function titleKey(title: string): string {
  return normalize(cleanTitle(title))
    // «Canción (con Mon Laferte)», «Tema [with X]», «Tema (part. Y)»: el invitado no es parte del título.
    .replace(/\s*[([](?:con|with|part\.?|participacion de)\s+[^)\]]*[)\]]/gi, '')
    // «Night Fever (From "Saturday Night Fever" Soundtrack)»: de dónde viene tampoco.
    .replace(/\s*[([](?:from|de la (?:pelicula|serie|teleserie|telenovela)|tema de la (?:pelicula|serie))\s+[^)\]]*[)\]]/gi, '')
    .replace(/(?:\s+|\s*[([])(?:feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Separadores de créditos compartidos: «Bad Bunny & J Balvin», «Los Jaivas, Congreso», «A x B». */
const CREDIT = /\s*,\s*|\s+(?:&|y|x|con|with|vs\.?|feat\.?|ft\.?|featuring|\+)\s+/i;

/** Clave sin espacios ni «The» delante: «Los Bunkers» = «LosBunkers», «The Beatles» = «Beatles». */
const squash = (name: string) => artistLookupKey(name).replace(/^the /, '').replace(/\s+/g, '');
const credited = (name: string) => name.split(CREDIT).map(squash).filter(Boolean);

export function sameArtist(wanted: string, actual: string): boolean {
  const key = squash(wanted);
  if (!key) return false;
  if (key === squash(actual)) return true;
  const theirs = credited(actual);
  // El artista buscado es uno de los acreditados («J Balvin» en «Bad Bunny & J Balvin»).
  if (theirs.includes(squash(wanted.split(/\s(?:feat\.?|ft\.?|featuring)\s/i)[0] ?? wanted).replace(/,/g, ''))) return true;
  // La misma colaboración escrita de otra forma («A & B» y «A, B»).
  const ours = credited(wanted);
  return ours.length > 1 && ours.length === theirs.length && ours.every((part) => theirs.includes(part));
}

/**
 * ¿La canción es suya y no solo una colaboración? «Bebeshito, Dj Honda» no es de Dj Honda: con una
 * lista de artistas de un país, su invitado traería la música del otro.
 */
export function leadArtist(wanted: string, actual: string): boolean {
  if (!sameArtist(wanted, actual)) return false;
  const whole = squash(actual);
  const lead = credited(actual)[0];
  return squash(wanted) === whole || credited(wanted).includes(lead ?? whole);
}

/** Coletillas que no cambian de canción: en vivo, remasterizada, versión acústica… */
const VARIANT = / (?:live|en vivo|(?:\d{4} )?(?:digital )?remaster(?:ed|izado)?(?: version)?|digital|version en vivo|official video|official audio|video oficial|acustic[ao]|version acustica|acoustic(?: version)?|unplugged)(?: \d{4})?$/;
export const songKey = (title: string): string => titleKey(title).replace(VARIANT, '');

/** No compensa un artista equivocado con un título exacto, ni al revés. */
export function bestRecording(results: Track[], artist: string, title: string): Track | null {
  const wanted = titleKey(title);
  if (!wanted) return null;
  let best: Track | null = null;
  let highest = 0;
  for (const candidate of results) {
    const split = candidate.kind === 'video' ? splitArtistTitle(candidate.title) : undefined;
    const embedded = split?.artist && sameArtist(artist, split.artist);
    if (!embedded && !sameArtist(artist, candidate.artist)) continue;
    const actual = titleKey(embedded && split ? split.title : candidate.title);
    // «3AM» y «3 AM» son el mismo título.
    const glued = (s: string) => s.replace(/ /g, '');
    const exact = glued(actual) === glued(wanted);
    if (!exact && glued(actual.replace(VARIANT, '')) !== glued(wanted)) continue;
    const score = (exact ? 3 : 1) + (candidate.kind === 'song' ? 1 : 0);
    if (score > highest) {
      best = candidate;
      highest = score;
    }
  }
  return best;
}

export function spotifyTrackQuery(artist: string, title: string): string {
  return `track:"${cleanTitle(title).replace(/"/g, '')}" artist:"${artist.split(',')[0].replace(/"/g, '')}"`;
}
