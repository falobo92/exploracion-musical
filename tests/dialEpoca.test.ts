import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';
import { cleanWikitext, factsOf, pickFacts } from '@/lib/almanac';
import { datedTrack, gatherEra } from '@/lib/eraList';
import type { Found } from '@/lib/sceneSongs';
import { onlyDuring } from '@/lib/relevance';
import { scenesIn, scenesToHear, songYears, spanLabel, type ActiveScene } from '@/lib/timeDial';

vi.mock('@/platform/bridge', () => ({ bridge: {} }));
vi.mock('@/stores/player', () => ({ usePlayer: { getState: () => ({}), setState: () => {} } }));

const found = (artist: string, url: string, year?: number): Found => ({
  want: { code: 'CL', style: 'x' },
  song: { url, page: '', title: url, artist, year },
  track: { id: url, title: url, artist },
});
const scene = (label: string) => ({ countryCode: 'CL', label }) as ActiveScene;

describe('rango del dial', () => {
  it('un año solo busca a su alrededor y un rango, justo lo pedido', () => {
    expect(songYears({ from: 1968, to: 1968 }, 2026)).toEqual({ from: 1964, to: 1972 });
    expect(songYears({ from: 2025, to: 2025 }, 2026)).toEqual({ from: 2021, to: 2026 });
    expect(songYears({ from: 1965, to: 1972 }, 2026)).toEqual({ from: 1965, to: 1972 });
    expect(spanLabel({ from: 1968, to: 1968 })).toBe('1968');
    expect(spanLabel({ from: 1965, to: 1972 })).toBe('1965–1972');
  });
  it('un rango junta las escenas de todos sus años', () => {
    const one = scenesIn({ from: 1950, to: 1950 }).length;
    expect(scenesIn({ from: 1950, to: 1980 }).length).toBeGreaterThan(one);
  });
  it('filtra por país y por estilo, y no deja el país en una sola escena', () => {
    const span = { from: 1968, to: 1968 };
    const chile = scenesToHear(span, 50, { country: 'CL' });
    expect(chile.length).toBeGreaterThan(1);
    expect(chile.every((s) => s.countryCode === 'CL')).toBe(true);
    const style = chile[0].label;
    expect(scenesToHear(span, 50, { country: 'CL', style }).map((s) => s.label)).toEqual([style]);
  });
});

describe('armado de la lista', () => {
  const years = { from: 1964, to: 1972 };

  it('alterna escenas y artistas, y repite artista solo si no hay otros', async () => {
    const stock: Record<string, Found[]> = {
      a: [found('Uno', 'a1'), found('Uno', 'a2'), found('Dos', 'a3')],
      b: [found('Tres', 'b1'), found('Cuatro', 'b2')],
    };
    const seen: string[] = [];
    const tracks = await gatherEra({
      scenes: [scene('a'), scene('b')], count: 5, years, onTrack: (t) => seen.push(t.id),
      find: async (s, skip) => stock[s.label].find((f) => !skip.has(f.song.url)) ?? null,
    });
    expect(tracks.map((t) => t.id)).toEqual(['a1', 'b1', 'b2', 'a3', 'a2']);
    expect(seen).toEqual(tracks.map((t) => t.id));
  });
  it('nunca entra una grabación anterior, y el año de reedición no se muestra', () => {
    expect(datedTrack(found('A', 'u', 1950), years)).toBeNull();
    expect(datedTrack(found('A', 'u', 2004), years)?.year).toBeUndefined();
    expect(datedTrack(found('A', 'u', 1968), years)?.year).toBe('1968');
  });
  it('se detiene cuando se pide, y si no hay nada queda vacía', async () => {
    const find = vi.fn(async () => found('A', 'u'));
    expect(await gatherEra({ scenes: [scene('a')], count: 10, years, find, onTrack: () => {}, alive: () => false })).toEqual([] as Track[]);
    expect(find).not.toHaveBeenCalled();
    expect(await gatherEra({ scenes: [scene('a')], count: 10, years, find: async () => null, onTrack: () => {} })).toEqual([]);
  });
});

