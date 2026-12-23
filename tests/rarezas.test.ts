import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';
import { parseViewCount } from '@shared/text';
import { fromListItem } from '@shared/ytCore';
import { aiFits, applyPopularity, discover, EMPTY_CRITERIA, probeArtistFame } from '@/lib/discovery';

const song = (artist: string, views?: number, title = 'Tema'): Track => ({
  id: 'yt:' + artist + title, videoId: artist + title, artist, title, views, kind: 'song',
});
const fameVideo = (artist: string, views: number): Track => ({ ...song(artist, views), kind: 'video' });
const accounts = { youtube: { connected: false }, spotify: { connected: false } };

function bridgeWith(search: AtlasBridge['ytm']['search']): AtlasBridge {
  return {
    ytm: { search, searchPlaylists: async () => [], radio: async () => [] },
    musicbrainz: { artists: async () => [], identify: async () => ({}) },
  } as unknown as AtlasBridge;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Evidencia de popularidad', () => {
  const unknown = song('Sin ficha');
  const zero = song('Cero real', 0);
  const rare = song('Banda rara', 12_000);
  const cult = song('Banda de culto', 200_000);
  const famous = song('Banda famosa', 10_000_000);

  it.each([
    ['hidden', [zero, rare]], ['cult', [cult]], ['known', [famous]],
  ] as const)('prioriza evidencia de %s y marca la falta de datos', (popularity, evidence) => {
    const pool = [unknown, zero, rare, cult, famous];
    const { kept } = applyPopularity(pool, popularity, 10);
    expect(kept).toEqual([...evidence, { ...unknown, popularityUnchecked: true }]);
    expect(applyPopularity(pool, popularity, evidence.length).kept).toEqual(evidence);
    expect(unknown.popularityUnchecked).toBeUndefined();
    expect(aiFits(unknown, popularity)).toBe(false);
  });

  it('conoce la fama del artista incluso cuando la pista no trae visitas', () => {
    const noViews = [song('Sondeado famoso'), song('Sondeado cero'), song('Sondeado de culto'), song('Sondeado raro')];
    const fame = new Map([['sondeado famoso', 30_000_000], ['sondeado cero', 0], ['sondeado de culto', 300_000], ['sondeado raro', 600_000]]);
    expect(applyPopularity(noViews, 'hidden', 10, fame).kept).toEqual(noViews.slice(1));
    expect(applyPopularity(noViews, 'cult', 10, fame).kept).toEqual(noViews.slice(2));
    expect(applyPopularity(noViews, 'known', 10, fame).kept).toEqual(noViews.slice(0, 1));
    expect(applyPopularity([song('Sondeado famoso', 20)], 'hidden', 10, fame).kept).toEqual([]);
    expect(applyPopularity([song('Sondeado famoso', 20)], 'cult', 10, fame).kept).toEqual([]);
    expect(applyPopularity([unknown], 'hidden', 1, new Map([['sin ficha', -1]])).kept).toEqual([{ ...unknown, popularityUnchecked: true }]);
  });

  it('las propuestas de la IA usan los rangos de las demás fuentes', () => {
    expect(aiFits(cult, 'hidden')).toBe(false);
    expect(aiFits(zero, 'cult')).toBe(false);
    expect(aiFits(cult, 'known')).toBe(false);
    expect(aiFits(unknown, 'any')).toBe(true);
  });

  it('sondea las propuestas sin dato aunque la IA haya llenado la cantidad y ordena todas las fuentes', async () => {
    vi.useFakeTimers();
    const picks = ['IA Estrella', 'IA Rara', 'IA Incógnita', 'IA Sin Ficha', 'IA Sin Vídeos'].map((name) => song(name));
    const catalog = song('Catálogo Raro', 450);
    const search = vi.fn<AtlasBridge['ytm']['search']>(async (q, opts) => {
      if (opts?.kinds?.length === 1 && opts.kinds[0] === 'video') {
        if (q === 'IA Estrella') return [fameVideo(q, 40_000_000)];
        if (q === 'IA Rara') return [fameVideo(q, 25_000)];
        return [];
      }
      return opts?.kinds ? picks.filter((t) => q === `${t.artist} ${t.title}`) : [catalog];
    });
    const result = discover({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'música para estudiar', count: 5 }, {
      bridge: bridgeWith(search), accounts,
      ai: { async run({ onPick }) { for (const t of picks) onPick({ artist: t.artist, title: t.title }); } },
    });
    await vi.runAllTimersAsync();
    const { tracks } = await result;
    expect(search).toHaveBeenCalledWith('IA Estrella', { limit: 8, kinds: ['video'] });
    // Lo que solo dice la IA, y sin seguridad, va detrás de lo encontrado en el catálogo.
    expect(tracks.map((t) => t.artist)).toEqual(['Catálogo Raro', 'IA Rara', 'IA Incógnita', 'IA Sin Ficha', 'IA Sin Vídeos']);
    expect(tracks.map((t) => Boolean(t.popularityUnchecked))).toEqual([false, false, true, true, true]);
  });

  it('en el rescate de emergentes distingue las visitas reales de las desconocidas', async () => {
    vi.useFakeTimers();
    const cached = 'Rescate Famoso Sondeado';
    await probeArtistFame(bridgeWith(async () => [fameVideo(cached, 10_000_000)]), [cached]);
    const bridge = bridgeWith(async () => [
      { ...song('Rescate Sin Ficha'), year: '2025' },
      { ...song('Rescate Raro', 200), year: '2025' },
      { ...song('Rescate Famoso', 5_000_000), year: '2025' },
      { ...song(cached), year: '2025' },
    ]);
    bridge.musicbrainz.identify = async () => { throw new Error('503'); };
    const result = discover({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'bandas chilenas de rock emergente entre 2024 y 2026', count: 10 }, {
      bridge, accounts, ai: { async run({ onPick }) {
        for (const artist of ['Rescate Sin Ficha', 'Rescate Raro', 'Rescate Famoso', cached]) {
          onPick({ artist, title: 'Tema', countryCode: 'CL', genre: 'rock', debut: '2023' });
        }
      } },
    });
    await vi.runAllTimersAsync();
    const { tracks } = await result;
    expect(tracks.map((t) => t.artist)).toEqual(['Rescate Raro', 'Rescate Sin Ficha']);
    expect(tracks.map((t) => Boolean(t.popularityUnchecked))).toEqual([false, true]);
  });
});

