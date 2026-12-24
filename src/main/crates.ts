import { existsSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { crateTag, crateTagNames, type CrateDisc, type CrateInfo, type CratePast, type CrateQuery, type CrateSong } from '@shared/crates';

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ status: number }>;

const VERSION = '2';
const LUCK = 0x7fffffff;
/** Países que se visitan cuando no se pide ninguno: basta para que la mezcla sea variada. */
const STOPS = 24;
const ALIVE_MS = 4000;
/** Los géneros grandes de Discogs. Un disco puede llevar cinco a la vez, y entonces no dice que haga ninguno. */
const GENRES = new Set(['electronic', 'rock', 'pop', 'folk world country', 'jazz', 'funk soul', 'classical', 'hip hop', 'latin', 'reggae', 'blues', 'stage screen', 'children s', 'brass military']);
const MAX_GENRES = 2;

/** El índice de sellos distingue mayúsculas: se prueban las formas en que se suele escribir. */
const casesOf = (name: string) => [
  ...new Set(
    spellingsOf(name).flatMap((s) => [s, s.toLowerCase(), s.toUpperCase(), s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase())]),
  ),
];
/** «Congregación» figura como «Congregacion». */
const spellingsOf = (name: string) => [...new Set([name, name.normalize('NFD').replace(/\p{M}+/gu, '').normalize('NFC')])];

interface DiscRow {
  id: number;
  artist: string;
  title: string;
  country: string | null;
  sure: number;
  year: number | null;
  label: string | null;
  tags: string;
  songs: string;
}

/**
 * Lee el catálogo de Discogs de este equipo. Los discos están barajados por estilo y país, así que sacar
 * unos cuantos al azar es leer filas seguidas: décimas de milisegundo, sin red y sin cargarlo en memoria.
 */
export class Crates {
  #db: DatabaseSync | null = null;
  #dig!: StatementSync;
  #next!: StatementSync;
  #past!: StatementSync;
  #discs!: StatementSync;
  #byLabelExact!: StatementSync;
  #byLabelPrefix!: StatementSync;
  #tagIds = new Map<string, number>();
  #tagNames = new Map<number, string>();
  #alive = new Map<string, boolean>();

  constructor(private readonly file: () => string, private readonly fetcher: FetchLike, private readonly random: () => number = Math.random) {}

