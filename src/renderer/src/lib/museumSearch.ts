/**
 * El buscador único del museo: lee la frase sin IA y la pregunta a la vez a los discos de 78, a las ediciones raras y
 * a los sellos. Lo que se pidió solo se da por bueno si una ficha lo dice.
 */
import type { ArchiveCollection, ArchiveQuery, ArchiveSummary } from '@shared/archiveOrg';
import { searchIntent, yearLabel, type Years } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { ARCHIVAL_LABELS } from '@/data/archivalLabels';
import { ARCHIVE_ROOMS, roomById, type ArchiveRoom } from '@/data/archiveRooms';
import { countryByCode, countryByName } from '@/data/countries';
import { distinctiveName } from './catalog';
import { interpret, namesCountry } from './interpret';
import {
  exploreLabel, fromArchivalRelease, fromArchive, fromCrate, fromIndie, mergeItems, NOT_SHOWN, plainName, SourcesDown, withoutArtist,
  type ArchaeologyBridge, type ArchaeologyItem,
} from './archaeology';

export interface MuseumQuery {
  /** Solo los países nombrados: que el tango sea del Plata no es algo que se haya pedido. */
  countries: string[];
  years?: Years;
  /** Cómo se lee el estilo pedido. */
  style?: string;
  /** La etiqueta con que lo conocen los catálogos. */
  tag?: string;
  /** Sala de 78 que coincide con el estilo: sus artistas constan. */
  room?: string;
  label?: string;
  /** Lo que no es país, época, estilo ni sello conocido: artista, título u otro sello. */
  words: string;
  /** La frase entera, si llevaba un país junto a otras palabras: «Louis Jordan» no es música de Jordania. */
  whole?: string;
}

export type QueryKey = 'countries' | 'years' | 'style' | 'label' | 'words';

const ROOM_WORDS: Array<[string, RegExp]> = [
  ['tango', /\btangos?\b/], ['blues', /\bblues\b/], ['cuba', /\b(son cubano|son y mambo|mambo|guaracha|son(?! (jarocho|huasteco|istmeno|calentano|abajeno)))\b/], ['irlanda', /\b(violin irlandes|reels?|jigs?)\b/],
  ['rebetiko', /\b(rebetik[oa]s?|rebetico|rembetiko)\b/], ['calipso', /\bcal[iy]pso\b/], ['gospel', /\bgospel\b/], ['ranchera', /\brancheras?\b/],
  ['andes', /\b(andes|andin[oa]s?|huaynos?|yaravi(es)?)\b/], ['swing', /\b(jazz gitano|jazz manouche|manouche)\b/], ['jazz', /\b(primer jazz|jazz)\b/],
];
/** Palabras del museo que no dicen qué buscar; «discos» además se leería como música disco. */
const MUSEUM_FILLER = /\b((?<!musica )disco|discos|vinilos?|sellos?|grabacion(es)?|78|rpm)\b/g;

const decadeOf = (n: number): Years => ({ from: n, to: n + 9 });

/** «años 30», «los 50» y «1940s» son del siglo pasado: en un museo no hay otra lectura. */
function readYears(text: string): { years?: Years; rest: string } {
  const short = /\b(?:anos|decada de los|decada del|decada de|los) (\d0)\b/.exec(text);
  const long = /\b(?:anos |decada de(?: los)? )?((?:18|19|20)\d0)s\b|\b(?:anos|decada de) ((?:18|19|20)\d0)\b/.exec(text);
  const recent = /\b(?:anos|los) (20\d0)\b/.exec(text);
  if (recent) return { years: decadeOf(Number(recent[1])), rest: text.replace(recent[0], ' ') };
  const hit = long ?? short;
  if (hit) {
    const n = Number(hit[1] ?? hit[2]);
    return { years: decadeOf(long ? n : n >= 10 ? 1900 + n : 2000 + n), rest: text.replace(hit[0], ' ') };
  }
  const intent = searchIntent(text);
  const years = intent.released ?? intent.formed;
  return { years, rest: years ? text.replace(/\b(desde|hasta|antes de|despues de|a partir de|entre)?\s*\b(18|19|20)\d\d\b(\s*(a|al|y|hasta|-)\s*(18|19|20)\d\d\b)?/g, ' ') : text };
}

