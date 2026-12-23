import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import { genreId } from '@shared/genreTree';
import { countryByCode } from '@/data/countries';
import { identityKey, knownIdentities } from './identity';
import { matchesGenre } from './relevance';

/**
 * Qué cuenta como canción de verdad. Las búsquedas generales de YouTube traen mezclas de una hora,
 * karaokes, partituras, versiones de aficionados y música de catálogo para vídeos: nada de eso
 * responde a «qué escucho». Todo se decide con el título y el nombre del artista.
 */

export interface SongRules {
  /** Batallas y freestyle: solo si se pide rap. */
  allowFreestyle?: boolean;
  /** Versiones y tributos: solo si se piden. */
  allowCovers?: boolean;
  /** Duración pedida, en segundos: entonces una pieza de 25 minutos no es una mezcla, es lo buscado. */
  length?: { min?: number; max?: number };
}

const word = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'iu');

/** Mezclas, recopilaciones, clases, karaokes, pistas para tocar encima y reacciones. */
const NOT_A_SONG = word([
  'backing ?track|karaoke|tutorial|lesson|clase de|c[oó]mo tocar|full album|[aá]lbum completo|disco completo|megamix|mix|enganchados',
  'compilado|compilaci[oó]n|compilation|recopilaci[oó]n|grandes [eé]xitos|greatest hits|lo mejor de|top ?\\d+',
  '(?:las|los) \\d+ (?:mejores|batallas|canciones|temas)|(?:las|los) mejores (?:canciones|temas|[eé]xitos|hits|batallas|rock|cumbias|baladas)',
  'm[aá]s vistas?|m[aá]s escuchadas?|1 hora|1 hour|vol\\.? ?\\d+|bass boosted|sped up|slowed|nightcore|8d audio|sound ?check',
  'reaction|reacci[oó]n|review|rese[nñ]a|unboxing|slow ?jam remix',
  'partituras?|sheet music|tablatura|acordes|synthesia|dificultad (?:f[aá]cil|media|intermedia|dif[ií]cil|avanzada)|guitar tabs?|play ?along|drumless|minus one|sin voz|(?:pista|piano|guitarra) para (?:cantar|tocar|practicar)',
].join('|'));
/** Música de catálogo para vídeos, anuncios y bases para rapear. */
const STOCK = word([
  'royalty[- ]free|no copyright|copyright free|sin copyright|background music|stock music|m[uú]sica de fondo|music for (?:videos?|content|creators)',
  'type beat|free beat|uso libre|\\d{2,3} ?bpm|(?:base|pista|instrumental|beat) de (?:rap|trap|boom ?bap|hip ?hop)',
].join('|'));
/** Subidas de letras traducidas: la canción es otra, y suele estar en su canal oficial. */
const SUBTITLED = word([
  '(?:eng(?:lish)?|esp(?:a[nñ]ol)?|spanish) subs?|subs? (?:al |en )?(?:espa[nñ]ol|spanish|ingl[eé]s|english)|subt[ií]tulad[ao]s?|subt[ií]tulos?',
  'letra (?:traducida|en espa[nñ]ol|y traducci[oó]n)|lyrics? (?:in |en |\\/ ?)?(?:espa[nñ]ol|spanish)|traducid[ao]|traducci[oó]n|color coded|romaji',
].join('|'));
/** En los vídeos el «artista» a veces es medio título: «TUTORIAL de Silencio — Los Tipitos». */
const NOT_AN_ARTIST = word('karaoke|tutorial|partituras?|sheet music|backing ?track|c[oó]mo tocar');
const COVER = word('covers?|covered by|tributo a|tribute to|homenaje a|(?:piano|guitar|drum|bass|violin|sax) (?:cover|version)|versi[oó]n (?:piano|guitarra|karaoke)');
/** Batallas y freestyle: solo se aceptan cuando el género pedido es rap o hip hop. */
const BATTLE_OR_FREESTYLE = word('batallas?|freestyle');

/** Ruido para dormir o concentrarse: se publica como canción y no es música de nadie. */
const NOISE = word('white noise|brown noise|pink noise|ruido blanco|baby sleep|sleep sounds|sounds? for sleep(?:ing)?|nature sounds|rain sounds|sonidos? (?:de la naturaleza|para dormir|relajantes?)|binaural(?:es)?|432 ?hz');

