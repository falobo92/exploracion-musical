import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import type { Track } from '@shared/types';

vi.mock('@/lib/ai', () => ({ activeAi: () => null, runAi: vi.fn() }));
const ytm = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@/platform/bridge', () => ({ bridge: { ytm }, errorMessage: String }));
vi.mock('@/stores/player', () => ({ usePlayer: { getState: () => ({ current: () => undefined, wants: false }) }, playerSelection: () => 0 }));
vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));

import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { ERAS, FAMILIES, PSYCHEDELIC, RARE, SCENE_CITY } from '@/data/sceneTraits';
import { buildMadness } from '@/lib/madness';
import { cardsOf, cleanMix, crossOf, describeMix, EMPTY_MIX, familiesOf, isPlain, LAST_YEAR, reach, type Mix } from '@/lib/mix';
import { nextStop, STAY, TRAVEL, type Stop } from '@/lib/roam';
import { useExplore } from '@/stores/explore';

const mix = (patch: Partial<Mix>): Mix => ({ ...EMPTY_MIX, ...patch });
function dice(seed = 11) {
  let n = seed;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}
const never = () => false;
const labels = new Set(Object.values(SCENES).flat().map((s) => s.label));

describe('lo que distingue a las escenas', () => {
  it('toda escena tiene familia, y cada familia tiene rarezas y psicodelia', () => {
    expect([...labels].filter((l) => !familiesOf(l).length)).toEqual([]);
    for (const f of FAMILIES) {
      expect(f.scenes.some((s) => RARE.has(s)), f.id).toBe(true);
      expect(f.scenes.some((s) => PSYCHEDELIC.has(s)), f.id).toBe(true);
    }
  });

  it('todo nombre anotado existe en el atlas', () => {
    const named = [...FAMILIES.flatMap((f) => [...f.scenes]), ...PSYCHEDELIC, ...RARE, ...Object.keys(ERAS), ...Object.keys(SCENE_CITY)];
    expect(named.filter((n) => !labels.has(n))).toEqual([]);
  });
});