export function readMuseumQuery(input: string): MuseumQuery {
  const clean = input.trim().slice(0, 200);
  let text = normalize(clean);
  const label = ARCHIVAL_LABELS.find((l) => new RegExp(`\\b${normalize(l.name)}\\b`).test(text));
  if (label) text = text.replace(normalize(label.name), ' ');
  const { years, rest } = readYears(text.replace(MUSEUM_FILLER, ' '));
  const read = interpret(rest.replace(/\s+/g, ' ').trim());
  const hit = ROOM_WORDS.find(([, re]) => re.test(rest));
  const found = hit && roomById(hit[0]);
  // Una sala de otro país no responde por el pedido: «jazz chileno» no es el primer jazz.
  // «Odeon chile»: junto a un nombre, el intérprete no da el país por pedido; en el buscador del museo sí lo es.
  const named = read.places.length ? [] : rest.split(/\s+/).filter((word) => countryByName(word));
  const places = read.places.length ? read.places : named.flatMap((word) => countryByName(word)!.code);
  const room = found && (!places.length || places.includes(found.code)) ? found : undefined;
  const tag = read.genres?.[0] ?? read.instruments[0] ?? (hit ? normalize(found?.name ?? '') : undefined);
  const style = room?.name ?? (tag ? tag[0].toUpperCase() + tag.slice(1) : undefined);
  const taken = hit ? normalize(hit[1].exec(rest)?.[0] ?? '').split(' ') : [];
  let words = read.rest.filter((word) => !taken.includes(word) && !named.includes(word)).join(' ');
  // Nada más que un nombre: va entero, tal como se escribió.
  if (words && !places.length && !years && !tag && !label) words = text.trim();
  // Si no se entendió nada, se busca tal cual: enseñar discos al azar como «lo encontrado» sería mentir.
  if (!words && !places.length && !years && !style && !label) words = normalize(clean);
  const whole = words && places.length && !years && !style && !label ? normalize(clean) : undefined;
  return { countries: places.slice(0, 3), years, style, tag: style ? tag : undefined, room: room?.id, label: label?.name, words, ...(whole ? { whole } : {}) };
}

const decadeName = ({ from, to }: Years) => (to - from === 9 && from % 10 === 0 ? `años ${from >= 1900 && from < 2000 ? from % 100 : from}` : yearLabel({ from, to }));

/** Lo entendido, en partes que se pueden quitar una a una. */
export function queryParts(q: MuseumQuery): Array<{ key: QueryKey; text: string }> {
  const out: Array<{ key: QueryKey; text: string }> = [];
  if (q.style) out.push({ key: 'style', text: q.style });
  if (q.countries.length) out.push({ key: 'countries', text: q.countries.map((c) => countryByCode(c)?.name ?? c).join(' o ') });
  if (q.years) out.push({ key: 'years', text: decadeName(q.years) });
  if (q.label) out.push({ key: 'label', text: q.label });
  if (q.words) out.push({ key: 'words', text: `«${q.words}»` });
  return out;
}

/** `null` si al quitarla no queda nada que buscar. */
export function withoutPart(q: MuseumQuery, key: QueryKey): MuseumQuery | null {
  const next: MuseumQuery = key === 'countries' ? { ...q, countries: [] }
    : key === 'years' ? { ...q, years: undefined }
    : key === 'style' ? { ...q, style: undefined, tag: undefined, room: undefined }
    : key === 'label' ? { ...q, label: undefined }
    : { ...q, words: '' };
  delete next.whole;
  return queryParts(next).length ? next : null;
}

const COLLECTIONS: ArchiveCollection[] = ['georgeblood', '78rpm', 'unlockedrecordings', 'folkscanomy_music'];
const ALL_YEARS: Years = { from: 1900, to: 1995 };
const MUSIC_WORDS = /\b(music|musica|folk|folklore|folclor|songs|canciones|cantos|danzas|dances|cancionero)\b/;
const has = (text: string, words: string) => (` ${plainName(text)} `).includes(` ${plainName(words)} `);
const nameOf = (code: string) => countryByCode(code)?.name ?? code;

