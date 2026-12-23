import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '../src/shared/bridge';
import type { AccountsState, Track } from '../src/shared/types';
import { genreId } from '../src/shared/genreTree';
import { LocalCatalog, distinctiveName } from '../src/renderer/src/lib/catalog';
import { discover, EMPTY_CRITERIA, planTargets } from '../src/renderer/src/lib/discovery';
import { identifyArtists, identityKey } from '../src/renderer/src/lib/identity';
import { interpret } from '../src/renderer/src/lib/interpret';
import { genreFit } from '../src/renderer/src/lib/relevance';

const b36 = (n: number) => n.toString(36);
const channel = (c: string) => c.repeat(22);
/** Dos países, tres géneros (jazz, rock, cumbia) y dos lugares; el segundo, de una región. */
const text = [
  'atlas-artistas 1 2026-12-21 8',
  ['jazz', 'rock', 'cumbia'].map((g) => b36(Number(genreId(g)!.slice(1)))).join(','),
  'La Paz|Hanga Roa~rapa-nui',
  '#BO',
  `Los Kjarkas de Prueba|9|${b36(171)}||0|2|${b36(101)}|${channel('a')}`,
  `Wara Imaginaria|9|${b36(173)}||0|1|${b36(102)}|`,
  `Luna|0|${b36(150)}||0|2|${b36(103)}|`,
  `Homónimo Repetido|a|${b36(150)}||0|2|${b36(104)}|`,
  `Ciudadana Lejana|c|${b36(150)}|||2|${b36(105)}|`,
  `Fénix|9|${b36(150)}||0|2|${b36(108)}|${channel('f')}`,
  '#CL',
  `Matato'a de Prueba;Matatoa|9|${b36(196)}||1||${b36(106)}|`,
  `Jazzista Santiaguino|0|${b36(140)}|${b36(190)}||0|${b36(107)}|`,
  '',
].join('\n');
const catalog = new LocalCatalog(text, () => 0.5);
const names = (query: Parameters<LocalCatalog['artists']>[0]) => catalog.artists(query).map((a) => a.name).sort();

