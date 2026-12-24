import type { AtlasBridge } from '@shared/bridge';
import { cached } from './cache';

/**
 * Efemérides de un año, del mundo o de un país, sacadas de los artículos «1968» o «Chile en 1968» de Wikipedia en
 * español. Son frases suyas, sin reescribir: la IA no interviene.
 */
export interface Fact {
  year: number;
  text: string;
  /** El artículo de donde sale. */
  url: string;
  source: string;
}

const DAY = 86_400_000;
const PATIENCE = 15_000;
const MAX_FACTS = 6;
const CULTURAL = /m[uú]sic|canci[oó]n|concierto|festival|disco\b|banda|[oó]pera|cine\b|pel[ií]cula|novela|libro|poe|teatro|pintor|museo|premio nobel|televisi[oó]n|radio\b/i;
/** Plantillas que no llevan texto de la frase: quitarlas no deja huecos. Cualquier otra, sí, y la frase se descarta. */
const SILENT = /\{\{\s*(harv\w*|sfn\w*|bandera\w*|cita\w*|esd|esnd|citarequerida|cita requerida|AP|VT)\b[^{}]*\}\}/gi;
const DATE_ONLY = /^\d{1,2}( (al|y) \d{1,2})? de \p{L}+( (al|a) \d{1,2} de \p{L}+)?:?$/u;

/** Una línea de wikitexto, en limpio. Vacía si no se puede limpiar sin perder sentido. */
export function cleanWikitext(line: string): string {
  let text = line
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>.*?<\/ref>/gi, '')
    .replace(/<ref[^>]*>.*$/i, '')
    .replace(SILENT, '')
    .replace(/\[\[(?:Archivo|File|Imagen):(?:[^[\]]|\[\[[^[\]]*\]\])*\]\]/gi, '')
    .replace(/\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/[^\s\]]+\s+([^\]]*)\]/g, '$1')
    .replace(/\[https?:\/\/[^\]]*\]/g, '');
  if (/\{\{|\}\}|\[\[|\]\]|\{\|/.test(text)) return '';
  text = text
    .replace(/'{2,}/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;|&mdash;/g, '–')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim();
  return text;
}

interface Line {
  section: string;
  text: string;
}

/** Las frases con sentido de un artículo de año, cada una con su sección. */
export function factLines(wikitext: string): Line[] {
  const out: Line[] = [];
  let section = '';
  let sub = '';
  let date = '';
  // Las referencias de varias líneas y los comentarios se quitan antes de partir.
  const body = wikitext.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>/]*>[\s\S]*?<\/ref>/gi, '');
  for (const raw of body.split('\n')) {
    const heading = /^(={2,})\s*(.*?)\s*\1\s*$/.exec(raw);
    if (heading) {
      if (heading[1] === '==') { section = heading[2]; sub = ''; } else sub = heading[2];
      date = '';
      continue;
    }
    const item = /^(\*+)\s*(.*)$/.exec(raw);
    if (!item) continue;
    // Las listas de discos y lanzamientos no cuentan qué pasó.
    if (/álbum|lanzamiento|sencillo|nacimiento|fallecimiento/i.test(sub) || /^[^:]{1,80}:\s*''/.test(item[2])) continue;
    let text = cleanWikitext(item[2]);
    if (item[1].length === 1) date = DATE_ONLY.test(text) ? text.replace(/:$/, '') : '';
    else if (date && text) text = `${date}: ${text}`;
    else continue;
    if (text.length < 35 || text.length > 230 || text.split(' ').length < 6 || /[:,;]$/.test(text)) continue;
    text = text.charAt(0).toUpperCase() + text.slice(1);
    out.push({ section, text: /[.!?»)"]$/.test(text) ? text : `${text}.` });
  }
  return out;
}

/** De una lista en orden, unas cuantas repartidas: que no sean todas de enero. */
function spread<T>(list: readonly T[], count: number): T[] {
  if (list.length <= count) return [...list];
  return Array.from({ length: Math.max(0, count) }, (_, i) => list[Math.floor((i + 0.5) * (list.length / count))]);
}

/** Cine y televisión quedan fuera: son listas de estrenos y premios que sueltas no se entienden. Primero la música, luego la cultura y, para completar, lo demás que pasó. */
export function pickFacts(wikitext: string, count = MAX_FACTS): string[] {
  const lines = factLines(wikitext);
  const music = lines.filter((l) => /^m[uú]sica/i.test(l.section));
  const events = lines.filter((l) => /^(acontecimientos|pol[ií]tica|hechos|sucesos)/i.test(l.section));
  const culture = [...lines.filter((l) => /^(arte|literatura|cultura)/i.test(l.section)), ...events.filter((l) => CULTURAL.test(l.text))];
  const out = spread(music, Math.ceil(count / 2)).map((l) => l.text);
  const add = (list: Line[], max: number) => {
    const fresh = list.map((l) => l.text).filter((t) => !out.includes(t));
    out.push(...spread(fresh, max));
  };
  add(culture, Math.min(2, count - out.length));
  add(events, count - out.length);
  add([...music, ...culture], count - out.length);
  return out.slice(0, count);
}

const within = <T>(task: Promise<T>, ms: number): Promise<T> => Promise.race([task, new Promise<never>((_, fail) => setTimeout(fail, ms, new Error('Wikipedia tardó demasiado.')))]);

/** `country`: el nombre en español, como se titulan sus artículos. Sin él, el mundo. */
async function factsOfYear(bridge: AtlasBridge, year: number, country?: string): Promise<Fact[]> {
  const title = country ? `${country} en ${year}` : String(year);
  return cached(JSON.stringify(['almanac.v1', title]), 30 * DAY, async () => {
    const [doc] = await within(bridge.knowledge.pages!({ lang: 'es', titles: [title], text: true }), PATIENCE);
    return doc?.text ? pickFacts(doc.text).map((text): Fact => ({ year, text, url: doc.url, source: doc.title.replace(/^Anexo:/, '') })) : [];
  }, (facts) => facts.length > 0);
}

/** De un año, hasta seis; de un rango, unas pocas de su principio, su mitad y su final. */
export async function factsOf(bridge: AtlasBridge, { from, to }: { from: number; to: number }, country?: string): Promise<Fact[]> {
  if (!bridge.knowledge.pages) return [];
  const years = [...new Set([from, Math.round((from + to) / 2), to])];
  const all = await Promise.allSettled(years.map((year) => factsOfYear(bridge, year, country)));
  const found = all.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  // Si nada contestó es un fallo, no una falta de datos.
  if (!found.length) throw new Error('Wikipedia no respondió.');
  const each = Math.floor(MAX_FACTS / years.length);
  return found.flatMap((facts) => facts.slice(0, years.length === 1 ? MAX_FACTS : each));
}