  /** El archivo puede crearse con la app abierta: se vuelve a mirar mientras no esté. */
  #open(): DatabaseSync | null {
    if (this.#db) return this.#db;
    const file = this.file();
    if (!existsSync(file)) return null;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      if (db.prepare("SELECT value FROM info WHERE name = 'version'").get()?.value !== VERSION) throw new Error('es de otra versión');
      for (const row of db.prepare('SELECT id, name FROM tag').all() as Array<{ id: number; name: string }>) {
        this.#tagIds.set(crateTag(row.name), row.id);
        this.#tagNames.set(row.id, row.name);
      }
      this.#dig = db.prepare(`SELECT d.* FROM dig g JOIN disc d ON d.id = g.disc
        WHERE g.tag = ? AND g.country = ? AND g.luck >= ? AND g.luck < ? AND g.year BETWEEN ? AND ? ORDER BY g.luck LIMIT ?`);
      this.#next = db.prepare('SELECT country FROM dig WHERE tag = ? AND country > ? ORDER BY country LIMIT 1');
      this.#past = db.prepare('SELECT title, country, year, songs FROM disc WHERE artist = ? COLLATE NOCASE AND year > 0 ORDER BY year LIMIT 80');
      this.#discs = db.prepare('SELECT * FROM disc WHERE artist = ? COLLATE NOCASE ORDER BY year = 0 OR year IS NULL, year LIMIT 60');
      // Sin COLLATE NOCASE ni LIKE: no usan el índice y recorren millones de filas con la app parada.
      this.#byLabelExact = db.prepare('SELECT * FROM disc WHERE label = ? ORDER BY year = 0 OR year IS NULL, year LIMIT ?');
      this.#byLabelPrefix = db.prepare('SELECT * FROM disc WHERE label >= ? AND label < ? ORDER BY year = 0 OR year IS NULL, year LIMIT ?');
      this.#db = db;
    } catch (error) {
      db?.close();
      console.warn(`Discogs: el catálogo no se puede usar (${error instanceof Error ? error.message : String(error)}).`);
    }
    return this.#db;
  }

  close(): void {
    this.#db?.close();
    this.#db = null;
  }

  info(): CrateInfo | null {
    const db = this.#open();
    if (!db) return null;
    const get = (name: string) => String(db.prepare('SELECT value FROM info WHERE name = ?').get(name)?.value ?? '');
    return { discs: Number(get('discs')) || 0, date: get('date') };
  }

  /** Países con discos de ese estilo, saltando de uno a otro por el índice. */
  #countriesOf(tag: number): string[] {
    const out: string[] = [];
    for (let at = ''; ;) {
      const row = this.#next.get(tag, at) as { country: string } | undefined;
      if (!row) return out;
      out.push((at = row.country));
    }
  }

  #shuffled<T>(list: T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /** Con un género grande solo valen los discos dedicados a él; con un estilo concreto, todos. */
  #devoted(tag: number, row: DiscRow): boolean {
    if (!GENRES.has(crateTag(this.#tagNames.get(tag) ?? ''))) return true;
    return row.tags.split(',').filter((id) => GENRES.has(crateTag(this.#tagNames.get(Number(id)) ?? ''))).length <= MAX_GENRES;
  }

  #pick(tag: number, country: string, query: CrateQuery, limit: number): DiscRow[] {
    return this.#read(tag, country, query, limit * 2).filter((row) => this.#devoted(tag, row)).slice(0, limit);
  }

  #read(tag: number, country: string, query: CrateQuery, limit: number): DiscRow[] {
    // Sin época pedida entran también los discos sin año, que se guardan con un cero.
    const { from, to } = query.years ?? { from: 0, to: 9999 };
    const start = Math.floor(this.random() * LUCK);
    const rows = this.#dig.all(tag, country, start, LUCK + 1, from, to, limit) as unknown as DiscRow[];
    if (rows.length < limit) rows.push(...(this.#dig.all(tag, country, 0, start, from, to, limit - rows.length) as unknown as DiscRow[]));
    return rows;
  }

  dig(query: CrateQuery): CrateDisc[] {
    if (!this.#open()) return [];
    const limit = query.limit ?? 60;
    let tag = 0;
    if (query.tags?.length) {
      const known = query.tags.flatMap(crateTagNames).map((name) => this.#tagIds.get(name)).find((id) => id !== undefined);
      if (!known) return [];
      tag = known;
    }
    const asked = query.countryCode ? [query.countryCode] : query.countries;
    const all = asked ?? this.#countriesOf(tag).filter((c) => c === c.toUpperCase());
    const homes = this.#shuffled(all).slice(0, asked ? 60 : STOPS);
    if (!homes.length) return [];
    const each = Math.max(2, Math.ceil(limit / homes.length));
    const collect = (codes: string[]) => {
      const lists = codes.map((c) => this.#pick(tag, c, query, each));
      // Por turnos, para que un país con miles de discos no tape a los demás.
      return Array.from({ length: each }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : []))).flat();
    };
    const rows = collect(homes);
    // En minúsculas están los discos cuyo país es solo probable: completan, nunca abren.
    if (query.guesses && rows.length < limit) rows.push(...collect(homes.map((c) => c.toLowerCase())));
    return rows.slice(0, limit).map((r) => this.#disc(r));
  }

  /** Los discos fechados de cada artista, del más antiguo al más nuevo. Con ese nombre puede haber más de uno. */
  past(names: string[]): Record<string, CratePast[]> {
    if (!this.#open()) return {};
    return Object.fromEntries(names.map((name) => {
      const rows = spellingsOf(name).flatMap((s) => this.#past.all(s) as unknown as Array<Pick<DiscRow, 'title' | 'country' | 'songs'> & { year: number }>);
      return [name, rows.map((r) => ({
        year: r.year,
        ...(r.country ? { countryCode: r.country.toUpperCase() } : {}),
        titles: [r.title, ...r.songs.split('\n').map((line) => line.split('\t')[2] ?? '')].filter(Boolean),
      })).sort((a, b) => a.year - b.year)];
    }));
  }

  discs(name: string): CrateDisc[] {
    if (!name.trim() || !this.#open()) return [];
    const rows = spellingsOf(name).flatMap((s) => this.#discs.all(s) as unknown as DiscRow[]);
    return [...new Map(rows.map((r) => [r.id, r])).values()].sort((a, b) => (a.year || 9999) - (b.year || 9999)).map((r) => this.#disc(r));
  }

  /** Discos de un sello discográfico (C7 y Sellos de culto en Arqueología). */
  byLabel(label: string, limit = 60): CrateDisc[] {
    const clean = label.trim();
    if (!clean || !this.#open()) return [];
    const cap = Math.min(120, Math.max(1, Math.floor(limit) || 60));
    const forms = casesOf(clean);
    let rows = forms.flatMap((f) => this.#byLabelExact.all(f, cap) as unknown as DiscRow[]);
    // Sin el sello exacto, los que empiezan así («Fania» → «Fania Records»).
    if (!rows.length) rows = forms.flatMap((f) => this.#byLabelPrefix.all(f, `${f}\u{10FFFF}`, cap) as unknown as DiscRow[]);
    return [...new Map(rows.map((r) => [r.id, r])).values()]
      .sort((a, b) => (a.year || 9999) - (b.year || 9999))
      .slice(0, cap)
      .map((r) => this.#disc(r));
  }

  /** Excavación arqueológica local: discos antiguos (1900–1995), distinguiendo digitalizados vs físicos. */
  archaeology(query: CrateQuery): CrateDisc[] {
    if (!this.#open()) return [];
    const limit = Math.min(120, Math.max(1, Math.floor(query.limit ?? 40) || 40));
    const from = Math.max(1880, query.years?.from ?? 1900);
    const to = Math.min(2005, query.years?.to ?? 1995);
    const countryCode = query.countryCode?.toUpperCase();
    if (query.tags?.length) return this.dig({ ...query, years: { from, to }, limit: limit * 2 }).slice(0, limit);
    // Sin estilo también se saca una muestra por el índice de país: ordenar el catálogo entero por año lo recorre todo.
    const rows = this.dig({ ...query, countryCode, years: { from, to }, limit, guesses: false });
    return rows.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  }

  #disc(r: DiscRow): CrateDisc {
    return {
      id: r.id,
      artist: r.artist,
      title: r.title,
      ...(r.year ? { year: r.year } : {}),
      ...(r.label ? { label: r.label } : {}),
      ...(r.country ? { countryCode: r.country, ...(r.sure ? {} : { countryGuessed: true }) } : {}),
      tags: r.tags.split(',').flatMap((id) => this.#tagNames.get(Number(id)) ?? []),
      songs: r.songs.split('\n').map((line): CrateSong => {
        const [videoId, seconds, title] = line.split('\t');
        return { videoId, seconds: Number(seconds), title };
      }),
    };
  }

  /** Los vídeos de las fichas tienen años: muchos ya no existen o no se dejan reproducir fuera de YouTube. */
  async alive(videoId: string): Promise<boolean> {
    if (!/^[\w-]{11}$/.test(videoId)) return false;
    const known = this.#alive.get(videoId);
    if (known !== undefined) return known;
    try {
      const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`;
      const { status } = await this.fetcher(url, { signal: AbortSignal.timeout(ALIVE_MS) });
      // Un corte o un «espera» no dicen nada del vídeo: no se recuerda.
      if (status === 200 || (status >= 400 && status < 405)) this.#alive.set(videoId, status === 200);
      return status === 200;
    } catch {
      return false;
    }
  }
}