describe('la mezcla', () => {
  const styles = (m: Mix) => new Set(cardsOf(m).map((c) => c.style));

  it('las familias suman, los estilos escritos agregan y el carácter restringe', () => {
    const dubby = styles(mix({ families: ['reggae'] }));
    const jazzy = styles(mix({ families: ['jazz'] }));
    expect(styles(mix({ families: ['reggae', 'jazz'] }))).toEqual(new Set([...dubby, ...jazzy]));
    expect([...styles(mix({ styles: ['dub'] }))]).toEqual(['Dub']);
    expect(styles(mix({ families: ['jazz'], styles: ['dub'] }))).toEqual(new Set([...jazzy, 'Dub']));
    const odd = styles(mix({ families: ['rock'], moods: ['rare', 'psych'] }));
    expect(odd.size).toBeGreaterThan(0);
    expect([...odd].every((s) => RARE.has(s) && PSYCHEDELIC.has(s))).toBe(true);
    // Reggae no tiene nada raro y psicodélico a la vez: vale cualquiera de los dos.
    const either = [...styles(mix({ families: ['reggae'], moods: ['rare', 'psych'] }))];
    expect(either.length).toBeGreaterThan(0);
    expect(either.every((s) => RARE.has(s) || PSYCHEDELIC.has(s))).toBe(true);
    expect(cardsOf(mix({ styles: ['Space disco'] }))).toEqual([]);
    expect(reach(mix({ styles: ['dub'] }))).toEqual({ styles: 1, countries: ['JM'] });
  });

  it('en los setenta no hay amapiano', () => {
    const seventies = styles(mix({ years: { from: 1970, to: 1979 } }));
    expect(seventies.has('Amapiano')).toBe(false);
    expect(seventies.has('Krautrock')).toBe(true);
    expect(seventies.has('Cueca')).toBe(true);
  });

  it('se dice con palabras', () => {
    expect(describeMix(EMPTY_MIX)).toBe('Todo el mundo, cualquier época');
    expect(describeMix(mix({ styles: ['Cumbia', 'Dub'], years: { from: 1965, to: 1982 }, moods: ['psych'] }))).toBe('Cumbia y dub, de 1965 a 1982, psicodélico');
    expect(describeMix(mix({ styles: ['Cumbia', 'Dub', 'Ska', 'Molam', 'Fado'] }))).toBe('Cumbia, dub y 3 más');
    expect(describeMix(mix({ years: { from: 1970, to: LAST_YEAR } }))).toBe('Desde 1970');
    expect(describeMix(mix({ years: { from: 1920, to: 1982 }, moods: ['chaos', 'rare'] }))).toBe('Hasta 1982, raro, caótico');
    expect(describeMix(mix({ moods: ['rare'] }))).toBe('Todo el mundo, raro');
    expect(describeMix(mix({ families: ['cumbia', 'reggae'] }))).toBe('Cumbia y salsa, más reggae y dub');
  });

  it('lo guardado se lee sin fiarse', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}]) expect(cleanMix(junk)).toEqual(EMPTY_MIX);
    expect(cleanMix({ families: ['jazz', 'nada', 'jazz'], styles: [' Dub ', 'dub', '', 4, 'x'.repeat(60), 'a', 'b', 'c', 'd', 'e'], years: { from: 1990, to: 1980 }, moods: ['psych', 'feliz'], pace: 'fast' }))
      .toEqual({ families: ['jazz'], styles: ['Dub', 'x'.repeat(40), 'a', 'b', 'c', 'd'], years: null, moods: ['psych'] });
    expect(cleanMix({ years: { from: 1800, to: 1900 } }).years).toBeNull();
    expect(cleanMix({ years: { from: 1965, to: 1982 } }).years).toEqual({ from: 1965, to: 1982 });
    expect(isPlain(mix({ moods: ['chaos'] }))).toBe(true);
    expect(isPlain(mix({ moods: ['rare'] }))).toBe(false);
  });

  it('un cruce lleva un estilo lejos de su patria', () => {
    const random = dice();
    for (let i = 0; i < 50; i++) {
      const card = crossOf(mix({ families: ['reggae'] }), random)!;
      expect(card).toMatchObject({ cross: true });
      expect(card.families).toEqual(['reggae']);
      expect(card.place).not.toBe('JM');
      expect(card.query).toBe(`${card.style} ${countryByCode(card.place)!.name}`.toLowerCase());
    }
    expect(crossOf(mix({ styles: ['Space disco'] }), random)).toMatchObject({ style: 'Space disco', cross: true });
    expect(crossOf(mix({ families: ['cumbia'], years: { from: 1920, to: 1930 } }), random)).toBeNull();
  });
});