/** «Upbeat Funky Groovy»: títulos hechos solo de adjetivos de banco de sonidos. */
const STOCK_ADJECTIVES = new Set('upbeat corporate inspiring inspirational energetic background uplifting motivational cinematic vlog advertising commercial presentation'.split(' '));
const STOCK_FILLER = new Set('and the of for a music beat beats happy fun funky funk groovy groove epic chill relaxing summer positive fashion travel sport sports event intro modern stylish cool pop rock electronic ambient lofi hip hop trap acoustic indie folk logo trailer technology business good vibes'.split(' '));
function stockTitle(title: string): boolean {
  const list = normalize(title).split(/[^a-z0-9]+/).filter(Boolean);
  return list.some((w) => STOCK_ADJECTIVES.has(w)) && list.every((w) => STOCK_ADJECTIVES.has(w) || STOCK_FILLER.has(w));
}
/** «WavebeatsMusic», «No Copyright Sounds», «Music For Videos»: bancos de sonidos, no artistas. */
const STOCK_ARTIST = /royalty|copyright|background ?music|stock ?music|music ?for ?(?:videos?|creators|content)|audiojungle|epidemic ?sound|^(?:[A-Z][a-z]+)+Music$/;

/** Descarta lo que no es una canción de un artista: queremos canciones. */
export function isSingleTrack(track: Track, rules: SongRules = {}): boolean {
  const { min = 0, max = Infinity } = rules.length ?? {};
  if (track.durationSec && (track.durationSec > (min >= 420 ? 45 * 60 : 15 * 60) || track.durationSec < (max <= 150 ? 15 : 40))) return false;
  const { title } = track;
  // Una frase entera como título es el chiste o la descripción de quien subió el vídeo.
  if (track.kind === 'video' && title.length > 100) return false;
  if (NOT_A_SONG.test(title) || STOCK.test(title) || SUBTITLED.test(title) || stockTitle(title) || NOISE.test(title) || NOISE.test(track.artist) || STOCK_ARTIST.test(track.artist) || NOT_AN_ARTIST.test(track.artist)) return false;
  if (!rules.allowCovers && COVER.test(title)) return false;
  return rules.allowFreestyle || !BATTLE_OR_FREESTYLE.test(title);
}

/** Listas que no vale la pena abrir (karaokes, música sin derechos, versiones de piano…). */
export function isUsefulList(title: string, rules: SongRules = {}): boolean {
  return !STOCK.test(title) && !SUBTITLED.test(title) && !word('karaoke|partituras?|sheet music|tutorial|instrumentales? para').test(title) && (rules.allowCovers || !COVER.test(title));
}

const SOUNDS = /^(?:guitar|vocal|letra|lyrics|synth|piano|drums|bass|bajo|bateria|violin|sax|trumpet|trompeta|flute|flauta)/;
const SUBSTITUTE = /synth|sintetiz|piano|teclado|keyboard|instrumental|acustic|acoustic|a ?cap+ella|percusion|cuerdas|strings/;
/**
 * «rock sin guitarras»: una lista de «las mejores canciones de rock» está llena de guitarras y nada lo
 * avisa. Al excluir un sonido, solo valen las listas que nombran lo que suena en su lugar.
 */
export const listFitsExclusion = (title: string, avoid: string[]): boolean => !excludesSound(avoid) || SUBSTITUTE.test(normalize(title));

/** ¿Se excluye un sonido (guitarras, voz)? Ningún catálogo lo comprueba. */
export function excludesSound(avoid: string[]): boolean {
  return avoid.some((w) => SOUNDS.test(normalize(w)));
}

/** ¿La frase pide versiones o tributos? */
export const asksForCovers = (text: string): boolean => /\b(covers?|versiones|tributos?|tribute|homenajes?)\b/.test(normalize(text));

/** Cuántas etiquetas cuentan: «metal» en octavo lugar no convierte a un grupo de rock en uno de metal. */
const MAIN_TAGS = 3;

/** «Música chilena sin cumbia»: el estilo de la canción, o lo principal de su artista, es uno de los que no se quieren. */
function ofStyle(track: Track, words: string[]): boolean {
  const styles = words.filter((w) => genreId(normalize(w)));
  if (!styles.length) return false;
  if (track.style && matchesGenre([track.style], styles)) return true;
  const known = knownIdentities([track.artist]).get(identityKey(track.artist));
  // Con varios artistas del mismo nombre no se sabe de cuál son las etiquetas.
  return known?.length === 1 && matchesGenre((known[0].tags ?? []).slice(0, MAIN_TAGS), styles);
}

/** Fuera las pistas que nombran lo que no se quiere en su título, o cuyo estilo conocido es ese. */
export function avoids(track: Track, words: string[]): boolean {
  if (!words.length) return false;
  const hay = ` ${normalize(`${track.title} ${track.artist}`)} `;
  return ofStyle(track, words) || words.some((w) => {
    const n = normalize(w);
    return n.length > 2 && new RegExp(`(?<![a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:e?s)?(?![a-z0-9])`).test(hay);
  });
}