/** «Chile», «chileno», «chilean»: las formas salen de su nombre, y el intérprete dice cuáles son de verdad. */
export function countryTerms(code: string): string[] {
  const country = countryByCode(code);
  if (!country) return [];
  const out = new Set([normalize(country.name), normalize(country.nameEn)]);
  for (const name of [...out]) {
    for (const stem of [name, name.replace(/[aeiou]$/, '')]) {
      for (const end of ['no', 'na', 'eno', 'ena', 'ano', 'ana', 'an', 'ean', 'ian', 'vian', 'o', 'a', 'es', 'esa', 'ense']) {
        if (namesCountry(stem + end, [code])) out.add(stem + end);
      }
    }
  }
  return [...out].slice(0, 8);
}

/** Formas que llevan el nombre de un país y son de otro sitio. «Indian» a secas, en el archivo, casi siempre es de Norteamérica. */
const DECOYS = /\b(new|papua new|equatorial) guinea\b|\bnew mexico\b|\b(west|east) ind(ian?s?|ies)\b|\b(american|north american|red|plains|pueblo|hopi|navajo|navaho|apache|sioux|cherokee|zuni) indians?\b|\bindians? (chants?|chanters|tribes?|reservation|intermezzo|love call|war dance)\b/g;
/** Países cuyo nombre es además un estado, un apellido o una comida: solo valen dichos así. */
const STRICT: Record<string, RegExp> = {
  IN: /\bindia\b|\bhind(i|ustani)\b|\bcarnatic\b|\bindian (classical|folk|music|film)\b/, GE: /\bgeorgian\b|\btbilisi\b|\brepublic of georgia\b/,
  JO: /\bjordanian\b|^jordan$/, TD: /\bchadian\b|^chad$/, TR: /\bturkish\b|\bturquia\b|^turkey$/,
};
const presents = (text: string, code: string) => {
  const plain = normalize(text).replace(DECOYS, ' ');
  return (!STRICT[code] || STRICT[code].test(plain.trim())) && namesCountry(plain, [code]);
};

/** La ficha presenta el disco como música de ese país. Que la palabra esté en un título no basta: «Chile Bean». */
function filedUnder(entry: ArchiveSummary, codes: string[]): string | undefined {
  return codes.find((code) => entry.subject?.some((s) => presents(s, code)) || (presents(entry.title, code) && MUSIC_WORDS.test(normalize(entry.title))));
}

const mentions = (entry: ArchiveSummary, tag: string) => has([entry.title, ...(entry.subject ?? [])].join(' '), tag);

/** Quién consta de dónde: las salas y el catálogo de artistas que viaja con la app. */
async function knownArtists(q: MuseumQuery, bridge: ArchaeologyBridge, yearTo: number): Promise<Array<{ name: string; code: string }>> {
  const room = roomById(q.room);
  const rooms: ArchiveRoom[] = room ? [room] : q.tag ? [] : ARCHIVE_ROOMS.filter((r) => q.countries.includes(r.code));
  const out = rooms.flatMap((r) => r.artists.map((name) => ({ name, code: r.code })));
  if (room) return out;
  for (const code of q.countries) {
    // El catálogo baraja a los de igual peso: se piden todos los que pudieron grabar entonces, no una muestra al azar.
    const list = await bridge.catalog?.artists({ countryCode: code, tags: q.tag ? [q.tag] : undefined, beginTo: yearTo - YOUNGEST, limit: 2000 }).catch(() => []);
    // Primero quienes tienen fecha: consta que son de la época, y son los que se preguntan al archivo.
    const dated = [...(list ?? [])].sort((a, b) => Number(!a.begin) - Number(!b.begin) || (a.begin ?? '').localeCompare(b.begin ?? ''));
    for (const artist of dated) if (distinctiveName(artist.name)) out.push({ name: artist.name, code });
  }
  return out;
}

/** Nadie graba antes de esta edad, poco más o menos. */
const YOUNGEST = 15;
/** Cuántos nombres caben en una pregunta al archivo, y cuántas preguntas se hacen. */
const NAMES = 90;
const BATCHES = 3;