describe('Caché de fama', () => {
  it('reintenta después de un fallo de red', async () => {
    vi.useFakeTimers();
    const artist = 'Sondeo fallo transitorio';
    const search = vi.fn<AtlasBridge['ytm']['search']>()
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce([fameVideo(artist, 90_000_000)]);
    const bridge = bridgeWith(search);
    expect((await probeArtistFame(bridge, [artist])).size).toBe(0);
    expect(await probeArtistFame(bridge, [artist])).toEqual(new Map([[artist.toLowerCase(), 90_000_000]]));
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('caduca -1 y cero real a los 14 días desde el sondeo, aunque se hayan usado', async () => {
    vi.useFakeTimers();
    const search = vi.fn<AtlasBridge['ytm']['search']>(async (artist) => artist === 'Sondeo Cero' ? [fameVideo(artist, 0)] : []);
    const bridge = bridgeWith(search);
    const names = ['Sondeo Vacío', 'Sondeo Cero'];
    expect(await probeArtistFame(bridge, names)).toEqual(new Map([['sondeo cero', 0]]));
    vi.advanceTimersByTime(14 * 24 * 60 * 60_000 - 1);
    expect(await probeArtistFame(bridge, names)).toEqual(new Map([['sondeo cero', 0]]));
    expect(search).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    search.mockImplementation(async (artist) => [fameVideo(artist, 1_000_000)]);
    expect((await probeArtistFame(bridge, names)).size).toBe(2);
    expect(search).toHaveBeenCalledTimes(4);
  });

  it('las entradas -1 vigentes no ocupan cupos de sondeo', async () => {
    vi.useFakeTimers();
    const cached = Array.from({ length: 14 }, (_, i) => `Sondeo sin resultado ${i + 10}`);
    await probeArtistFame(bridgeWith(async () => []), cached);
    const fresh = 'Sondeo nuevo famoso';
    const pool = [...cached, fresh].map((name) => song(name));
    const search = vi.fn<AtlasBridge['ytm']['search']>(async (q, opts) => opts?.kinds?.[0] === 'video' ? [fameVideo(q, 50_000_000)] : pool);
    const result = discover({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'música para estudiar', count: 5 }, { bridge: bridgeWith(search), accounts });
    await vi.runAllTimersAsync();
    const { tracks } = await result;
    expect(search.mock.calls.filter(([, opts]) => opts?.kinds?.[0] === 'video').map(([q]) => q)).toEqual([fresh]);
    expect(tracks.every((t) => t.artist !== fresh && t.popularityUnchecked)).toBe(true);
  });

  it('descarta lo que se midió con vídeos ajenos y conserva las entradas usadas al podar la caché', async () => {
    vi.useFakeTimers();
    const entries = Array.from({ length: 3000 }, (_, i) => [`artista ${i}`, { views: 100, checkedAt: Date.now() }]);
    const storage = new Map([['atlas.fame.v1', JSON.stringify([['artista viejo', 9]])], ['atlas.fame.v2', JSON.stringify(entries)]]);
    vi.stubGlobal('localStorage', { removeItem: (k: string) => storage.delete(k), getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) });
    vi.resetModules();
    const { probeArtistFame: probe } = await import('@/lib/discovery');
    const search = vi.fn<AtlasBridge['ytm']['search']>(async (artist) => [fameVideo(artist, 200)]);
    const bridge = bridgeWith(search);
    expect((await probe(bridge, ['Artista 0'])).get('artista 0')).toBe(100);
    await probe(bridge, ['Artista nuevo']);
    await vi.runAllTimersAsync();
    const saved = new Map<string, { views: number; checkedAt: number }>(JSON.parse(storage.get('atlas.fame.v2')!));
    expect(storage.has('atlas.fame.v1')).toBe(false);
    expect(saved.size).toBe(3000);
    expect(saved.has('artista 0')).toBe(true);
    expect(saved.has('artista 1')).toBe(false);
    expect(saved.get('artista nuevo')).toEqual({ views: 200, checkedAt: expect.any(Number) });
  });

  it('reconsulta las entradas antiguas sin fecha', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'atlas.fame.v2' ? JSON.stringify([['viejo cero', 0], ['viejo negativo', -1]]) : null, setItem: vi.fn(), removeItem: vi.fn() });
    vi.resetModules();
    const { probeArtistFame: probe } = await import('@/lib/discovery');
    const search = vi.fn<AtlasBridge['ytm']['search']>(async (artist) => [fameVideo(artist, 200)]);
    expect((await probe(bridgeWith(search), ['Viejo cero', 'Viejo negativo'])).size).toBe(2);
    expect(search).toHaveBeenCalledTimes(2);
    await vi.runAllTimersAsync();
  });
});

