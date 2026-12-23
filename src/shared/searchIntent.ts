import { normalize } from './text';
import type { Popularity } from './types';

export interface Years {
  from: number;
  to: number;
}

export function inYears(year: string | undefined, range: Years): boolean {
  const n = Number(year?.match(/^\d{4}\b/)?.[0]);
  return n >= range.from && n <= range.to;
}

/** Un período que llega de fuera (la página o la red): dos años de verdad, o nada. */
export function cleanYears(raw: unknown): Years | undefined {
  const { from, to } = (raw ?? {}) as Partial<Years>;
  const ok = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1800 && (n as number) <= 2200;
  return ok(from) && ok(to) && from <= to ? { from, to } : undefined;
}

export const yearLabel = ({ from, to }: Years) => from === to ? String(from) : `${from}–${to}`;

const Y = '((?:19|20)\\d{2})';
const NUMBER_WORDS: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
// Períodos abiertos. El texto ya viene normalizado (sin tildes: «año» es «ano»).
const FROM_RES = [
  new RegExp(`\\b${Y} (?:en adelante|y adelante|onwards?)\\b`),
  new RegExp(`\\bfrom ${Y} on\\b`),
  new RegExp(`\\ba partir de(?:l)? (?:el )?(?:ano )?${Y}\\b`),
];
const AFTER_RES = [
  new RegExp(`\\bdespues de(?:l)? (?:el )?(?:ano )?${Y}\\b`),
  new RegExp(`\\bposterior(?:es)? a(?:l)? (?:el )?(?:ano )?${Y}\\b`),
  new RegExp(`\\bpost[- ]?${Y}\\b`),
  new RegExp(`\\bafter ${Y}\\b`),
];
const BEFORE_RES = [
  new RegExp(`\\bantes de(?:l)? (?:el )?(?:ano )?${Y}\\b`),
  new RegExp(`\\bbefore ${Y}\\b`),
  new RegExp(`\\bpre[- ]?${Y}\\b`),
];
const UNTIL_RES = [new RegExp(`\\bhasta (?:el )?(?:ano )?${Y}\\b`), new RegExp(`\\buntil ${Y}\\b`)];
const LAST_YEARS_RE = /\b(?:ultimos|last) (\d{1,2}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|two|three|four|five|six|seven|eight|nine|ten) (?:anos|years)\b/;
const RECENT_RE = /\b(?:ultimos anos|recientes?|(?:last few|recent) years)\b/;

const firstYear = (text: string, list: RegExp[]) => {
  for (const re of list) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
};

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx', 'xxi'];
const PART = '(?:(fin(?:es|al|ales)?|principios?|inicios?|comienzos?|mediados|primera mitad|segunda mitad|late|early|mid|end of|turn of)(?: (?:de|del|of))?(?: (?:el|the))? )?';
const CENTURY_RE = new RegExp(`\\b${PART}(?:siglo (${ROMAN.slice(1).reverse().join('|')}|[1-9]|1\\d|2[01])|(\\d{1,2})(?:st|nd|rd|th)[ -]century)\\b`);

export interface Century extends Years {
  /** Dónde está en la frase normalizada. */
  start: number;
  end: number;
  /** Se escribió un siglo del que no hay canciones fechadas, y con una X delante sería otro: «IX» por «XIX». */
  meant?: string;
}

/** «Fin de siglo XIX», «principios del siglo XX», «19th century»: los años que abarca. */
export function centuryIn(input: string): Century | undefined {
  const text = normalize(input);
  const m = CENTURY_RE.exec(text);
  if (!m) return;
  const roman = ROMAN.indexOf(m[2] ?? '');
  const n = roman > 0 ? roman : Number(m[2] ?? m[3]);
  if (!(n >= 1 && n <= 21)) return;
  const first = (n - 1) * 100 + 1;
  const [a, b] = !m[1] ? [0, 99]
    : /^(?:fin|late|end|turn)/.test(m[1]) ? [74, 99]
    : /^(?:princ|inic|comi|early)/.test(m[1]) ? [0, 24]
    : /^mid|^mediad/.test(m[1]) ? [35, 64]
    : m[1].startsWith('primera') ? [0, 49] : [49, 99];
  const other = roman > 0 && n < 11 ? ROMAN.indexOf(`x${m[2]}`) : -1;
  return { from: first + a, to: first + b, start: m.index, end: m.index + m[0].length, meant: other > 0 ? ROMAN[other].toUpperCase() : undefined };
}

/** La misma frase con el siglo que seguramente se quiso escribir: «siglo IX» → «siglo XIX». */
export function centuryMeant(input: string): string | undefined {
  const century = centuryIn(input);
  return century?.meant && century.to < 1100 ? input.replace(/\b(siglo\s+)[ivx]+\b/i, `$1${century.meant}`) : undefined;
}

