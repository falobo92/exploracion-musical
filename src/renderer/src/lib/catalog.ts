import type { AtlasBridge, MusicBrainzQuery } from '@shared/bridge';
import type { ArtistIdentity, ArtistLookup } from '@shared/types';
import { genreFamily, genreId, genreLabel } from '@shared/genreTree';
import { artistLookupKey } from '@shared/musicbrainz';
import { REGIONS, regionById } from '@shared/regions';
import { localData } from './localData';

/**
 * El catálogo de artistas que viaja con la app: músicos de Wikidata por país, con su estilo, ciudad y
 * época. Responde al instante y sin red; MusicBrainz y Wikidata en vivo lo completan.
 * Lo genera scripts/build-catalog.mjs (allí se explica quién entra).
 */

const GROUP = 1;
/** Otro músico responde por el mismo nombre: con el nombre solo no se sabe quién es. */
const SHARED = 2;
/** El país es el de su ciudadanía: no consta dónde nació. */
const HINT = 4;
/** Tiene ficha en Spotify o canal de YouTube: es fácil que haya canciones suyas. */
const STREAMS = 8;

const REGION_NAME = new Map(REGIONS.map((r) => [r.id, r.places[0]]));
/** «Dos palabras» o un nombre largo. «Juice» o «Los Reyes» los llevan muchos que Wikidata no conoce. */
const ARTICLES = new Set(['the', 'los', 'las', 'el', 'la', 'les', 'le', 'die', 'der', 'das', 'os', 'as', 'o', 'a', 'il', 'i', 'gli', 'y', 'and', 'e', 'dj', 'mc', 'lil']);
export function distinctiveName(name: string): boolean {
  const words = artistLookupKey(name).split(' ').filter((w) => !ARTICLES.has(w));
  const letters = words.join('');
  // Tres o cuatro ideogramas ya son nombre y apellido.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(letters)) return letters.length >= 4;
  return words.length > 1 ? letters.length >= 8 : letters.length >= 10;
}

interface Row {
  name: string;
  flags: number;
  code: string;
  genres: string[];
  begin?: number;
  end?: number;
  zone?: string;
  channel?: string;
  identity(): ArtistIdentity;
}

const PLAIN = /^[a-z0-9 ]+$/i;
const SUFFIX = /\b(?:feat|ft|featuring|topic|official|oficial|channel|canal)\b|vevo$/i;
/** La clave de siempre, con un atajo para los nombres sin tildes ni signos (la mayoría). */
const nameKey = (name: string) => (PLAIN.test(name) && !SUFFIX.test(name) ? name.toLowerCase() : artistLookupKey(name));

function shuffled<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Sin canal y con un nombre que lleva otro, YouTube traería las canciones del otro. Uno corto pero
 * único en Wikidata acierta casi siempre, si además se sabe que tiene música publicada.
 */
const findable = (row: Row) => Boolean(row.channel) || !(row.flags & SHARED || (!(row.flags & STREAMS) && !distinctiveName(row.name)));

interface Index {
  names: Map<string, number>;
  channels: Map<string, number>;
  items: Map<string, number>;
}

/** Un respiro: el navegador atiende los toques y dibuja antes de seguir. */
const breathe = () => new Promise<void>((done) => setTimeout(done));

export class LocalCatalog {
  readonly date: string;
  readonly size: number;
  #lines: string[];
  #genres: string[];
  #places: string[];
  /** Primera y última línea de cada país. */
  #countries = new Map<string, [number, number]>();
  #index: Index | null = null;

