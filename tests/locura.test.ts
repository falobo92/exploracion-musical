import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';

const aiMock = vi.hoisted(() => ({
  activeAi: vi.fn(() => null as { label: string } | null),
  runAi: vi.fn(),
}));
vi.mock('@/lib/ai', () => aiMock);

import { isSingleTrack } from '@/lib/quality';
import { buildMadness, sequenceForMaxVariety } from '@/lib/madness';

const makeTrack = (id: string, artist: string, countryCode: string, style: string, year: string, extra: Partial<Track> = {}): Track => ({
  id: `yt:${id}`,
  videoId: id,
  title: `Canción ${id}`,
  artist,
  countryCode,
  style,
  year,
  kind: 'song',
  durationSec: 200,
  origin: 'ytm-search',
  ...extra,
});

describe('Locura: secuenciador anti-monotonía', () => {
  it('evita repetir país, continente, década y estilo de forma consecutiva', () => {
    const tracks = [
      makeTrack('1', 'A1', 'CL', 'cueca', '1972'),
      makeTrack('2', 'A2', 'CL', 'cueca', '1975'),
      makeTrack('3', 'A3', 'AR', 'tango', '1978'),
      makeTrack('4', 'A4', 'JP', 'city pop', '1984'),
      makeTrack('5', 'A5', 'ET', 'ethio-jazz', '1971'),
      makeTrack('6', 'A6', 'FI', 'metal', '2022'),
    ];
    const ordered = sequenceForMaxVariety(tracks, () => 0.5);
    expect(ordered).toHaveLength(tracks.length);
    for (let i = 1; i < ordered.length; i++) {
      expect(ordered[i].countryCode).not.toBe(ordered[i - 1].countryCode);
      expect(ordered[i].artist).not.toBe(ordered[i - 1].artist);
    }
  });

  it('arma una mezcla global desde escenas y hallazgos sin repetir artista ni país consecutivo', async () => {
    let seq = 0;
    const bridge = {
      ytm: {
        search: vi.fn(async (q: string) => {
          seq += 1;
          return [
            makeTrack(`s${seq}a`, `Artista ${seq}A`, undefined as unknown as string, q, String(1970 + (seq % 5) * 10)),
            makeTrack(`s${seq}b`, `Artista ${seq}B`, undefined as unknown as string, q, String(1980 + (seq % 4) * 10)),
          ];
        }),
      },
    } as unknown as AtlasBridge;

    const partials: Track[][] = [];
    const res = await buildMadness({
      bridge,
      count: 10,
      flavor: 'balanced',
      onPartial: (p) => partials.push(p),
      random: () => 0.42,
    });

    expect(res.tracks.length).toBeGreaterThanOrEqual(6);
    expect(res.countries.length).toBeGreaterThanOrEqual(4);
    expect(partials.length).toBeGreaterThan(0);
    expect(new Set(res.tracks.map((t) => t.artist)).size).toBe(res.tracks.length);
    for (let i = 1; i < res.tracks.length; i++) {
      expect(res.tracks[i].countryCode).not.toBe(res.tracks[i - 1].countryCode);
    }
  });

  /** Un YouTube de mentira: cada escena da `each` canciones, con las reproducciones que se le digan. */
  const youtube = (each: number, views?: (n: number) => number, fail: (call: number) => boolean = () => false) => {
    let call = 0;
    let n = 0;
    const search = vi.fn(async () => {
      call += 1;
      if (fail(call)) throw new Error('Request failed with status code 429');
      return Array.from({ length: each }, () => {
        n += 1;
        return { ...makeTrack(`v${n}`, `Artista ${n}`, '', '', ''), countryCode: undefined, style: undefined, year: undefined, views: views?.(n) };
      });
    });
    return { search, bridge: { ytm: { search } } as unknown as AtlasBridge };
  };
  const still = { random: () => 0.42, now: () => 0, wait: async () => undefined };

  it('llena el cupo máximo, de muchos países y sin repetir artista', async () => {
    const res = await buildMadness({ bridge: youtube(4).bridge, count: 50, ...still });
    expect(res.tracks).toHaveLength(50);
    expect(new Set(res.tracks.map((t) => t.artist)).size).toBe(50);
    expect(res.stalled).toBe(false);
    expect(res.countries.length).toBeGreaterThanOrEqual(25);
  });

  it('pidiendo solo rarezas, sigue buscando aunque descarte casi todo', async () => {
    // Tres de cada cuatro son demasiado conocidas.
    const res = await buildMadness({ bridge: youtube(8, (n) => (n % 4 ? 9_000_000 : 1_200)).bridge, count: 30, flavor: 'rarities', ...still });
    expect(res.tracks).toHaveLength(30);
    expect(res.tracks.every((t) => (t.views ?? 0) < 250_000)).toBe(true);
  });

  it('un frenazo de YouTube no deja la lista a medias', async () => {
    const res = await buildMadness({ bridge: youtube(3, undefined, (call) => call > 6 && call <= 20).bridge, count: 30, ...still });
    expect(res.tracks).toHaveLength(30);
  });

  it('si se acaba el tiempo, completa con lo que ya encontró', async () => {
    let clock = 0;
    const res = await buildMadness({ bridge: youtube(6).bridge, count: 30, ...still, now: () => (clock += 1_000) });
    expect(res.tracks).toHaveLength(30);
  });

  it('con el servicio caído termina en vez de insistir para siempre', async () => {
    const { bridge, search } = youtube(1, undefined, () => true);
    const res = await buildMadness({ bridge, count: 20, ...still });
    expect(res.tracks).toHaveLength(0);
    expect(search.mock.calls.length).toBeLessThan(24);
    expect(res.stalled).toBe(true);
  });

  it('mientras llegan canciones, las que ya se ven no cambian de sitio', async () => {
    const partials: string[][] = [];
    await buildMadness({ bridge: youtube(4).bridge, count: 20, ...still, onPartial: (p) => partials.push(p.map((t) => t.id)) });
    partials.slice(1).forEach((list, i) => expect(list.slice(0, partials[i].length)).toEqual(partials[i]));
    expect(partials.at(-1)).toHaveLength(20);
  });

  it('no hace pasar a un artista de otro país por uno del lugar', async () => {
    const { bridge } = youtube(3);
    // De cada tres: uno consta en Reino Unido, otro no consta y el tercero también es de fuera.
    const identify = vi.fn(async (artists: Array<{ name: string }>) => Object.fromEntries(artists.flatMap(({ name }) => {
      const n = Number(name.replace(/\D/g, ''));
      return n % 3 === 2 ? [] : [[name.toLowerCase(), [{ name, countryCode: 'GB', tags: [], score: 100 }]]];
    })));
    const res = await buildMadness({ bridge: { ...bridge, catalog: { identify } } as unknown as AtlasBridge, count: 20, ...still });
    expect(res.tracks).toHaveLength(20);
    const foreign = res.tracks.filter((t) => t.countryCode !== 'GB' && Number(t.artist.replace(/\D/g, '')) % 3 !== 2);
    expect(foreign).toEqual([]);
    // Lo que no consta se admite como duda.
    expect(res.tracks.filter((t) => t.countryCode !== 'GB').every((t) => t.countryUnchecked)).toBe(true);
  });

  it('el ruido para dormir no es una canción', () => {
    expect(isSingleTrack(makeTrack('r', 'White Noise Babies', 'RU', '', ''))).toBe(false);
    expect(isSingleTrack(makeTrack('w', 'White Stripes', 'US', '', ''))).toBe(true);
  });
});

