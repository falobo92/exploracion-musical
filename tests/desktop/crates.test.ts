import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanCrateQuery, crateTagNames } from '@shared/crates';
import { Crates } from '../../src/main/crates';

const dir = mkdtempSync(join(tmpdir(), 'cajon-'));
const file = join(dir, 'discogs.sqlite');

beforeAll(() => {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE info(name TEXT PRIMARY KEY, value TEXT); CREATE TABLE tag(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE disc(id INTEGER PRIMARY KEY, artist TEXT, title TEXT, country TEXT, sure INTEGER, year INTEGER, label TEXT, tags TEXT, songs TEXT);
    CREATE TABLE dig(tag INTEGER, country TEXT, luck INTEGER, disc INTEGER, year INTEGER, PRIMARY KEY(tag, country, luck, disc)) WITHOUT ROWID;
    INSERT INTO info VALUES('version','2'),('discs','4'),('date','2026-12-01');
    INSERT INTO tag VALUES(1,'Hip Hop'),(2,'Bossanova');`);
  const add = (id: number, artist: string, country: string, sure: number, year: number | null, tag: number, luck: number) => {
    db.prepare('INSERT INTO disc VALUES(?,?,?,?,?,?,?,?,?)').run(id, artist, `Disco ${id}`, country, sure, year, 'Sello', String(tag), `aaaaaaaaaa${id}\t200\tTema ${id}`);
    for (const t of [0, tag]) db.prepare('INSERT INTO dig VALUES(?,?,?,?,?)').run(t, sure ? country : country.toLowerCase(), luck, id, year ?? 0);
  };
  add(1, 'Microphone Pager', 'JP', 1, 1995, 1, 10);
  add(2, 'Rapero Dudoso', 'JP', 0, 1996, 1, 20);
  add(3, 'Viejo Combo', 'BR', 1, 1962, 2, 2_000_000_000);
  add(4, 'Sin Fecha', 'BR', 1, null, 2, 5);
  db.close();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const open = (status = 200, random = () => 0.5) => {
  const fetcher = vi.fn(async () => ({ status }));
  return { crates: new Crates(() => file, fetcher, random), fetcher };
};

describe('catálogo de Discogs en el equipo', () => {
  it('sin archivo no hay resultados ni error', () => {
    const crates = new Crates(() => join(dir, 'no-existe.sqlite'), async () => ({ status: 200 }));
    expect(crates.dig({ countryCode: 'JP' })).toEqual([]);
    expect(crates.info()).toBeNull();
  });

  it('busca por estilo, país y época, y reconoce otros nombres del estilo', () => {
    const { crates } = open();
    expect(crates.info()).toEqual({ discs: 4, date: '2026-12-01' });
    expect(crates.dig({ countryCode: 'JP', tags: ['rap'], years: { from: 1990, to: 1999 } }).map((d) => d.artist)).toEqual(['Microphone Pager']);
    expect(crates.dig({ countryCode: 'JP', tags: ['rap'], years: { from: 1980, to: 1989 } })).toEqual([]);
    expect(crates.dig({ countryCode: 'JP', tags: ['estilo inventado'] })).toEqual([]);
    expect(crateTagNames('Bossa Nova')).toContain('bossanova');
  });

  it('da los discos fechados de un artista, también si se escribe con tildes', () => {
    const { crates } = open();
    expect(crates.past(['Viejo Cómbo', 'Sin Fecha', 'Nadie'])).toEqual({ 'Viejo Cómbo': [{ year: 1962, countryCode: 'BR', titles: ['Disco 3', 'Tema 3'] }], 'Sin Fecha': [], Nadie: [] });
    expect(new Crates(() => join(dir, 'no-existe.sqlite'), async () => ({ status: 200 })).past(['X'])).toEqual({});
  });

  it('un disco con muchos géneros a la vez no acredita ninguno', () => {
    const db = new DatabaseSync(file);
    db.exec(`INSERT INTO tag VALUES(3,'Rock'),(4,'Pop'); INSERT INTO disc VALUES(5,'De Todo','Mezcla','KR',1,1994,NULL,'1,3,4','ccccccccccc\t200\tTema'); INSERT INTO dig VALUES(1,'KR',7,5,1994),(0,'KR',7,5,1994);`);
    db.close();
    const { crates } = open();
    expect(crates.dig({ countryCode: 'KR', tags: ['hip hop'] })).toEqual([]);
    expect(crates.dig({ countryCode: 'KR' })).toHaveLength(1);
    crates.close();
    const undo = new DatabaseSync(file);
    undo.exec('DELETE FROM dig WHERE disc = 5; DELETE FROM disc WHERE id = 5;');
    undo.close();
  });

  it('da la vuelta al llegar al final, y sin época admite discos sin año', () => {
    const { crates } = open();
    expect(crates.dig({ countryCode: 'BR', tags: ['bossa nova'] }).map((d) => d.id).sort()).toEqual([3, 4]);
    expect(crates.dig({ countryCode: 'BR', years: { from: 1960, to: 1969 } }).map((d) => d.id)).toEqual([3]);
  });

  it('el país probable solo entra si se admite, al final y marcado', () => {
    const { crates } = open();
    expect(crates.dig({ countryCode: 'JP' })).toHaveLength(1);
    const both = crates.dig({ countryCode: 'JP', guesses: true });
    expect(both.map((d) => [d.artist, d.countryGuessed])).toEqual([['Microphone Pager', undefined], ['Rapero Dudoso', true]]);
    // Sin país se recorren los de todo el mundo, solo con lo comprobado.
    expect(crates.dig({}).map((d) => d.id).sort()).toEqual([1, 3, 4]);
  });

  it('recuerda si un vídeo existe, pero no un corte de red', async () => {
    const gone = open(404);
    expect(await gone.crates.alive('aaaaaaaaaa1')).toBe(false);
    await gone.crates.alive('aaaaaaaaaa1');
    expect(gone.fetcher).toHaveBeenCalledTimes(1);
    const busy = open(429);
    await busy.crates.alive('aaaaaaaaaa1');
    await busy.crates.alive('aaaaaaaaaa1');
    expect(busy.fetcher).toHaveBeenCalledTimes(2);
    expect(await busy.crates.alive('../etc')).toBe(false);
  });

  it('limpia lo que llega de la interfaz', () => {
    expect(cleanCrateQuery({ countryCode: 'jp', countries: ['cl', 5, 'xxx'], tags: ['a', 3], years: { from: '1', to: 2 }, limit: 9999 }))
      .toEqual({ countryCode: 'JP', countries: ['CL'], tags: ['a'], years: undefined, guesses: false, limit: 200 });
  });
});

describe('consultas que no paran la app', () => {
  it('sellos y arqueología van por índice, sin recorrer el catálogo', () => {
    const db = new DatabaseSync(file);
    db.exec(`CREATE INDEX disc_label ON disc(label) WHERE label IS NOT NULL;
      INSERT INTO disc VALUES(9,'Orquesta','Salsa','CU',1,1970,'Fania Records','1','ddddddddddd\t200\tTema');
      INSERT INTO dig VALUES(0,'CU',3,9,1970);`);
    db.close();
    const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare');
    const { crates } = open();
    expect(crates.byLabel('fania records').map((d) => d.id)).toEqual([9]);
    expect(crates.byLabel('FANIA').map((d) => d.id)).toEqual([9]);
    expect(crates.byLabel('nadie')).toEqual([]);
    expect(crates.archaeology({ countryCode: 'cu' }).map((d) => d.id)).toEqual([9]);
    const years = crates.archaeology({}).map((d) => d.year!);
    expect(years.length).toBeGreaterThan(1);
    expect(years).toEqual([...years].sort((a, b) => a - b));
    const queries = prepare.mock.calls.map(([sql]) => sql).filter((sql) => /\bdisc\b/.test(sql) && !/artist =/.test(sql));
    prepare.mockRestore();
    const check = new DatabaseSync(file, { readOnly: true });
    const scans = queries.filter((sql) => check.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().some((row) => /^SCAN (d|disc)\b/.test(String(row.detail))));
    check.close();
    expect(scans).toEqual([]);
  });
});
