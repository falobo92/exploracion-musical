import { describe, expect, it, vi } from 'vitest';
import { wikiScene } from '@shared/wikiScene';

const json = (body: unknown) => new Response(JSON.stringify(body));
const members = (...categorymembers: Array<{ ns: number; title: string }>) => json({ query: { categorymembers } });
const article = (title: string) => ({ ns: 0, title });
const category = (title: string) => ({ ns: 14, title });
const page = (title: string, ...categories: string[]) => ({ title, categories: categories.map((title) => ({ title })) });
const pages = (...pages: Array<ReturnType<typeof page> & { pageprops?: { wikibase_item: string } }>) => json({ query: { pages } });
const esYear = (year: number) => `Categoría:Grupos de música formados en ${year}`;
const enYear = (year: number) => `Category:Musical groups established in ${year}`;
const chile = { countryCode: 'CL', genre: 'rock' };

describe('wikiScene', () => {
  it('cruza la escena chilena en ambos idiomas, recorre un nivel y conserva las fichas sin año', async () => {
    const fetchFn = vi.fn(async (url: string, _init?: { headers?: Record<string, string>; signal?: AbortSignal }) => {
      const { hostname, searchParams: p } = new URL(url);
      if (p.has('cmtitle')) {
        switch (p.get('cmtitle')) {
          case 'Categoría:Grupos de rock de Chile':
            return members(article('Hesse Kassel (banda)'), article('Pegotes'), article('Sin fecha'), category('Categoría:Grupos de indie rock de Chile'));
          case 'Categoría:Grupos de indie rock de Chile':
            return members(article('Candelabro (banda)'), category('Categoría:Otro nivel'));
          case 'Category:Chilean rock music groups':
            return members(article('Hesse Kassel (band)'), article('Another Band'));
          default:
            return members();
        }
      }
      if (hostname === 'es.wikipedia.org') {
        return pages(
          { ...page('Hesse Kassel (banda)', esYear(2022)), pageprops: { wikibase_item: 'Q12345' } },
          page('Candelabro (banda)', esYear(2021)),
          page('Pegotes', esYear(1994)),
          page('Sin fecha', 'Categoría:Álbumes de 2022'),
        );
      }
      return pages(page('Hesse Kassel (band)', enYear(2022)), page('Another Band', enYear(2026)));
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    try {
      const result = await wikiScene(fetchFn, { ...chile, formedFrom: 2020, formedTo: 2026 }, 'Atlas/Test');
      expect(result).toEqual([
        { name: 'Hesse Kassel', title: 'Hesse Kassel (banda)', url: 'https://es.wikipedia.org/wiki/Hesse_Kassel_(banda)', lang: 'es', formed: 2022, wikidataId: 'Q12345' },
        { name: 'Candelabro', title: 'Candelabro (banda)', url: 'https://es.wikipedia.org/wiki/Candelabro_(banda)', lang: 'es', formed: 2021 },
        { name: 'Another Band', title: 'Another Band', url: 'https://en.wikipedia.org/wiki/Another_Band', lang: 'en', formed: 2026 },
        { name: 'Sin fecha', title: 'Sin fecha', url: 'https://es.wikipedia.org/wiki/Sin_fecha', lang: 'es' },
      ]);
      for (const [url, init] of fetchFn.mock.calls) {
        const { hostname, searchParams: p } = new URL(url);
        expect(p.get('origin')).toBe('*');
        expect(init?.headers).toEqual({ 'User-Agent': 'Atlas/Test', 'Api-User-Agent': 'Atlas/Test' });
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        if (p.has('titles')) {
          expect(p.get('prop')).toBe('categories|pageprops');
          expect(p.get('ppprop')).toBe('wikibase_item');
        }
        if (p.has('clcategories') && hostname === 'es.wikipedia.org') {
          expect(p.get('titles')?.split('|')).toContain('Candelabro (banda)');
          expect(p.get('clcategories')?.split('|')).toContain(esYear(2021));
        }
        if (p.has('clcategories') && hostname === 'en.wikipedia.org') {
          expect(p.get('clcategories')?.split('|')).toContain(enYear(2026));
        }
      }
      expect(fetchFn.mock.calls.every(([url]) => !url.includes('Otro+nivel'))).toBe(true);
      expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(8);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recupera fechas fuera de la ventana de clcategories cuando queda margen y filtra ambos extremos', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const { hostname, searchParams: p } = new URL(url);
      if (hostname === 'en.wikipedia.org') return members();
      if (p.get('cmtitle') === 'Categoría:Grupos de pop de Chile') {
        return members(article('Antiguo'), article('Nuevo'), article('Futuro'), article('Sin fecha'));
      }
      if (p.has('clcategories')) return pages(page('Nuevo', esYear(2020)), page('Futuro', esYear(2025)));
      return pages(page('Antiguo', esYear(1965)), page('Sin fecha'));
    });
    const result = await wikiScene(fetchFn, { ...chile, genre: 'pop', formedFrom: 2020, formedTo: 2024 });
    expect(result.map(({ name, formed }) => ({ name, formed }))).toEqual([
      { name: 'Nuevo', formed: 2020 }, { name: 'Sin fecha', formed: undefined },
    ]);
    expect(fetchFn.mock.calls.some(([url]) => {
      const p = new URL(url).searchParams;
      return p.get('titles') === 'Antiguo|Sin fecha' && !p.has('clcategories');
    })).toBe(true);
  });

  it('para Tropicália consulta músicos y bandas en portugués e inglés, sin recorrer categorías de discos', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const { hostname, searchParams: p } = new URL(url);
      switch (p.get('cmtitle')) {
        case 'Categoria:Bandas de tropicalismo':
          return members(article('Os Brazões'), article('Os Mutantes'), category('Categoria:Álbuns de Os Mutantes'));
        case 'Category:Tropicalia musicians':
          return members(category('Category:Tropicalia guitarists'), category('Category:Tropicalia singers'), category('Category:Tropicália albums'));
        case 'Category:Tropicalia guitarists':
          return members(article('Gilberto Gil'));
        case 'Category:Tropicalia singers':
          return members(article('Gilberto Gil'), article('Ronnie Von'));
      }
      return hostname === 'pt.wikipedia.org' ? pages(page('Os Mutantes', 'Categoria:Bandas formadas em 1966')) : pages();
    });
    const result = await wikiScene(fetchFn, { countryCode: 'BR', genre: 'tropicalismo' });
    expect(result).toEqual([
      { name: 'Os Mutantes', title: 'Os Mutantes', url: 'https://pt.wikipedia.org/wiki/Os_Mutantes', lang: 'pt', formed: 1966 },
      { name: 'Os Brazões', title: 'Os Brazões', url: 'https://pt.wikipedia.org/wiki/Os_Braz%C3%B5es', lang: 'pt' },
      { name: 'Gilberto Gil', title: 'Gilberto Gil', url: 'https://en.wikipedia.org/wiki/Gilberto_Gil', lang: 'en' },
      { name: 'Ronnie Von', title: 'Ronnie Von', url: 'https://en.wikipedia.org/wiki/Ronnie_Von', lang: 'en' },
    ]);
    const categories = fetchFn.mock.calls.map(([url]) => new URL(url).searchParams.get('cmtitle')).filter(Boolean);
    expect(categories).toEqual(expect.arrayContaining(['Categoria:Bandas de tropicalismo', 'Category:Tropicalia musicians', 'Category:Tropicalia guitarists', 'Category:Tropicalia singers']));
    expect(categories).not.toContain('Category:Tropicália albums');
    expect(categories).not.toContain('Categoria:Álbuns de Os Mutantes');
  });

  it.each([
    ['AR', 'indie rock', 'Grupos de indie rock de Argentina', 'Argentine indie rock groups'],
    ['MX', 'punk', 'Grupos de punk rock de México', 'Mexican punk rock groups'],
    ['CO', 'heavy metal', 'Grupos de heavy metal de Colombia', 'Colombian heavy metal musical groups'],
    ['PE', 'rock alternativo', 'Grupos de rock alternativo de Perú', 'Peruvian alternative rock groups'],
    ['ES', 'electrónica', 'Grupos de música electrónica de España', 'Spanish electronic music groups'],
    ['US', 'hip hop', 'Grupos de hip hop de Estados Unidos', 'American hip hop groups'],
    ['GB', 'pop', 'Grupos de pop del Reino Unido', 'British pop music groups'],
  ])('construye categorías de %s y %s', async (countryCode, genre, es, en) => {
    const fetchFn = vi.fn(async (_url: string) => members());
    expect(await wikiScene(fetchFn, { countryCode, genre })).toEqual([]);
    expect(fetchFn.mock.calls.map(([url]) => new URL(url).searchParams.get('cmtitle'))).toEqual([
      `Categoría:${es}`, `Category:${en}`,
    ]);
  });

  it('limita el total de peticiones y divide los títulos en lotes de hasta 50', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const p = new URL(url).searchParams;
      if (p.has('cmtitle')) return members(...Array.from({ length: 165 }, (_, i) => article(`Banda ${i}`)));
      return pages();
    });
    const result = await wikiScene(fetchFn, { ...chile, genre: 'pop', formedFrom: 2020 });
    expect(fetchFn).toHaveBeenCalledTimes(8);
    const batches = fetchFn.mock.calls.map(([url]) => new URL(url).searchParams).filter((p) => p.has('titles'));
    expect(batches).toHaveLength(6);
    for (const batch of batches) {
      expect(batch.get('titles')?.split('|')).toHaveLength(50);
      expect(batch.get('clcategories')?.split('|')).toHaveLength(50);
    }
    expect(result).toHaveLength(165);
    expect(result.every((artist) => artist.formed === undefined)).toBe(true);
  });

  it('devuelve resultados parciales si la otra Wikipedia falla o la consulta de fechas no responde', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      const { hostname, searchParams: p } = new URL(url);
      if (hostname === 'en.wikipedia.org') throw new Error('red');
      return p.has('cmtitle') ? members(article('Hesse Kassel (banda)')) : new Response(null, { status: 503 });
    });
    expect(await wikiScene(fetchFn, { ...chile, genre: 'pop' })).toEqual([
      { name: 'Hesse Kassel', title: 'Hesse Kassel (banda)', url: 'https://es.wikipedia.org/wiki/Hesse_Kassel_(banda)', lang: 'es' },
    ]);
  });

  it('consulta ambos idiomas en paralelo y devuelve lo obtenido tras 3 s aunque fetch ignore el aborto', async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const fetchFn = vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
        signals.push(init!.signal!);
        const { hostname, searchParams: p } = new URL(url);
        if (hostname === 'es.wikipedia.org' && p.has('cmtitle')) return members(article('Cámara Chilena de la Destrucción'));
        return new Promise<Response>(() => {});
      });
      const pending = wikiScene(fetchFn, { ...chile, genre: 'pop' });
      expect(fetchFn).toHaveBeenCalledTimes(2);
      const finished = vi.fn();
      void pending.then(finished);
      await vi.advanceTimersByTimeAsync(2999);
      expect(finished).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual([
        { name: 'Cámara Chilena de la Destrucción', title: 'Cámara Chilena de la Destrucción', url: 'https://es.wikipedia.org/wiki/C%C3%A1mara_Chilena_de_la_Destrucci%C3%B3n', lang: 'es' },
      ]);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(fetchFn).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('omite búsquedas sin categoría conocida o con un período inválido', async () => {
    const fetchFn = vi.fn(async (_url: string) => members());
    expect(await wikiScene(fetchFn, { ...chile, genre: 'constructor' })).toEqual([]);
    expect(await wikiScene(fetchFn, { ...chile, countryCode: 'ZZ' })).toEqual([]);
    expect(await wikiScene(fetchFn, { ...chile, formedFrom: 2025, formedTo: 2020 })).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