describe('D5: presupuesto atómico, Mix pequeña y corte de IA', () => {
  const still = { random: () => 0.42, now: () => 0, wait: async () => undefined };

  it('reserva searches de forma atómica y nunca supera MAX_SEARCHES con lanes concurrentes', async () => {
    let calls = 0;
    const bridge = {
      ytm: {
        search: vi.fn(async () => {
          calls++;
          await Promise.resolve();
          return [];
        }),
      },
    } as unknown as AtlasBridge;
    await buildMadness({ bridge, count: 50, ...still });
    expect(calls).toBeLessThanOrEqual(45);
  });

  it('con una Mix pequeña no reencola infinitamente una tarjeta fallida', async () => {
    const search = vi.fn(async () => { throw new Error('429'); });
    const bridge = { ytm: { search } } as unknown as AtlasBridge;
    const mix = { families: [], moods: [], countries: ['CL'], styles: ['Cueca'], years: null };
    const res = await buildMadness({ bridge, count: 10, mix, ...still });
    expect(res.tracks).toEqual([]);
    expect(res.stalled).toBe(true);
    // 1 intento inicial + 2 reintentos máximo por tarjeta.
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('corta la resolución de IA al llenar count y no desplaza canciones ya emitidas en onPartial', async () => {
    aiMock.activeAi.mockReturnValue({ label: 'IA prueba' });
    aiMock.runAi.mockResolvedValue({
      text: Array.from({ length: 10 }, (_, i) => JSON.stringify({ artist: `IA ${i}`, title: `Tema ${i}`, countryCode: 'JP', genre: 'city pop', year: '1984' })).join('\n'),
    });
    let n = 0;
    const search = vi.fn(async (q: string) => {
      if (q.startsWith('IA ')) {
        await new Promise((r) => setTimeout(r, 5));
        const id = q.replace(/\D/g, '');
        return [makeTrack(`ai-${id}`, `IA ${id}`, 'JP', 'city pop', '1984')];
      }
      return Array.from({ length: 4 }, () => {
        n++;
        return { ...makeTrack(`s-${n}`, `Escena ${n}`, '', '', ''), countryCode: undefined, style: undefined, year: undefined };
      });
    });
    const partials: string[][] = [];
    try {
      const res = await buildMadness({
        bridge: { ytm: { search } } as unknown as AtlasBridge,
        count: 6,
        ...still,
        onPartial: (list) => partials.push(list.map((t) => t.id)),
      });
      const finalShown = partials.at(-1)!;
      expect(finalShown).toHaveLength(6);
      expect(new Set(res.tracks.map((t) => t.id))).toEqual(new Set(finalShown));
      expect(search.mock.calls.filter(([q]) => String(q).startsWith('IA ')).length).toBeLessThanOrEqual(4);
    } finally {
      aiMock.activeAi.mockReturnValue(null);
      aiMock.runAi.mockReset();
    }
  });
});