describe('Lectura de visitas', () => {
  it.each([
    ['1,2 mi de visualizações', 1_200_000], ['1,2 Tsd. Aufrufe', 1_200], ['1,2 Md de vues', 1_200_000_000],
    ['1.2万回視聴', 12_000], ['1.2億回視聴', 120_000_000], ['120만회', 1_200_000], ['Sin vistas', 0], ['No views', 0],
  ])('interpreta %s', (input, expected) => expect(parseViewCount(input)).toBe(expected));

  it.each(['1,2 xyz views', '12 Q', 'Sin datos', 'No music', 'Vista al mar 1980', 'Coldplay'])('no fabrica visitas de %s', (input) => {
    expect(parseViewCount(input)).toBeUndefined();
  });

  const column = (...runs: string[]) => ({ title: { runs: runs.map((text) => ({ text })), toString: () => runs.join('') } });
  const listItem = (title: string, artist: string, album: string, views?: string) => fromListItem({
    id: 'x', title, item_type: 'song', artists: [{ name: artist }], album: { name: album },
    flex_columns: [column(title), column('Canción', ' • ', artist, ' • ', album, ...(views ? [' • ', views] : []))],
    fixed_columns: [column('3:15')],
  } as never);

  it('en un disco la fila no trae artista: usa el del disco y nunca «N/A»', () => {
    const row = { id: 'x', title: 'Highway Rider', item_type: 'song', flex_columns: [column('Highway Rider'), column('N/A')] } as never;
    expect(fromListItem(row, 'Cocoliche Trio')?.artist).toBe('Cocoliche Trio');
    expect(fromListItem(row)?.artist).toBe('Desconocido');
  });

  it('ignora títulos, artistas y álbumes, incluso si parecen visitas', () => {
    expect(listItem('Vista al mar 1980', 'Coldplay', '1980 views')?.views).toBeUndefined();
    expect(listItem('2M', '12 K plays', '1,5 M')?.views).toBeUndefined();
  });

  it('lee el campo de visitas junto al artista y álbum, incluido cero', () => {
    expect(listItem('Vista al mar 1980', 'Coldplay', '1980 views', '1,2 mi de visualizações')?.views).toBe(1_200_000);
    expect(listItem('Tema', 'Artista', 'Álbum', 'No views')?.views).toBe(0);
    expect(listItem('Tema', 'Artista', 'Álbum', '1,2 M')?.views).toBe(1_200_000);
  });

  it('reconoce visitas en una columna separada o en el campo explícito', () => {
    const item = { id: 'x', title: 'Vista al mar 1980', item_type: 'video', authors: [{ name: 'Coldplay' }], flex_columns: [column('Vista al mar 1980'), column('Coldplay')] };
    expect(fromListItem({ ...item, fixed_columns: [column('120만회')] } as never)?.views).toBe(1_200_000);
    expect(fromListItem({ ...item, views: '0' } as never)?.views).toBe(0);
    expect(fromListItem({ ...item, views: '1,2 F views' } as never)?.views).toBeUndefined();
  });
});
