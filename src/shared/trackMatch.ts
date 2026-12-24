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

const LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', є: 'ye', ґ: 'g',
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};
/** «Кино» y «Kino» son el mismo grupo: cada catálogo lo escribe con su alfabeto. */
const latin = (text: string) => text.replace(/[а-яіїєґα-ως]/g, (c) => LATIN[c] ?? c);

/** Clave sin espacios ni «The» delante: «Los Bunkers» = «LosBunkers», «The Beatles» = «Beatles». */
const squash = (name: string) => latin(artistLookupKey(name)).replace(/^the /, '').replace(/\s+/g, '');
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

/** Cuánto se parecen dos nombres por sus pares de letras: «Mahmoud Ahmed» y «Mahmud Ahmed», 0,9; dos artistas, casi nada. */
function likeness(a: string, b: string): number {
  const pairs = (s: string) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
  const [mine, theirs] = [pairs(a), pairs(b)];
  if (!mine.length || !theirs.length) return 0;
  const left = [...theirs];
  const shared = mine.filter((p) => {
    const at = left.indexOf(p);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  }).length;
  return (2 * shared) / (mine.length + theirs.length);
}
/** Quedan letras de un alfabeto que no sabemos pasar al nuestro: japonés, árabe, amárico. */
const foreign = (name: string) => /[^\u0000-\u024f]/.test(squash(name));

/**
 * El artista está escrito de otra forma, pero la grabación es la misma: título exacto y la misma duración. Con un nombre
 * en común («Viktor Tsoi & Kino», «Кино») bastan tres segundos de margen. Sin ninguno, uno, y los nombres han de
 * parecerse o venir en otro alfabeto: «Summertime» dura lo mismo en la voz de muchas.
 */
function sameRecording(artist: string, wantedTitle: string, seconds: number, candidate: Track): boolean {
  if (!candidate.durationSec || candidate.kind !== 'song' || titleKey(candidate.title) !== wantedTitle) return false;
  const apart = Math.abs(candidate.durationSec - seconds);
  const [mine, theirs] = [credited(artist), credited(candidate.artist)];
  if (mine.some((name) => theirs.includes(name))) return apart <= 3;
  if (apart > 1) return false;
  if (foreign(artist) !== foreign(candidate.artist)) return wantedTitle.replace(/ /g, '').length >= 8;
  return mine.some((a) => theirs.some((b) => likeness(a, b) >= 0.65));
}

/** La misma grabación bajo otro nombre. Solo cuando `bestRecording` no encontró la del artista en ninguna parte. */
export function twinRecording(results: Track[], artist: string, title: string, seconds: number | undefined): Track | null {
  const wanted = titleKey(title);
  if (!wanted || !seconds) return null;
  return results.find((t) => sameRecording(artist, wanted, seconds, t)) ?? null;
}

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