/** Cómo se nombra un siglo: «XIX», «19th». */
export function centuryName(year: number): { roman: string; ordinal: string } {
  const n = Math.ceil(year / 100);
  return { roman: ROMAN[n]?.toUpperCase() ?? String(n), ordinal: `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}` };
}

/** Antes de esto no hay grabaciones: el año de un disco no dice de cuándo es la canción. */
export const beforeRecords = (years?: Years): boolean => Boolean(years && years.to <= 1900);

/** Fechas explícitas. Una década («años 2000», «1990s») sigue siendo una década. */
function dates(text: string, now: number): Years | undefined {
  const range = text.match(/\b((?:19|20)\d{2})\s*(?:[-–—/]|al?|hasta|y|to|and)\s*((?:19|20)\d{2})\b/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }
  const century = centuryIn(text);
  if (century) return { from: century.from, to: Math.min(century.to, now) };
  // Períodos abiertos: «2020 en adelante», «después de 2020», «antes de 2000», «últimos 5 años».
  const open = firstYear(text, FROM_RES);
  if (open !== undefined) return open <= now ? { from: open, to: now } : undefined;
  const after = firstYear(text, AFTER_RES);
  if (after !== undefined) return after + 1 <= now ? { from: after + 1, to: now } : undefined;
  const before = firstYear(text, BEFORE_RES);
  if (before !== undefined) return before > 1900 ? { from: 1900, to: before - 1 } : undefined;
  const until = firstYear(text, UNTIL_RES);
  if (until !== undefined) return until >= 1900 ? { from: 1900, to: until } : undefined;
  const last = text.match(LAST_YEARS_RE);
  if (last) {
    const n = Number(last[1]) || NUMBER_WORDS[last[1]];
    if (n >= 1 && n <= 60) return { from: now - n + 1, to: now };
  }
  if (RECENT_RE.test(text)) return { from: now - 4, to: now };
  const since = text.match(/\b(?:desde|since) (?:el (?:ano )?)?((?:19|20)\d{2})\b/);
  if (since) return Number(since[1]) <= now ? { from: Number(since[1]), to: now } : undefined;
  if (/\b(este ano|this year)\b/.test(text)) return { from: now, to: now };
  const single = text.match(/\b(?:19|20)\d{2}\b(?!['’]s)/);
  if (!single || /(?:anos|decada de(?: los)?|los) $/.test(text.slice(0, single.index))) return;
  const year = Number(single[0]);
  return { from: year, to: year };
}

/** El año de publicación no es el año en que se formó la banda ni el nacimiento de un solista. */
export function searchIntent(input: string, now = new Date().getFullYear()) {
  const text = normalize(input);
  const years = dates(text, now);
  const emerging = /\b(emergentes?|emerging|revelacion|debutantes?|nuev[oa]s? (?:bandas?|grupos?|artistas?|proyectos?)|(?:bandas?|grupos?|artistas?) nuev[oa]s?)\b/.test(text);
  const bands = /\b(bandas?(?! sonoras?| sinaloenses?)|grupos?|bands?)\b/.test(text);
  const formation = /\b(formad[ao]s?|fundad[ao]s?|formed|founded)\b/.test(text);
  // «formadas en los 80»: sin años escritos, la década (que se detecta aparte) es la de formación.
  return { released: formation ? undefined : years, formed: formation ? years : undefined, formation, emerging, bands };
}

/** En la escena emergente admitimos los cinco años previos al período de referencia. */
export function emergingYears(period?: Years): Years {
  const current = new Date().getFullYear();
  return { from: (period?.from ?? current) - 5, to: period?.to ?? current };
}

const HIDDEN_POP_RE = /\b(rar[ao]s?|rarezas?|desconocid[ao]s?|ocult[ao]s?|joyas ocultas|underground|poco conocid[ao]s?|nicho|obscure|hidden|deep cuts?|caras? b|b[- ]?sides?)\b/;
const CULT_POP_RE = /\b(de culto|culto|cult)\b/;
const KNOWN_POP_RE = /\b(clasic[ao]s?|conocid[ao]s?|exitos?|hits?|famos[ao]s?|populares?|mainstream|imperdibles?)\b/;

/**
 * La popularidad es «Cualquiera» salvo que la frase pida rarezas, música de culto o clásicos
 * (decisión del usuario, 22-12-2026).
 */
export function inferredPopularity(input: string): Popularity {
  const text = normalize(input);
  if (HIDDEN_POP_RE.test(text)) return 'hidden';
  if (CULT_POP_RE.test(text)) return 'cult';
  if (KNOWN_POP_RE.test(text)) return 'known';
  return 'any';
}
