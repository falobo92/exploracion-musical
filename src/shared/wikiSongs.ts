import { normalize } from './text';

/** Lee un artículo de Wikipedia: qué es, en qué categorías está y qué canciones nombra. Sin adivinar nada. */

export interface SongMention {
  title: string;
  artist: string;
  /** No está claro cuál es el título y cuál el artista: lo decide la grabación que exista. */
  either?: boolean;
  /** El nombre es de quien la escribió, no de quien la canta. */
  writer?: boolean;
  section: string;
  /** La línea o frase donde aparece, sin formato. */
  quote: string;
}

export type DocKind = 'song' | 'album' | 'artist' | 'other';

/* ───────── Texto sin formato ───────── */

/** Quita lo que no es texto del artículo: comentarios, referencias, archivos. */
export function stripMarkup(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>/]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\[\[(?:archivo|file|image|imagen|ficheiro|fichier|datei)\s*:(?:[^[\]]|\[\[[^\]]*\]\])*\]\]/gi, '')
    .replace(/<br\s*\/?>/gi, ' • ')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"');
}

/** Enlaces y plantillas sueltas a texto; deja las comillas. */
export function plainText(text: string): string {
  let out = stripMarkup(text);
  for (let i = 0; i < 4 && /\{\{[^{}]*\}\}/.test(out); i++) {
    // «{{lang|en|Rain}}», «{{nihongo|Título|…}}»: queda el texto; lo demás son avisos y citas.
    out = out.replace(/\{\{([^{}]*)\}\}/g, (_, body: string) => {
      const [name, ...args] = body.split('|');
      if (/^\s*lang\b/i.test(name)) return args.at(-1) ?? '';
      return /^\s*nihongo/i.test(name) ? args[0] ?? '' : '';
    });
  }
  return out
    .replace(/\[\[(?:categor[ií]a|category|categoria)\s*:[^\]]*\]\]/gi, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, '$1')
    .replace(/\[?https?:\/\/[^\s\]]+\]?/g, '')
    .replace(/'{2,}/g, '')
    .replace(/ • /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function categoriesOf(text: string): string[] {
  return [...stripMarkup(text).matchAll(/\[\[\s*(?:categor[ií]a|category|categoria)\s*:\s*([^\]|]+)/gi)].map((m) => m[1].replace(/_/g, ' ').trim());
}

/** Los campos de una ficha («Ficha de álbum», «Infobox song»). */
function fieldsOf(text: string, name: RegExp): Array<{ head: string; fields: Record<string, string> }> {
  const out: Array<{ head: string; fields: Record<string, string> }> = [];
  for (let at = text.indexOf('{{'); at >= 0; at = text.indexOf('{{', at + 2)) {
    const head = text.slice(at + 2, at + 80).split(/[|\n}]/)[0].trim();
    if (!name.test(head)) continue;
    const parts: string[] = [];
    let part = '';
    let depth = 0;
    let i = at + 2;
    for (; i < text.length; i++) {
      const two = text.slice(i, i + 2);
      if (two === '}}' && depth === 0) break;
      if (two === '{{' || two === '[[') { depth++; part += two; i++; continue; }
      if (two === '}}' || two === ']]') { depth--; part += two; i++; continue; }
      if (text[i] === '|' && depth === 0) { parts.push(part); part = ''; } else part += text[i];
    }
    parts.push(part);
    const fields: Record<string, string> = {};
    for (const p of parts.slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) fields[normalize(p.slice(0, eq)).replace(/[ _]/g, '')] = p.slice(eq + 1).trim();
    }
    out.push({ head: normalize(head), fields });
  }
  return out;
}

const INFOBOX = /^(?:ficha|infobox|info\/|infocaixa)/i;
const SONG_CATEGORY = /^(?:canciones|sencillos|himnos|villancicos|boleros|tangos|cuecas|songs|singles|canções|\d{4} songs|\d{4} singles)\b|\bsongs$|\bsingles$/i;
const ARTIST_CATEGORY = /^(?:grupos|bandas|cantantes|cantautor|m[uú]sicos|raperos|d[uú]os|tr[ií]os|compositor|orquestas|cantores)|(?:musical groups|singers|musicians|rappers|songwriters|composers|bands|duos)\b/i;
const ALBUM_CATEGORY = /^(?:[aá]lbumes|bandas sonoras|[aá]lbuns)|\b(?:albums|soundtracks)\b/i;

export interface Doc {
  title: string;
  /** El título sin «(película de 2003)». */
  name: string;
  kind: DocKind;
  categories: string[];
  description: string;
  /** Las primeras frases, donde el artículo dice qué es. */
  lead: string;
  /** De quién es el disco o la canción, según su ficha. */
  artist: string;
  text: string;
}

const HEADING = /^(={2,6})\s*(.+?)\s*\1\s*$/;

/** Lo que va antes de la primera sección, sin la ficha. */
function leadOf(clean: string): string {
  const first = clean.split(/^==/m)[0];
  // Las fichas pueden llevar llaves anidadas: se quitan de dentro hacia fuera.
  let out = first;
  for (let i = 0; i < 8 && /\{\{[^{}]*\}\}/.test(out); i++) out = out.replace(/\{\{(?!\s*lang)[^{}]*\}\}/gi, '').replace(/\{\{\s*lang[^{}]*\|([^{}|]*)\}\}/gi, '$1');
  return plainText(out.replace(/^\s*[{|!}].*$/gm, '')).replace(/\s*\n+\s*/g, ' ').trim().slice(0, 1800);
}

export function readDoc(title: string, text: string, description = ''): Doc {
  const clean = stripMarkup(text);
  const categories = categoriesOf(text);
  const boxes = fieldsOf(clean, INFOBOX);
  const box = boxes[0];
  const head = box?.head ?? '';
  const says = normalize(description);
  const name = title.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const kind: DocKind =
    /\b(cancion|sencillo|song|single|musica individual)\b/.test(head) ? 'song'
    : /\b(album|disco)\b/.test(head) ? 'album'
    : /\b(artista musical|musical artist|musica\/artista)\b/.test(head) ? 'artist'
    // La ficha es de otra cosa (una película con su banda sonora): las categorías no la cambian.
    : head && !/\b(persona|person|biografia)\b/.test(head) ? 'other'
    : /^(?:cancion|sencillo|himno|song|single)\b|\bsong\b/.test(says) || categories.some((c) => SONG_CATEGORY.test(c)) ? 'song'
    : /^album\b|\balbum\b/.test(says) || categories.some((c) => ALBUM_CATEGORY.test(c)) ? 'album'
    : /^(?:grupo|banda|cantante|cantautor|musico|rapero|duo)\b|\b(?:band|singer|musician|rapper)\b/.test(says) || categories.some((c) => ARTIST_CATEGORY.test(c)) ? 'artist'
    : 'other';
  const owner = box?.fields.artista ?? box?.fields.artist ?? box?.fields.interprete ?? box?.fields.cantante ?? '';
  return { title, name, kind, categories, description, lead: leadOf(clean), artist: firstName(owner), text: clean };
}

const NOBODY = /^(?:varios|varios artistas|various|various artists|anonimo|desconocido|unknown|instrumental|n a|tradicional|traditional)$/;
/** El primer nombre de un campo; vacío si son varios artistas o nadie. */
function firstName(raw: string): string {
  const name = plainText(raw.split('•').find((p) => plainText(p)) ?? '').split(/\n|;|\s\/\s/)[0].replace(/^[*#\s]+/, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return NOBODY.test(normalize(name)) || name.length > 80 ? '' : name;
}

/* ───────── Canciones ───────── */

/** Una sección que dice qué música suena. «Canciones» sí; «Premios» o «Reparto», no. */
const MUSIC_HEADING = /\b(banda sonora|bandas sonoras|musica|musical|cancion(?:es)?|temas?|soundtrack|track ?list(?:ing)?|songs?|music|trilha sonora|cancoes|score|lista de temas|temas musicales)\b/;
const NOT_LIST = /\b(videos?|recepcion|critica|premios?|reception|awards?|referencias|enlaces|personal|creditos|credits|posicionamiento|listas de popularidad|charts?|certificaciones|formatos)\b/;
const TRACK_TEMPLATE = /^(?:lista de canciones|track ?listing|tracklist|lista de faixas|lista de temas)/i;

const QUOTED = /(?:«([^«»]{1,90})»|“([^“”]{1,90})”|"([^"\n]{1,90})")/;
const DURATION = /[([]?\b\d{1,2}:\d{2}(?::\d{2})?\b[)\]]?/g;
/** Quién la canta: «de X», «interpretada por X», «by X». */
const BY = /^[\s,]*(?:\([^)]*\)\s*)?[,\s]*(?:(?:es |fue |is |was )?(?:una canci[oó]n |a song )?(?:interpretad[oa]s?|cantad[oa]s?|compuest[oa]s?|escrit[oa]s?|grabad[oa]s?|versionad[oa]s?|performed|sung|recorded|written)\s+(?:por|by)|(?:del? (?:la |el |los )?(?:grupo|banda|cantante|cantautora?|d[uú]o|m[uú]sico|cantora|rapera?|compositora?)(?: (?:chilen|argentin|mexican|peruan|colombian|brasileñ|español|uruguay|estadounidense|brit[aá]nic|ingl[eé]s)\w*)?)|by (?:the )?(?:[A-Z][a-z]+ )?(?:rock |pop |folk |punk )?(?:band|singer|group|duo|rapper|musician|singer-songwriter|artist)s?|by|de|del|por)\s+/i;
const NAME_CASE = /^((?:(?:The|Los|Las|El|La|Le|Les|Os|As|los|las|el|la|the)\s+)?[\p{Lu}\p{N}¿¡][^\s,.;:()«»“”"]*(?:\s+(?:(?:y|e|&|and|de|del|la|las|los|el|da|do|of|the|van|von|di)\s+)*[\p{Lu}\p{N}][^\s,.;:()«»“”"]*){0,6})/u;

