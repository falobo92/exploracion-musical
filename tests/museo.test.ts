import { describe, expect, it, vi } from 'vitest';
import { archiveArt, parseArchiveSearch, type ArchiveSummary } from '@shared/archiveOrg';
import type { ArchaeologyBridge, ArchaeologyItem } from '@/lib/archaeology';
import { arrange, countryTerms, queryParts, readMuseumQuery, searchMuseum, withoutPart } from '@/lib/museumSearch';

const said = (text: string) => queryParts(readMuseumQuery(text)).map((part) => part.text).join(', ');

describe('lo que el museo entiende sin IA', () => {
  it.each([
    ['chile', ['CL'], undefined],
    ['música chilena', ['CL'], undefined],
    ['de Perú', ['PE'], undefined],
    ['1930', [], { from: 1930, to: 1930 }],
    ['años 50', [], { from: 1950, to: 1959 }],
    ['años 30', [], { from: 1930, to: 1939 }],
    ['1920 a 1935', [], { from: 1920, to: 1935 }],
    ['son cubano 1940s', ['CU'], { from: 1940, to: 1949 }],
    ['discos de chile', ['CL'], undefined],
  ])('«%s»', (text, countries, years) => {
    const query = readMuseumQuery(text);
    expect(query.countries).toEqual(countries);
    expect(query.years).toEqual(years);
    expect(query.words).toBe('');
  });

  it('combina estilo, país y época, y no deduce países del estilo', () => {
    expect(readMuseumQuery('tango 1930')).toMatchObject({ countries: [], room: 'tango', years: { from: 1930, to: 1930 } });
    expect(said('cumbia colombiana años 60')).toBe('Cumbia, Colombia, años 60');
    expect(said('chile, años 50')).toBe('Chile, años 50');
    expect(readMuseumQuery('jazz chileno').room).toBeUndefined();
  });

  it('reconoce sellos conocidos y deja lo demás como nombre', () => {
    expect(readMuseumQuery('Discos Fuentes')).toMatchObject({ label: 'Discos Fuentes', words: '' });
    expect(readMuseumQuery('Violeta Parra')).toMatchObject({ words: 'violeta parra', countries: [] });
    expect(readMuseumQuery('Odeon chile')).toMatchObject({ words: 'odeon', countries: ['CL'] });
  });

  it('quita una parte, y sin ninguna no queda búsqueda', () => {
    const query = readMuseumQuery('chile años 50');
    const without = withoutPart(query, 'years')!;
    expect(without).toMatchObject({ countries: ['CL'], years: undefined });
    expect(withoutPart(without, 'countries')).toBeNull();
  });

  it('pregunta al archivo por el país y su gentilicio', () => {
    expect(countryTerms('CL')).toEqual(expect.arrayContaining(['chile', 'chileno', 'chilena']));
    expect(countryTerms('PE')).toEqual(expect.arrayContaining(['peru', 'peruano', 'peruvian']));
  });
});

describe('etiqueta de disco o portada', () => {
  it('solo los ítems del Great 78 llevan foto de etiqueta', () => {
    expect(archiveArt('78_la-cumparsita_gbia1')).toBe('label');
    expect(archiveArt('otro', ['78rpm', 'georgeblood'])).toBe('label');
    expect(archiveArt('lp_chile-monitor', ['album_recordings', 'unlockedrecordings'])).toBe('cover');
    // En «78rpm» también suben recopilaciones con su portada.
    expect(archiveArt('mpcl063078', ['78rpm'])).toBe('cover');
  });

  it('se decide con todas las colecciones del ítem, no solo la primera', () => {
    const [entry] = parseArchiveSearch({ response: { docs: [{ identifier: 'disco', collection: ['78rpm', 'georgeblood'] }] } });
    expect(entry.art).toBe('label');
  });
});

const entry = (id: string, title: string, more: Partial<ArchiveSummary> = {}): ArchiveSummary => ({
  id, title, artist: 'Desconocido', year: 1950, collection: 'unlockedrecordings', imageUrl: `https://archive.org/services/img/${id}`, detailsUrl: 'https://archive.org/', ...more,
});

describe('una sola búsqueda en las tres salas', () => {
  const bridge: ArchaeologyBridge = {
    archive: {
      search: vi.fn(async () => [
        entry('lp_musica', 'Monitor Presents The Music Of Chile', { year: 1961 }),
        entry('78_bean_gbia1', 'Chile Bean', { year: 1920 }),
        entry('78_parra_gbia2', 'El sacristán', { artist: 'Violeta Parra', creators: ['Violeta Parra'], year: 1955, collection: 'georgeblood' }),
      ]),
    },
    catalog: { artists: vi.fn(async () => [{ name: 'Violeta Parra' }] as never) },
    crates: {
      archaeology: vi.fn(async () => [
        { id: 1, artist: 'Violeta Parra', title: 'El sacristán', year: 1956, countryCode: 'CL', tags: [], songs: [] },
        { id: 2, artist: 'Otro', title: 'De fuera', year: 1970, countryCode: 'AR', tags: [], songs: [] },
      ]),
    },
    musicbrainz: { archivalReleases: vi.fn(async () => { throw new Error('caída'); }) },
  };

  it('da música de Chile, no títulos con la palabra, sin duplicados y con su motivo', async () => {
    const found = await searchMuseum(readMuseumQuery('chile'), bridge);
    expect(found.map((i) => i.title)).toEqual(['El sacristán', 'Monitor Presents The Music Of Chile']);
    expect(found.every((i) => i.countryCode === 'CL')).toBe(true);
    expect(found[0].proof).toContain('consta de Chile');
    expect(found[0].evidence.map((e) => e.label)).toEqual(expect.arrayContaining(['Discogs #1', 'Internet Archive (georgeblood)']));
    expect(found[0].art).toBe('label');
    expect(found[1].art).toBe('cover');
  });

  it('con época pedida, lo de otros años no entra', async () => {
    const found = await searchMuseum(readMuseumQuery('chile años 60'), bridge);
    expect(found.map((i) => i.year)).toEqual([1961]);
  });

  it('si ninguna fuente contesta, se dice', async () => {
    const down: ArchaeologyBridge = { archive: { search: async () => { throw new Error('caída'); } } };
    await expect(searchMuseum(readMuseumQuery('chile'), down)).rejects.toThrow('Ninguna de las fuentes');
  });
});

describe('orden', () => {
  const item = (title: string, year?: number, countryCode?: string) => ({ id: title, title, year, countryCode }) as ArchaeologyItem;
  const list = [item('b', 1950, 'PE'), item('sin'), item('a', 1930, 'CL'), item('c', 1970, 'CL')];
  const titles = (sort: Parameters<typeof arrange>[1]) => arrange(list, sort).map((g) => [g.name, g.items.map((i) => i.title).join('')]);

  it('por año en los dos sentidos, con lo no fechado al final', () => {
    expect(titles('year-asc')).toEqual([['', 'abcsin']]);
    expect(titles('year-desc')).toEqual([['', 'cbasin']]);
    expect(titles('relevance')).toEqual([['', 'bsinac']]);
  });

  it('por país, agrupado y en orden alfabético', () => {
    expect(titles('country')).toEqual([['Chile', 'ac'], ['Perú', 'b'], ['Sin país comprobado', 'sin']]);
  });
});