describe('el recorrido con mezcla', () => {
  const walk = (m: Mix, steps: number) => {
    const random = dice();
    const seen: string[] = [];
    const stops: Stop[] = [];
    for (let i = 0; i < steps; i++) {
      const stop = nextStop({ seen, heard: never, mix: m, last: stops.at(-1), random })!;
      seen.push(stop.id);
      stops.push(stop);
    }
    return stops;
  };
  const continent = (id: string) => countryByCode(id)!.continent;

  it('cada parada dura cinco segundos', () => expect([STAY, TRAVEL]).toEqual([5000, 1300]));

  it('con caos no repite continente ni familia, y cruza de vez en cuando', () => {
    const stops = walk(mix({ moods: ['chaos'] }), 41);
    stops.slice(1).forEach((s, i) => {
      expect(continent(s.id)).not.toBe(continent(stops[i].id));
      expect(familiesOf(s.style).filter((f) => familiesOf(stops[i].style).includes(f))).toEqual([]);
    });
    expect(stops.some((s) => s.cross)).toBe(true);
  });

  it('con pocas tarjetas no se queda sin propuesta ni repite la anterior', () => {
    expect(walk(mix({ styles: ['dub'] }), 5).map((s) => s.id)).toEqual(['JM', 'JM', 'JM', 'JM', 'JM']);
    const few = walk(mix({ families: ['reggae'] }), 30);
    few.slice(1).forEach((s, i) => expect(s.id).not.toBe(few[i].id));
  });

  it('el estilo sale de la tarjeta', () => {
    for (const s of walk(mix({ families: ['electro'] }), 20)) expect(familiesOf(s.style)).toContain('electro');
  });

  it('solo estilos libres: todas son cruces', () => {
    expect(walk(mix({ styles: ['Space disco'] }), 10).every((s) => s.cross && s.style === 'Space disco')).toBe(true);
  });

  it('si la mezcla activa no tiene tarjetas ni cruces, devuelve null en lugar de caer a estaciones globales', () => {
    const empty = mix({ families: ['electro'], years: { from: 1920, to: 1930 } });
    expect(cardsOf(empty)).toEqual([]);
    expect(nextStop({ seen: [], heard: never, mix: empty, random: dice() })).toBeNull();
  });

  it('se puede pedir por adelantado: no toca nada', () => {
    const input = () => ({ seen: ['CL', 'JP'], heard: never, mix: mix({ moods: ['chaos'] }), last: { style: 'Dub' }, random: dice(3) });
    const given = input();
    expect(nextStop(given)).toEqual(nextStop(input()));
    expect(given.seen).toEqual(['CL', 'JP']);
  });
});