const trimTitle = (s: string) => s.replace(DURATION, '').replace(/^[\s\-–—:,.·"“”«»']+|[\s\-–—:,·"“”«»']+$/g, '').trim();
const okText = (s: string) => s.length > 0 && s.length <= 90 && /[\p{L}\p{N}]/u.test(s);

/** Enlaces internos y cursivas a marcas que sobreviven a `plainText`. */
const marked = (raw: string) => raw
  .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
  .replace(/\[\[([^\]]*)\]\]/g, '$1')
  .replace(/'''/g, '')
  .replace(/''\s*["“«]?([^'\n]{1,90}?)["”»]?\s*''/g, '«$1»');

/** «T» de A · «T», interpretada por A · A: «T». En una frase puede haber varias. */
function quotedSongs(raw: string, section: string, fallback = ''): SongMention[] {
  const out: SongMention[] = [];
  const line = plainText(marked(raw)).replace(/\s*\n\s*/g, ' ');
  const re = new RegExp(QUOTED.source, 'g');
  for (const m of line.matchAll(re)) {
    const title = trimTitle(m[1] ?? m[2] ?? m[3] ?? '');
    if (!okText(title)) continue;
    const after = line.slice(m.index + m[0].length, m.index + m[0].length + 160);
    const by = BY.exec(after);
    const who = by && NAME_CASE.exec(after.slice(by[0].length))?.[1];
    if (who) {
      out.push({ title, artist: who.trim(), writer: /compuest|escrit|written/i.test(by[0]) || undefined, section, quote: line });
      continue;
    }
    // «Croni-K - "Buenos días"», «Los Bunkers: «Canción para mañana»».
    const before = /(?:^|[.;•]\s*)([^.;«»“”"]{2,70}?)\s*[-–—:]\s*$/.exec(line.slice(0, m.index));
    const lead = before && NAME_CASE.exec(before[1].trim())?.[1];
    if (lead && lead === before[1].trim()) out.push({ title, artist: lead, section, quote: line });
    else if (fallback) out.push({ title, artist: fallback, section, quote: line });
  }
  return out;
}

/** Una línea de una lista de temas. */
function listedSong(raw: string, section: string, fallback: string): SongMention[] {
  // «Título» - Artista: las comillas dicen cuál es cuál.
  const line0 = plainText(marked(raw)).replace(/\s+/g, ' ').trim();
  const titled = /^(?:\d{1,3}\s*[-.)–:]?\s*)?(?:«([^«»]{1,90})»|“([^“”]{1,90})”|"([^"]{1,90})")\s*[-–—:]\s*([^«»“”"]{2,80})$/.exec(line0);
  const singer = titled && firstName(titled[4].replace(DURATION, ''));
  if (titled && singer && /^[\p{Lu}\p{N}¿¡]|^(?:los|las|el|la|the)\s/u.test(singer)) return [{ title: trimTitle(titled[1] ?? titled[2] ?? titled[3]), artist: singer, section, quote: line0 }];
  const quoted = quotedSongs(raw, section, fallback);
  if (quoted.length) return quoted.slice(0, 1);
  const quote = plainText(raw).replace(/\s+/g, ' ');
  const line = quote.replace(DURATION, ' ').replace(/^\s*(?:\d{1,2}\s*[-.)–:]\s*)+/, '').replace(/\s+/g, ' ').replace(/[\s\-–—]+$/, '').trim();
  if (!okText(line.slice(0, 90)) || line.length > 170) return [];
  const parts = line.split(/\s+[-–—]\s+|\s*[-–—]\s+|\s+[-–—]\s*|\s*[–—]\s*/).map(trimTitle).filter(okText);
  if (parts.length === 2) return [{ artist: parts[0], title: parts[1], either: true, section, quote }];
  if (parts.length === 1) {
    // «Nubes (Inverness)» o el tema a secas de un disco con un solo artista.
    const inside = /^(.+?)\s*\(([^)]{2,60})\)$/.exec(parts[0]);
    if (inside && /^\p{Lu}/u.test(inside[2])) return [{ title: inside[1], artist: inside[2], section, quote }];
    if (fallback) return [{ title: parts[0], artist: fallback, section, quote }];
  }
  return [];
}

function templateSongs(text: string, section: string, fallback: string): SongMention[] {
  const out: SongMention[] = [];
  for (const { fields } of fieldsOf(text, TRACK_TEMPLATE)) {
    const column = normalize(plainText(fields.extracolumn ?? fields.columnaextra ?? ''));
    const performer = /artist|interpret|performer|cantante|banda/.test(column);
    const writer = firstName(fields.todasescritas ?? fields.allwriting ?? fields.allmusic ?? '');
    for (let n = 1; n <= 60; n++) {
      const raw = fields[`title${n}`] ?? fields[`titulo${n}`];
      if (!raw) continue;
      const title = trimTitle(plainText(raw));
      if (!okText(title)) continue;
      const extra = performer ? firstName(fields[`extra${n}`] ?? '') : firstName(fields[`artist${n}`] ?? fields[`artista${n}`] ?? '');
      const inside = /^(.+?)\s*\(([^)]{2,60})\)$/.exec(title);
      const quote = [title, extra].filter(Boolean).join(' – ');
      if (extra) out.push({ title, artist: extra, section, quote });
      else if (inside && /^\p{Lu}/u.test(inside[2])) out.push({ title: inside[1], artist: inside[2], section, quote });
      else if (fallback || writer) out.push({ title, artist: fallback || writer, writer: !fallback || undefined, section, quote });
    }
  }
  return out;
}

const TITLE_COLUMN = /^(?:titulo|nombre|cancion|canciones|tema|temas|title|song|songs|track|faixa|cancao)\b/;
const SINGER_COLUMN = /^(?:artistas?|interpretes?|cantantes?|bandas?|grupos?|interpretad[ao] por|performers?|artists?|performed by|singers?)\b/;
/** Tablas con encabezados: la columna dice qué es cada celda. Lo que no se entiende se deja pasar. */
function tableSongs(raw: string, section: string, fallback: string): { songs: SongMention[]; rest: string } {
  const songs: SongMention[] = [];
  const rest = raw.replace(/^\s*\{\|[\s\S]*?^\s*\|\}/gm, (table) => {
    let columns: string[] = [];
    let title = -1;
    let singer = -1;
    for (const row of table.split(/^\s*\|-.*$/m)) {
      const cells = (mark: string) => row.split('\n').filter((l) => l.trimStart().startsWith(mark) && !/^\s*\|[}+]/.test(l))
        .flatMap((l) => l.trim().slice(1).split(mark === '!' ? /\s*(?:!!|\|\|)\s*/ : /\s*\|\|\s*/))
        .map((c) => plainText(marked(c.replace(/^\s*(?:[a-z-]+\s*=\s*(?:"[^"]*"|[^\s|]+)\s*)+\|/i, ''))).replace(/\s+/g, ' ').trim());
      const head = cells('!');
      if (head.length > 1 && title < 0) {
        columns = head.map(normalize);
        title = columns.findIndex((c) => TITLE_COLUMN.test(c));
        singer = columns.findIndex((c) => SINGER_COLUMN.test(c));
        continue;
      }
      // El encabezado de fila («! 1») cuenta como celda.
      const values = [...head, ...cells('|')];
      if (title < 0 || values.length !== columns.length) continue;
      const name = trimTitle(values[title]);
      const artist = singer >= 0 ? firstName(values[singer]) : fallback;
      if (okText(name) && artist) songs.push({ title: name, artist, section, quote: values.filter(Boolean).join(' – ').slice(0, 280) });
    }
    return title >= 0 ? '' : table;
  });
  return { songs, rest };
}

const MUSIC_WORD = /\b(canci[oó]n(?:es)?|temas?|songs?|tracks?|sencillos?|singles?|himnos?|can[cç][oõ](?:es)?|boleros?|cuecas?|tangos?|valse?s?)\b/i;

export const sentencesOf = (text: string): string[] =>
  text.replace(/\s*\n+\s*/g, '\n').split(/\n|(?<=[.!?][»”")]?)\s+(?=[\p{Lu}«“"¿¡])/u).map((s) => s.trim()).filter((s) => s.length > 3);

/** Las canciones que el artículo da por suyas: su banda sonora, su lista de temas, sus temas musicales. */
export function songsIn(doc: Doc): SongMention[] {
  const out: SongMention[] = [];
  const album = doc.kind === 'album' ? doc.artist : '';
  let path: Array<{ depth: number; title: string }> = [];
  let block: string[] = [];
  const flush = () => {
    const here = path.at(-1)?.title ?? '';
    const musical = path.some((p) => MUSIC_HEADING.test(normalize(p.title))) && !NOT_LIST.test(normalize(here));
    if (musical && block.length) {
      const raw = block.join('\n');
      out.push(...templateSongs(raw, here, album));
      // Sin las fichas de disco: sus campos («Duración», «Productor») no son canciones.
      const table = tableSongs(raw, here, album);
      out.push(...table.songs);
      let body = table.rest;
      for (let i = 0; i < 6 && /\{\{[^{}]*\}\}/.test(body); i++) body = body.replace(/\{\{(?!\s*(?:lang|nihongo))[^{}]*\}\}/gi, '');
      for (const line of body.split('\n')) {
        const item = /^\s*(?:[#*:;]+)\s*(.+)$/.exec(line) ?? /^\s*\|(?![-}+])\s*(?:[a-z]+="[^"]*"\s*\|)?\s*(.+)$/i.exec(line);
        if (item) {
          const cells = item[1].split(/\s*\|\|\s*/).map((c) => c.trim()).filter((c) => c && !/^[\d:.\s]+$/.test(c));
          out.push(...listedSong(cells.length >= 2 ? `${cells[0]} – ${cells[1]}` : item[1], here, album));
        } else if (!/^\s*[!{|}]/.test(line)) {
          for (const s of sentencesOf(marked(line))) out.push(...quotedSongs(s, here, ''));
        }
      }
    }
    block = [];
  };
  for (const line of doc.text.split('\n')) {
    const h = HEADING.exec(line);
    if (!h) { block.push(line); continue; }
    flush();
    path = [...path.filter((p) => p.depth < h[1].length), { depth: h[1].length, title: plainText(h[2]) }];
  }
  flush();
  // Fuera de esas secciones, solo frases que hablan de una canción y dicen de quién es.
  if (doc.kind !== 'song' && doc.kind !== 'artist') {
    for (const s of sentencesOf(doc.lead)) if (MUSIC_WORD.test(s)) out.push(...quotedSongs(s, '', ''));
  }
  const seen = new Set<string>();
  return out.filter((s) => {
    const key = `${normalize(s.artist)}|${normalize(s.title)}`;
    if (NOBODY.test(normalize(s.artist)) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Frases del artículo que hablan de una canción y la nombran entre comillas o en cursiva. */
export function songSentences(doc: Doc): Array<{ sentence: string; section: string; songs: SongMention[] }> {
  const out: Array<{ sentence: string; section: string; songs: SongMention[] }> = [];
  let section = '';
  let body = doc.text;
  for (let i = 0; i < 6 && /\{\{[^{}]*\}\}/.test(body); i++) body = body.replace(/\{\{(?!\s*(?:lang|nihongo))[^{}]*\}\}/gi, '');
  for (const line of body.split('\n')) {
    const h = HEADING.exec(line);
    if (h) { section = plainText(h[2]); continue; }
    if (/^\s*[!{|}]/.test(line)) continue;
    for (const raw of sentencesOf(marked(line))) {
      const sentence = plainText(raw).replace(/^[*#:;]+\s*/, '');
      if (!QUOTED.test(sentence) || !MUSIC_WORD.test(sentence)) continue;
      const songs = quotedSongs(raw, section, doc.kind === 'artist' ? doc.name : doc.kind === 'album' ? doc.artist : '');
      if (songs.length) out.push({ sentence, section, songs });
    }
  }
  return out;
}

/** Quién canta la canción a la que está dedicado el artículo. */
export function songArtist(doc: Doc): string {
  if (doc.artist) return doc.artist;
  const at = /\b(?:canci[oó]n|sencillo|tema|himno|song|single|can[cç][aã]o)\b/i.exec(doc.lead);
  if (!at) return '';
  const rest = doc.lead.slice(at.index + at[0].length, at.index + 260);
  for (const m of rest.matchAll(/\b(?:por|de|del|by)\b/gi)) {
    const by = BY.exec(` ${rest.slice(m.index)}`);
    const who = by && NAME_CASE.exec(` ${rest.slice(m.index)}`.slice(by[0].length))?.[1];
    if (who && !/^\d/.test(who)) return who.trim();
  }
  return '';
}