/** Los títulos que no son un disco se apartan, salvo el que se presenta como música del país pedido. */
const archive = (bridge: ArchaeologyBridge, query: ArchiveQuery, years: Years, codes: string[], read: (entry: ArchiveSummary) => ArchaeologyItem[]) =>
  bridge.archive?.search({ collections: COLLECTIONS, rows: 40, yearFrom: years.from, yearTo: years.to, ...query })
    .then((list) => list.filter((entry) => filedUnder(entry, codes) || !NOT_SHOWN.test(entry.title)).flatMap(read));

/** Los discos de 78 y demás grabaciones del archivo, de lo más seguro a lo menos. */
async function fromTheArchive(q: MuseumQuery, bridge: ArchaeologyBridge, page: number): Promise<Array<Promise<ArchaeologyItem[]> | undefined>> {
  const years = q.years ?? ALL_YEARS;
  const known = q.countries.length || q.room ? await knownArtists(q, bridge, Math.min(years.to, 1962)) : [];
  const credited = (entry: ArchiveSummary) => {
    const names = entry.creators?.length ? entry.creators : [entry.artist];
    const who = known.find((k) => names.some((n) => has(n, k.name)));
    return who && { ...who, full: names.find((n) => has(n, who.name)) ?? who.name };
  };
  const asKnown = (entry: ArchiveSummary, who: { code: string; full: string }) => ({ ...fromArchive({ ...entry, artist: who.full, title: withoutArtist(entry.title, who.full) }, who.code), proof: `quien toca consta de ${nameOf(who.code)}` });
  /** Con país pedido, lo que no lo demuestra no entra. */
  const placed = (entry: ArchiveSummary): ArchaeologyItem[] => {
    const who = credited(entry);
    if (who) return [asKnown(entry, who)];
    if (!q.countries.length) return [fromArchive(entry)];
    const code = filedUnder(entry, q.countries);
    return code ? [{ ...fromArchive(entry, code), proof: `la ficha lo presenta como música de ${nameOf(code)}` }] : [];
  };
  const words = [q.words, q.label].filter(Boolean).join(' ');
  if (words) {
    const all = (entry: ArchiveSummary) => {
      const card = [entry.title, entry.label, ...(entry.creators ?? [entry.artist]), ...(entry.subject ?? [])].join(' ');
      return plainName(words).split(' ').every((word) => has(card, word)) && (!q.tag || mentions(entry, q.tag)) ? placed(entry) : [];
    };
    return [archive(bridge, { creators: [words], page }, years, q.countries, all), archive(bridge, { query: words, page }, years, q.countries, all)];
  }
  const tasks: Array<Promise<ArchaeologyItem[]> | undefined> = [];
  if (known.length) {
    for (let at = 0; at < Math.min(known.length, NAMES * BATCHES); at += NAMES) {
      tasks.push(archive(bridge, { creators: known.slice(at, at + NAMES).map((k) => k.name), page }, q.years ?? { from: 1900, to: 1962 }, q.countries, (entry) => {
        const who = credited(entry);
        return who ? [asKnown(entry, who)] : [];
      }));
    }
  }
  if (q.countries.length) {
    tasks.push(archive(bridge, { query: q.countries.flatMap(countryTerms).join(' OR '), page }, years, q.countries, (entry) => (!q.tag || mentions(entry, q.tag) ? placed(entry) : [])));
  } else if (!q.room && q.tag) {
    tasks.push(archive(bridge, { query: q.tag, page }, years, q.countries, (entry) => (mentions(entry, q.tag!) ? [fromArchive(entry)] : [])));
  } else if (!q.room) {
    tasks.push(archive(bridge, { collections: ['georgeblood', '78rpm'], page }, years, q.countries, placed));
  }
  return tasks;
}