const CHANNEL_WORDS = /(^|\s)(music|musica|musik|cancion|canciones|records|discos|tv|radio|mix|hits|tributo|tribute|channel|canal|playlist|compilado|compilacion|recopilacion|batalla|batallas|karaoke|lyrics|letras|clasicos|exitos|oldies|folclore|folklore|various artists|varios artistas)(\s|$)/;
const CHANNEL_PHRASES = /\b(pasion (?:(?:rocker|cumbier|salser|metaler)[ao]s?|punk|tropical|musical)|lo mejor de(?:l| la| los| las)?|top ?\d+)\b/;
const CAPS_CHANNEL_WORDS = /(DELAS|DELOS|DELA|BATALLA|MUSICA|CUMBIA|PLAYLIST|CHANNEL|CANAL|RECORDS|EXITOS|COMPILAD|FREESTYLE)/;

/** ¿El «artista» parece un canal o una recopilación (nombre de género, de país o genérico)? */
export function looksLikeChannel(artist: string, countries: string[] = []): boolean {
  // «Post-Punk • Coldwave • Darkwave», «Cumbia | Éxitos»: listas de géneros, no nombres.
  if (/\s[•|·]\s|\s\/\s/.test(artist)) return true;
  const raw = artist.trim();
  // Canales con varias palabras pegadas en mayúsculas («CENTRALDELASBATALLAS»).
  if (/^[A-Z0-9_]{12,}$/.test(raw) && CAPS_CHANNEL_WORDS.test(raw)) return true;
  const name = normalize(raw);
  if (CHANNEL_WORDS.test(name) || CHANNEL_PHRASES.test(name)) return true;
  const words = name.split(/\s+/);
  // Un gentilicio solo delata un canal en nombres breves («Cumbias Chilenas», «Huaynos Peruanos»),
  // no en nombres de bandas largas («Cámara Chilena de la Destrucción»).
  if (words.length > 3) return false;
  return countries.some((code) => {
    const country = normalize(countryByCode(code)?.name ?? '');
    if (country.length < 4 || country.includes(' ')) return false;
    const stem = country.slice(0, Math.max(4, country.length - 1));
    // Gentilicios: «chilena», «peruanos», «mexicano»… (el nombre del país solo, como «Perú Negro», no cuenta).
    return words.some((w) => w.startsWith(stem) && w.length > country.length);
  });
}

/** Música de odio: Atlas no la recomienda, aunque alguien la titule «antisistema» o «patriota». */
const HATE_TAGS = /\b(?:rock against communism|rac|nsbm|national socialist black metal|white power|nazi punk|neo ?nazi|hatecore)\b/;
// Solo nombres que no comparte ningún artista ajeno a eso.
const HATE_ACTS = new Set(['skrewdriver', 'whitelaw', 'landser', 'stahlgewitter', 'ultima frontiera', 'zetazeroalfa', 'estirpe imperial', 'division 250', 'batallon de castigo', 'brutal attack', 'bound for glory', 'rahowa', 'prussian blue', 'konkwista 88', 'kolovrat', 'lunikoff verschworung', 'definite hate', 'max resist', 'blue eyed devils']);
/** Títulos que celebran matar a alguien por lo que es o piensa. «Free helicopter» es el lema de los vuelos de la muerte. */
const HATE_TITLES = /\bfree helicopter (?:rides?|tours?)\b|\b(?:cazar|cazando|matar|maten|muerte|muerte a)(?: a)?(?: un| una| los| las| al)? (?:comunistas?|rojos|zurdos?|judios?|negros|moros|inmigrantes?|gitanos|maricones)\b|\bpinochet(?:ito)? (?:heroe|salvador|gracias)\b/;
export function isHateMusic(artist: string, tags: string[] = [], title = ''): boolean {
  if (title && HATE_TITLES.test(normalize(title).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/ s\b/g, 's'))) return true;
  const name = normalize(artist.split(',')[0]).trim();
  return tags.some((t) => HATE_TAGS.test(normalize(t))) || HATE_ACTS.has(name);
}

const squash = (s: string) => normalize(s).replace(/^(?:los|las|el|la|the)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
/** ¿Firma la canción alguien que se pidió no oír? «Ska-P» y «ska p» son lo mismo, y cuenta cualquiera de los que firman. */
export function isExcluded(artist: string, names: string[]): boolean {
  if (!names.length) return false;
  const out = new Set(names.map(squash).filter(Boolean));
  return out.has(squash(artist)) || artist.split(/,|&|\+|\/|\s+(?:y|e|and|with|con|feat\.?|ft\.?|x|vs\.?)\s+/i).some((a) => out.has(squash(a)));
}
/** ¿El nombre de una escena, una lista o una etiqueta lleva algo que no se quiere? «Anarcopunk» también es punk. */
export const mentionsAny = (text: string, words: string[]): boolean => words.some((w) => normalize(w).length > 3 && normalize(text).includes(normalize(w)));