describe('catálogo de artistas de la app', () => {
  it('lee países, épocas, lugares y estilos', () => {
    expect([catalog.size, catalog.countries, catalog.count('BO'), catalog.count('CL'), catalog.count('XX')]).toEqual([8, 2, 6, 2, 0]);
    const [wara] = catalog.artists({ countryCode: 'BO', tags: ['rock'] });
    expect(wara).toMatchObject({ name: 'Wara Imaginaria', countryCode: 'BO', area: 'La Paz', type: 'Group', begin: '1973', wikidataId: 'Q102', source: 'wikidata' });
    expect(() => new LocalCatalog('<!doctype html>')).toThrow();
  });

  it('busca por país, estilo, región y época', () => {
    expect(names({ countryCode: 'BO', tags: ['cumbia'] })).toEqual(['Ciudadana Lejana', 'Fénix', 'Los Kjarkas de Prueba']);
    expect(names({ countryCode: 'CL', region: 'rapa-nui' })).toEqual(["Matato'a de Prueba"]);
    expect(names({ countryCode: 'BO', tags: ['rock'], groupsOnly: true, beginFrom: 1980 })).toEqual([]);
    expect(names({ tags: ['jazz'] })).toEqual(['Jazzista Santiaguino']);
    // Un estilo que no se conoce no se responde con cualquiera.
    expect(names({ countryCode: 'BO', tags: ['estilo inventado'] })).toEqual([]);
  });

  it('no ofrece a quien podría confundirse con otro', () => {
    const all = names({ countryCode: 'BO' });
    expect(all).not.toContain('Luna');
    expect(all).not.toContain('Homónimo Repetido');
    // Un nombre corto que en Wikidata lleva uno solo, y con música publicada, sí vale.
    expect(new LocalCatalog(text.replace('Luna|0|', 'Luna|8|')).artists({ countryCode: 'BO' }).map((a) => a.name)).toContain('Luna');
  });

  it('identifica por canal, por ficha o por un nombre único; ante otro canal, solo si el nombre no lo llevaría otro', () => {
    const id = (lookup: Parameters<LocalCatalog['identify']>[0][number]) => catalog.identify([lookup])[identityKey(lookup.name)]?.[0]?.wikidataId;
    expect(id({ name: 'Otro nombre', youtubeId: `UC${channel('a')}` })).toBe('Q101');
    expect(id({ name: 'cualquiera', wikidataId: 'Q106' })).toBe('Q106');
    expect(id({ name: 'Matatoa' })).toBe('Q106');
    expect(id({ name: 'Homónimo Repetido' })).toBeUndefined();
    // YouTube Music casi nunca usa el canal que anota Wikidata.
    expect(id({ name: 'Los Kjarkas de Prueba', youtubeId: `UC${channel('z')}` })).toBe('Q101');
    expect(id({ name: 'Fénix', youtubeId: `UC${channel('z')}` })).toBeUndefined();
    expect(catalog.identify([{ name: 'Ciudadana Lejana' }])[identityKey('Ciudadana Lejana')][0]).toMatchObject({ countryCode: undefined, countryHint: 'BO' });
  });

  it('deja el índice hecho por tramos, con respiros, y responde lo mismo que de una vez', async () => {
    const line = text.split('\n').find((l) => l.startsWith('Luna|'))!;
    const many = `${text.trimEnd()}\n#PE\n${Array.from({ length: 4000 }, (_, i) => line.replace('Luna', `Nombre inventado ${i}`)).join('\n')}`;
    const slow = new LocalCatalog(many);
    let rests = 0;
    await slow.prepare(async () => { rests++; });
    expect(rests).toBeGreaterThanOrEqual(2);
    const asked = [{ name: 'Matatoa' }, { name: 'Nombre inventado 3999' }];
    expect(slow.identify(asked)).toEqual(new LocalCatalog(many).identify(asked));
    expect(Object.keys(slow.identify(asked))).toHaveLength(2);
    await slow.prepare(async () => { rests = -1; });
    expect(rests).not.toBe(-1);
  });

  it('distingue nombres que nadie más llevaría', () => {
    for (const name of ['Mulatu Astatke', 'Tinariwen Ensemble', 'Violeta Parra', '宇多田ヒカル']) expect(distinctiveName(name), name).toBe(true);
    for (const name of ['Juice', 'Los Reyes', 'The Band', 'DJ Max', 'Luna']) expect(distinctiveName(name), name).toBe(false);
  });
});

const asBridge = (c: LocalCatalog): NonNullable<AtlasBridge['catalog']> => ({ artists: async (q) => c.artists(q), identify: async (a) => c.identify(a) });
const down = vi.fn(async () => { throw new Error('503'); });

describe('con MusicBrainz y Wikidata caídos', () => {
  it('identifica sin red a quien no admite dudas y deja el resto pendiente', async () => {
    down.mockClear();
    const bridge = { catalog: asBridge(catalog), musicbrainz: { identify: down }, wikidata: { identify: down } } as unknown as AtlasBridge;
    const found = await identifyArtists(bridge, ['Wara Imaginaria', 'Ciudadana Lejana', 'Luna']);
    expect(found.get(identityKey('Wara Imaginaria'))?.[0].countryCode).toBe('BO');
    expect(found.get(identityKey('Ciudadana Lejana'))).toBeNull();
    expect(found.get(identityKey('Luna'))).toBeNull();
    expect(JSON.stringify(down.mock.calls)).not.toContain('Wara');
  });

  it('una exploración sigue trayendo músicos comprobados del país', async () => {
    const song = (artist: string): Track => ({ id: `yt:${artist}`, videoId: artist.slice(0, 11), title: `Tema de ${artist}`, artist, kind: 'song', views: 5000, origin: 'ytm-search' });
    const bridge = {
      catalog: asBridge(catalog),
      musicbrainz: { artists: down, identify: down, recordings: down, areaCountries: down },
      wikidata: { artists: down, identify: down },
      ytm: {
        search: async (q: string) => (/Kjarkas|Wara/.test(q) ? [song(q)] : []),
        artistSongs: async (name: string) => [song(name)],
        searchPlaylists: async () => [],
        playlistTracks: async () => [],
        radio: async () => [],
      },
    } as unknown as AtlasBridge;
    const accounts = { spotify: { connected: false } } as AccountsState;
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, countryCode: 'BO', count: 5 }, { bridge, accounts }, () => 0.5);
    expect(tracks.map((t) => t.artist)).toEqual(expect.arrayContaining(['Los Kjarkas de Prueba', 'Wara Imaginaria']));
    expect(tracks.every((t) => t.countryCode === 'BO' && t.countrySource === 'wikidata' && !t.countryUnchecked)).toBe(true);
    expect(log.catalog?.length).toBeGreaterThan(0);
  });
});