const PAGE = `{{año}}
== Acontecimientos ==
=== Enero ===
* [[5 de enero]]: en [[Checoslovaquia]] comienza la [[Primavera de Praga]].<ref>{{cita web|url=x}}</ref>
* 2 de marzo
** Es fundado el diario ''[[El Mercurio de Calama]]'' en el norte del país.
* [[7 de abril]]: se celebra el [[Festival de Viña|gran festival de la canción]] en la ciudad.
* corto
== Música ==
=== Noticias ===
* Se crea el sello discográfico [[Fania Records|Fania]], dedicado a la salsa {{esd}} en Nueva York.
* {{AP|Anexo:Música en 1968}}
* En el siglo {{siglo|XX||s}} nace una canción que todos cantan en la calle.
=== Álbumes ===
* [[Aretha Franklin]]: ''[[Lady Soul]]''.
== Nacimientos ==
* [[1 de enero]]: nace una persona muy conocida en alguna ciudad.`;

describe('efemérides', () => {
  it('deja las frases limpias, sin discos, nacimientos ni plantillas', () => {
    const facts = pickFacts(PAGE);
    expect(facts[0]).toBe('Se crea el sello discográfico Fania, dedicado a la salsa en Nueva York.');
    expect(facts).toContain('5 de enero: en Checoslovaquia comienza la Primavera de Praga.');
    expect(facts).toContain('2 de marzo: Es fundado el diario El Mercurio de Calama en el norte del país.');
    expect(facts.join(' ')).not.toMatch(/\[\[|\{\{|<ref|Aretha|nace una persona|siglo/);
    expect(cleanWikitext('[http://x.org Sitio oficial] del festival')).toBe('Sitio oficial del festival');
  });
  it('pide el artículo del país y cita de dónde sale', async () => {
    const pages = vi.fn(async () => [{ title: 'Anexo:Chile en 1961', lang: 'es' as const, url: 'https://es.wikipedia.org/wiki/x', text: PAGE }]);
    const bridge = { knowledge: { pages } } as unknown as AtlasBridge;
    const facts = await factsOf(bridge, { from: 1961, to: 1961 }, 'Chile');
    expect(pages).toHaveBeenCalledWith({ lang: 'es', titles: ['Chile en 1961'], text: true });
    expect(facts[0]).toMatchObject({ year: 1961, source: 'Chile en 1961', url: 'https://es.wikipedia.org/wiki/x' });
    expect(facts.length).toBeLessThanOrEqual(6);
  });
  it('sin artículo no inventa, y sin respuesta lo dice como fallo', async () => {
    const empty = { knowledge: { pages: async () => [] } } as unknown as AtlasBridge;
    expect(await factsOf(empty, { from: 1962, to: 1962 }, 'Kenia')).toEqual([]);
    const down = { knowledge: { pages: async () => { throw new Error('503'); } } } as unknown as AtlasBridge;
    await expect(factsOf(down, { from: 1963, to: 1963 })).rejects.toThrow();
  });
});

describe('de qué época es una canción', () => {
  const dated = (year?: string) => ({ song: { url: 'u', page: '', title: 'x', artist: 'y' }, track: { id: 'i', title: 'x', artist: 'y', year }, want: { code: 'DE', style: 'Krautrock' } }) as Found;
  it('la que salió pocos años después no entra; la reeditada décadas más tarde, sí y sin ese año', () => {
    const years = { from: 1964, to: 1972 };
    expect(datedTrack(dated('1975'), years)).toBeNull();
    expect(datedTrack(dated('1960'), years)).toBeNull();
    expect(datedTrack(dated('1970'), years)?.year).toBe('1970');
    expect(datedTrack(dated('2009'), years)).toMatchObject({ id: 'i' });
    expect(datedTrack(dated('2009'), years)?.year).toBeUndefined();
  });
  it('sin fecha, solo vale quien no pudo grabar en otra época', () => {
    const years = { from: 1970, to: 1978 };
    expect(onlyDuring({ type: 'Person', begin: '1940' }, years)).toBe(false);
    expect(onlyDuring({ type: 'Group', begin: '1968', end: '1980' }, years)).toBe(true);
    expect(onlyDuring({ type: 'Group', begin: '1968', end: '2010' }, years)).toBe(false);
  });
});