describe('«Tu mezcla»', () => {
  const still = { random: dice(), now: () => 0, wait: async () => undefined };
  const song = (id: string, artist: string, year?: string): Track => ({ id: `yt:${id}`, videoId: id, title: `Canción ${id}`, artist, year, kind: 'song', durationSec: 200, origin: 'ytm-search' });

  it('con años, descarta lo de fuera, fecha con las canciones del artista y deja lo sin año al final', async () => {
    let n = 0;
    const search = vi.fn(async (_query: string) => {
      n++;
      return [song(`old${n}`, `Fuera ${n}`, '2015'), song(`u${n}`, `Sin ${n}`), song(`v${n}`, `Otro ${n}`), song(`w${n}`, `Tercero ${n}`)];
    });
    // Solo de los «Sin» consta algo de aquellos años.
    const artistSongs = vi.fn(async (name: string) => (name.startsWith('Sin') ? [song(`n${name}`, name, '2019'), song(`d${name}`, name, '1972')] : []));
    const res = await buildMadness({ bridge: { ytm: { search, artistSongs } } as unknown as AtlasBridge, count: 30, mix: mix({ years: { from: 1965, to: 1982 } }), ...still });
    expect(artistSongs).toHaveBeenCalledWith(expect.any(String), 20, undefined, { from: 1965, to: 1982 });
    expect(search.mock.calls[0][0]).toMatch(/ años (60|70|80)$/);
    expect(res.tracks).toHaveLength(30);
    expect(res.tracks.every((t) => !t.year || t.year === '1972')).toBe(true);
    const firstUndated = res.tracks.findIndex((t) => !t.year);
    expect(firstUndated).toBeGreaterThan(0);
    expect(res.tracks.slice(firstUndated).every((t) => !t.year)).toBe(true);
    // El presupuesto cuenta las dos clases de consulta.
    expect(search.mock.calls.length + 3 * artistSongs.mock.calls.length).toBeLessThanOrEqual(45);
  });

  it('con catálogo de discos, pide primero discos fechados', async () => {
    let n = 0;
    const dig = vi.fn(async ({ countryCode }: { countryCode?: string }): Promise<CrateDisc[]> => {
      n++;
      return [{ id: n, artist: `Disco ${n}`, title: `Elepé ${n}`, year: 1971, countryCode, tags: ['dub'], songs: [{ videoId: `c${n}`, seconds: 200, title: `Tema ${n}` }] }];
    });
    const search = vi.fn(async (query: string) => (query.startsWith('Disco') ? [{ ...song(`s${query}`, query.split(' Tema')[0]), title: query.slice(query.indexOf('Tema')) }] : []));
    const artistSongs = vi.fn(async () => []);
    const res = await buildMadness({ bridge: { ytm: { search, artistSongs }, crates: { dig, alive: async () => true } } as unknown as AtlasBridge, count: 1, mix: mix({ styles: ['dub'], years: { from: 1965, to: 1982 } }), ...still });
    expect(dig).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'JM', years: { from: 1965, to: 1982 } }));
    expect(res.tracks).toMatchObject([{ year: '1971', countryCode: 'JM', countrySource: 'discogs' }]);
    expect(search.mock.calls.every(([q]) => q.startsWith('Disco'))).toBe(true);
  });

  it('con pocas tarjetas, saca más canciones de cada una', async () => {
    const search = vi.fn(async () => Array.from({ length: 20 }, (_, i) => song(`p${i}`, `Artista ${i}`)));
    const res = await buildMadness({ bridge: { ytm: { search } } as unknown as AtlasBridge, count: 12, mix: mix({ styles: ['dub'] }), ...still });
    expect(res.tracks).toHaveLength(12);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('un estilo libre se busca cruzado y no se da por hecho', async () => {
    let n = 0;
    const search = vi.fn(async (_query: string) => [song(`x${++n}`, `Banda ${n}`)]);
    const res = await buildMadness({ bridge: { ytm: { search } } as unknown as AtlasBridge, count: 8, mix: mix({ styles: ['Space disco'] }), ...still });
    expect(res.tracks).toHaveLength(8);
    expect(search.mock.calls.every(([q]) => q.startsWith('space disco '))).toBe(true);
    for (const t of res.tracks) {
      expect(t.note).toBe(`Cruce buscado: space disco en ${countryByCode(t.countryCode)!.name}`);
      expect(t.countryUnchecked).toBe(true);
    }
  });

  it('el almacén guarda la mezcla en la nota y «otra» la repite sin los mismos artistas', async () => {
    let n = 0;
    const found = async () => [song(`z${++n % 5}`, `Grupo ${n % 5}`), song(`y${n}`, `Nuevo ${n}`)];
    ytm.search.mockImplementation(found);
    const chosen = mix({ styles: ['dub'], years: null });
    useExplore.getState().setCriteria({ text: 'algo anterior', count: 10 });
    await useExplore.getState().mix(chosen);
    const first = useExplore.getState();
    expect(first.note).toMatchObject({ title: 'Tu mezcla', interpretation: 'Dub', chips: ['Dub'], mix: chosen });
    expect(first.note?.madness).toBeUndefined();
    expect(first.criteria.text).toBe('');
    await first.again();
    const artists = new Set(first.results.map((t) => t.artist));
    expect(useExplore.getState().note?.mix).toEqual(chosen);
    expect(useExplore.getState().results.filter((t) => artists.has(t.artist))).toEqual([]);
  });
});

describe('escuchar desde el mapa', () => {
  it('con años o con un estilo de fuera, la búsqueda va como frase', async () => {
    const { listenTo } = await import('@/lib/go');
    const run = vi.fn(async (_criteria?: unknown) => undefined);
    useExplore.setState({ run, results: [], status: 'idle' });
    await listenTo('TH', 'Molam', { years: { from: 1965, to: 1982 } });
    await listenTo('FI', 'Cumbia', { cross: true });
    await listenTo('TH', 'Molam');
    expect(run.mock.calls.map(([c]) => c)).toMatchObject([
      { text: 'Molam de Tailandia entre 1965 y 1982', countryCode: '' },
      { text: 'Cumbia de Finlandia', countryCode: '' },
      { text: '', countryCode: 'TH', scene: 'Molam' },
    ]);
  });
});