it('un estilo que no está en la lista del país se busca como tal, no el país entero', () => {
  expect(planTargets({ ...EMPTY_CRITERIA, countryCode: 'BO', scene: 'Estilo raro' }, null)).toEqual([
    { query: 'Estilo raro Bolivia', countryCode: 'BO', tags: ['Estilo raro'], label: 'Estilo raro' },
  ]);
});

describe('el catálogo que se entrega', () => {
  const start = performance.now();
  const real = new LocalCatalog(readFileSync('src/renderer/src/data/artists.generated.txt', 'utf8'));
  const load = performance.now() - start;
  const country = (name: string) => real.identify([{ name }])[identityKey(name)]?.[0]?.countryCode;

  it('cubre el mundo y carga rápido', () => {
    expect(real.size).toBeGreaterThan(60_000);
    expect(real.countries).toBeGreaterThan(190);
    expect(load).toBeLessThan(1500);
  });

  it('acierta con músicos conocidos y no cuela a quien no lo es', () => {
    expect([country('Tinariwen'), country('Mulatu Astatke'), country('Los Kjarkas'), country('Violeta Parra')]).toEqual(['ML', 'ET', 'BO', 'CL']);
    for (const name of ['Pablo Neruda', 'Joaquin Phoenix']) expect(country(name), name).toBeUndefined();
  });

  it('tiene músicos con nombre inconfundible para escenas poco conocidas', () => {
    for (const code of ['ML', 'ET', 'BO', 'GE', 'ID', 'MG', 'MN']) expect(real.artists({ countryCode: code, limit: 40 }).length, code).toBeGreaterThan(20);
  });
});

describe('estilos de pocos y frases con dos estilos', () => {
  const real = new LocalCatalog(readFileSync('src/renderer/src/data/artists.generated.txt', 'utf8'), () => 0.5);

  it('reconoce estilos locales y los nombra una sola vez, como se pidieron', () => {
    for (const [code, style] of [['BR', 'manguebeat'], ['VE', 'gaita'], ['DO', 'dembow'], ['CO', 'champeta'], ['HT', 'kompa'], ['PH', 'opm']]) {
      expect(genreId(style), style).toBeTruthy();
      expect(real.artists({ countryCode: code, tags: [style], limit: 5 }).length, `${code} ${style}`).toBeGreaterThan(0);
    }
    const tags = real.artists({ countryCode: 'BR', tags: ['manguebeat'] }).find((a) => a.name === 'Mundo Livre S/A')!.tags;
    expect(tags).toEqual(['manguebeat']);
  });

  it('«cumbia psicodélica» cuenta como dos estilos y prefiere a quien hace los dos', () => {
    expect(interpret('cumbia psicodélica peruana').mixed).toBe(true);
    expect(interpret('cumbia peruana').mixed).toBeFalsy();
    expect(genreFit(['cumbia', 'psychedelic rock'], ['cumbia', 'psychedelic'])).toBeGreaterThan(genreFit(['cumbia'], ['cumbia', 'psychedelic']));
  });
});