/** Vinilos y ediciones que constan en Discogs, MusicBrainz y Bandcamp. */
function fromTheCrates(q: MuseumQuery, bridge: ArchaeologyBridge): Array<Promise<ArchaeologyItem[]> | undefined> {
  if (q.label) return [exploreLabel(q.label, bridge, { limit: 30 })];
  if (q.words) {
    return [
      bridge.crates?.byLabel?.(q.words, 20).then((list) => list.map(fromCrate)),
      bridge.musicbrainz?.labelReleases?.(q.words, 20).then((list) => list.map(fromArchivalRelease)),
    ];
  }
  const years = q.years ?? { from: 1950, to: 1995 };
  return (q.countries.length ? q.countries : [undefined]).flatMap((countryCode) => [
    bridge.musicbrainz?.archivalReleases?.({ countryCode, tag: q.tag, yearFrom: years.from, yearTo: years.to, limit: 25 })
      .then((list) => list.filter((r) => r.editionsCount === 1).map(fromArchivalRelease)),
    bridge.crates?.archaeology?.({ countryCode, tags: q.tag ? [q.tag] : undefined, years, guesses: true, limit: 30 }).then((list) => list.map(fromCrate)),
    // Bandcamp es de hoy: con una época pedida no pinta nada.
    !q.years && (countryCode || q.tag) ? bridge.indie?.releases({ countryCode, tag: countryCode ? undefined : q.tag, order: 'rand' }).then((list) => list.slice(0, 8).map((r) => fromIndie(r, countryCode))) : undefined,
  ]);
}

/**
 * Todas las salas a la vez, sin repetidos y con lo que suena delante. Si ninguna fuente contesta, `SourcesDown`.
 */
export async function searchMuseum(q: MuseumQuery, bridge: ArchaeologyBridge, page = 1): Promise<ArchaeologyItem[]> {
  const asked = [...await fromTheArchive(q, bridge, page), ...fromTheCrates(q, bridge)].filter((t) => t !== undefined);
  const done = await Promise.allSettled(asked);
  if (done.length && done.every((d) => d.status === 'rejected')) throw new SourcesDown();
  const items = done.flatMap((d) => (d.status === 'fulfilled' ? d.value : [])).filter((item) => {
    if (q.years && !(item.year && item.year >= q.years.from && item.year <= q.years.to)) return false;
    return !q.countries.length || Boolean(item.countryCode && q.countries.includes(item.countryCode));
  });
  const merged = mergeItems(items);
  // «Louis Jordan»: ningún disco de Jordania, pero sí de alguien que se llama así.
  if (!merged.length && q.whole && page === 1) return searchMuseum({ countries: [], words: q.whole }, bridge);
  return [...merged.filter((i) => i.playable), ...merged.filter((i) => !i.playable)].slice(0, 60);
}

/** Cómo se acabó leyendo la frase, a la vista de lo encontrado. */
export const readAs = (q: MuseumQuery, found: ArchaeologyItem[] | null): MuseumQuery =>
  q.whole && found?.length && !found.some((i) => i.countryCode && q.countries.includes(i.countryCode)) ? { countries: [], words: q.whole } : q;

export type MuseumSort = 'relevance' | 'year-asc' | 'year-desc' | 'country';

export interface ItemGroup {
  code?: string;
  /** Vacío si no se agrupa. */
  name: string;
  items: ArchaeologyItem[];
}

/** Ordena sin tocar la lista. Lo que no dice su año o su país queda al final, no al principio. */
export function arrange(items: ArchaeologyItem[], sort: MuseumSort): ItemGroup[] {
  if (sort === 'relevance') return [{ name: '', items }];
  const dir = sort === 'year-desc' ? -1 : 1;
  const byYear = [...items].sort((a, b) => (a.year && b.year ? (a.year - b.year) * dir : Number(!a.year) - Number(!b.year)));
  if (sort !== 'country') return [{ name: '', items: byYear }];
  const groups = new Map<string, ItemGroup>();
  for (const item of byYear) {
    const name = countryByCode(item.countryCode)?.name ?? '';
    const group = groups.get(name) ?? { code: name ? item.countryCode : undefined, name: name || 'Sin país comprobado', items: [] };
    groups.set(name, group);
    group.items.push(item);
  }
  return [...groups.entries()].sort(([a], [b]) => (a && b ? a.localeCompare(b, 'es') : Number(!a) - Number(!b))).map(([, group]) => group);
}