  constructor(text: string, private readonly random: () => number = Math.random) {
    this.#lines = text.split('\n');
    const [head, genres, places] = this.#lines;
    const [name, version, date, size] = (head ?? '').split(' ');
    if (name !== 'atlas-artistas' || version !== '1') throw new Error('El catálogo de artistas no se puede leer.');
    this.date = date;
    this.size = Number(size);
    this.#genres = genres.split(',').map((id) => `Q${parseInt(id, 36)}`);
    this.#places = places.split('|');
    let code = '';
    this.#lines.forEach((line, i) => {
      if (i < 3 || (line[0] !== '#' && line)) return;
      // «#CL» abre un país; un artista que empiece por almohadilla lleva más campos.
      if (line && line.length !== 3) return;
      if (code) this.#countries.get(code)![1] = i;
      code = line.slice(1);
      if (code) this.#countries.set(code, [i + 1, this.#lines.length]);
    });
  }

  get countries(): number {
    return this.#countries.size;
  }

  /** Cuántos músicos hay de un país. */
  count(code: string): number {
    const [from, to] = this.#countries.get(code) ?? [0, 0];
    return to - from;
  }

  #codeAt(line: number): string {
    for (const [code, [from, to]] of this.#countries) if (line >= from && line < to) return code;
    return '';
  }

  #row(line: number, code = this.#codeAt(line)): Row {
    const [names, mark, begin, end, place, genres, item, channel] = this.#lines[line].split('|');
    const flags = parseInt(mark, 16);
    const year = (value?: string) => (value ? 1800 + parseInt(value, 36) : undefined);
    const [area, zone] = place ? this.#places[parseInt(place, 36)].split('~') : [];
    const ids = genres ? genres.split(',').map((g) => this.#genres[parseInt(g, 36)]) : [];
    const name = names.split(';')[0];
    const row: Row = {
      name, flags, code, genres: ids, begin: year(begin), end: year(end), zone, channel: channel ? `UC${channel}` : undefined,
      identity: () => ({
        name,
        source: 'wikidata',
        wikidataId: `Q${parseInt(item, 36)}`,
        youtubeIds: row.channel ? [row.channel] : [],
        countryCode: flags & HINT ? undefined : code,
        countryHint: flags & HINT ? code : undefined,
        area: area || undefined,
        // La región se dedujo de la provincia del lugar: basta su nombre para reconocerla.
        places: zone ? [area, REGION_NAME.get(zone)!].filter(Boolean) : undefined,
        type: flags & GROUP ? 'Group' : 'Person',
        begin: row.begin ? String(row.begin) : undefined,
        end: row.end ? String(row.end) : undefined,
        tags: ids.map((id) => genreLabel(id)).filter((tag): tag is string => Boolean(tag)),
        score: 100,
      }),
    };
    return row;
  }

  /** Artistas de un lugar o de un estilo, primero quienes hacen sobre todo eso y tienen música publicada. */
  artists(query: MusicBrainzQuery): ArtistIdentity[] {
    const region = regionById(query.region);
    const code = query.countryCode?.toUpperCase() ?? region?.country;
    const terms = (query.tags ?? []).filter((tag) => artistLookupKey(tag)).slice(0, 3);
    const families = terms.flatMap((tag) => genreId(tag) ?? []).map((id) => new Set(genreFamily(id)));
    // Un estilo que el árbol no conoce no se puede comprobar aquí.
    if ((terms.length && !families.length) || (!code && !families.length)) return [];
    const among = code ? undefined : query.countries && new Set(query.countries);
    const ranges = code ? [[code, this.#countries.get(code)] as const] : [...this.#countries].filter(([where]) => !among || among.has(where));
    const found: Array<{ row: Row; tier: number }> = [];
    for (const [where, range] of ranges) {
      if (!range) continue;
      const [from, to] = range;
      // Van del más conocido al menos: para rarezas, sin los primeros de cada país.
      const start = query.fame === 'low' && to - from > 60 ? from + Math.min(60, Math.floor((to - from) / 12)) : from;
      for (let i = start; i < to; i++) {
        const row = this.#row(i, where);
        if (region && row.zone !== region.id) continue;
        if (query.groupsOnly && !(row.flags & GROUP)) continue;
        if (query.beginFrom && (!(row.flags & GROUP) || !row.begin || row.begin < query.beginFrom)) continue;
        if (query.beginTo && row.begin && row.begin > query.beginTo) continue;
        const own = row.genres.filter((g) => families.some((f) => f.has(g))).length;
        if (families.length && !own) continue;
        // «Cumbia psicodélica»: primero quien hace las dos cosas.
        const missing = families.filter((f) => !row.genres.some((g) => f.has(g))).length;
        if (!findable(row)) continue;
        const focus = families.length ? own / row.genres.length : row.genres.length ? 1 : 0.5;
        found.push({ row, tier: (focus >= 0.6 ? 0 : focus >= 0.34 ? 1 : 2) + missing * 3 + (row.flags & STREAMS ? 0 : 1.5) });
      }
    }
    const root = terms[0]?.toLowerCase();
    const asked = root && genreId(root);
    const ordered = shuffled(found, this.random).sort((a, b) => a.tier - b.tier);
    // Entre varios países, por turnos: si no, los que más músicos tienen se quedan con todo.
    if (among) {
      const turn = new Map<string, number>();
      const place = new Map(ordered.map((f) => {
        const n = turn.get(f.row.code) ?? 0;
        turn.set(f.row.code, n + 1);
        return [f, n + f.tier * 2] as const;
      }));
      ordered.sort((a, b) => place.get(a)! - place.get(b)!);
    }
    return ordered.slice(0, Math.max(1, query.limit ?? 50)).map(({ row }) => {
      const artist = row.identity();
      // «Mangue bit» y «manguebeat» son lo mismo: se dice como se pidió, no de las dos formas.
      if (asked) artist.tags = artist.tags.map((tag) => (genreId(tag) === asked ? root! : tag));
      // El árbol sabe que «Oi!» es punk aunque su nombre no lo diga.
      if (root && !artist.tags.some((tag) => artistLookupKey(tag).includes(artistLookupKey(root)))) artist.tags.push(root);
      return artist;
    });
  }

  /**
   * Los músicos de una ciudad: quienes tienen perfil en Spotify o YouTube y quienes quizá no publicaron
   * nada a su nombre. No entran los que se confundirían con otro que se llama igual.
   */
  from(code: string, area: string): { artists: ArtistIdentity[]; others: ArtistIdentity[]; total: number } {
    const [from, to] = this.#countries.get(code) ?? [0, 0];
    const rows: Row[] = [];
    let total = 0;
    for (let i = from; i < to; i++) {
      const place = this.#lines[i].split('|')[4];
      if (!place || this.#places[parseInt(place, 36)].split('~')[0] !== area) continue;
      total++;
      const row = this.#row(i, code);
      if (findable(row)) rows.push(row);
    }
    // Vienen del más conocido al menos.
    const known = (row: Row) => Boolean(row.flags & STREAMS || row.channel);
    return { artists: rows.filter(known).map((row) => row.identity()), others: rows.filter((row) => !known(row)).map((row) => row.identity()), total };
  }

  /** Ordena los cien mil nombres. Por tramos, para que quien quiera pueda ceder el hilo entre uno y otro. */
  *#building(): Generator<void, Index> {
    const names = new Map<string, number>();
    const channels = new Map<string, number>();
    const items = new Map<string, number>();
    let done = 0;
    for (const [from, to] of this.#countries.values()) {
      for (let i = from; i < to; i++) {
        const line = this.#lines[i];
        const cut = line.indexOf('|');
        const parts = line.split('|');
        items.set(parts[6], i);
        if (parts[7]) channels.set(`UC${parts[7]}`, i);
        if (++done % 1500 === 0) yield;
        if (parseInt(parts[1], 16) & SHARED) continue;
        for (const name of line.slice(0, cut).split(';')) names.set(nameKey(name), i);
      }
    }
    return { names, channels, items };
  }

  #lookup() {
    if (this.#index) return this.#index;
    const work = this.#building();
    let step = work.next();
    while (!step.done) step = work.next();
    return (this.#index = step.value);
  }

  /** Deja el índice hecho sin congelar la pantalla: de corrido son 250 ms justo al abrir. */
  async prepare(rest: () => Promise<void> = breathe): Promise<void> {
    if (this.#index) return;
    const work = this.#building();
    let step = work.next();
    while (!step.done) {
      await rest();
      step = work.next();
    }
    this.#index ??= step.value;
  }

  /**
   * Quién es cada uno: por su ficha, por su canal o por un nombre que en Wikidata solo lleva él. Un
   * nombre que falta quiere decir que aquí no consta, no que no exista.
   */
  identify(artists: ArtistLookup[]): Record<string, ArtistIdentity[]> {
    const { names, channels, items } = this.#lookup();
    const out: Record<string, ArtistIdentity[]> = {};
    for (const { name, wikidataId, youtubeId } of artists) {
      const key = artistLookupKey(name);
      if (!key) continue;
      const line = wikidataId ? items.get(Number(wikidataId.slice(1)).toString(36)) : (youtubeId && channels.get(youtubeId)) || names.get(key);
      if (line === undefined) continue;
      const identity = this.#row(line).identity();
      // Mismo nombre y otro canal: puede ser un homónimo, salvo que el nombre no lo llevaría otro.
      if (!wikidataId && youtubeId && !distinctiveName(name) && identity.youtubeIds!.length && !identity.youtubeIds!.includes(youtubeId)) continue;
      out[key] = [identity];
    }
    return out;
  }
}

let loading: Promise<LocalCatalog> | undefined;
/** Se descarga aparte la primera vez que hace falta; si falla, se vuelve a pedir. */
export function loadCatalog(): Promise<LocalCatalog> {
  loading ??= localData('artists').then((text) => new LocalCatalog(text)).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export const localCatalog: NonNullable<AtlasBridge['catalog']> = {
  artists: async (query) => (await loadCatalog()).artists(query),
  identify: async (artists) => {
    const catalog = await loadCatalog();
    await catalog.prepare();
    return catalog.identify(artists);
  },
};
