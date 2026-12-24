import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { deezerTempos, MAX_TEMPO_SONGS } from '@shared/deezer';
import { cleanLinkArgs } from '@shared/linkArgs';
import { cacheClear, withCache } from '../src/renderer/src/lib/cache';

const reply = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });
const hit = (id: number, title = 'De música ligera', artist = 'Soda Stereo') => ({ id, title, duration: 213, artist: { name: artist } });
const song = { artist: 'Soda Stereo', title: 'De música ligera' };

/** Un Deezer de mentira: el buscador devuelve `hits` y cada ficha, su tempo de `bpm`. */
const deezer = (hits: unknown[], bpm: Record<number, number> = {}) =>
  vi.fn(async (url: string, _init?: { headers?: Record<string, string> }) => {
    const card = url.match(/\/track\/(\d+)$/)?.[1];
    return reply(card ? { id: Number(card), bpm: bpm[Number(card)] ?? 0, duration: 213 } : { data: hits });
  });

afterEach(() => { vi.useRealTimers(); });

describe('tempo según Deezer', () => {
  it('busca sin comillas sueltas y trae el tempo de la ficha', async () => {
    const fetchFn = deezer([hit(1)], { 1: 124.5 });
    expect(await deezerTempos(fetchFn, [{ artist: 'Soda "Stereo"', title: 'De música ligera' }], 'Atlas')).toEqual([{ id: 1, url: 'https://www.deezer.com/track/1', bpm: 124.5, seconds: 213 }]);
    expect(new URL(fetchFn.mock.calls[0][0]).searchParams.get('q')).toBe('artist:"Soda Stereo" track:"De música ligera"');
    expect(fetchFn.mock.calls[0][1]?.headers).toEqual({ 'User-Agent': 'Atlas' });
  });

  it('otro artista u otro título no cuentan', async () => {
    const fetchFn = deezer([hit(1, 'De música ligera', 'Los Enanitos Verdes'), hit(2, 'Persiana americana')], { 1: 124, 2: 98 });
    expect(await deezerTempos(fetchFn, [song])).toEqual([null]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('en una colaboración vale el artista principal', async () => {
    const fetchFn = deezer([hit(1, 'La canción', 'Bad Bunny')], { 1: 176 });
    expect(await deezerTempos(fetchFn, [{ artist: 'Bad Bunny & J Balvin', title: 'La canción' }])).toEqual([{ id: 1, url: 'https://www.deezer.com/track/1', bpm: 176, seconds: 213 }]);
  });

  it('un tempo 0 no se entrega', async () => {
    const [found] = await deezerTempos(deezer([hit(1)]), [song]);
    expect(found).toEqual({ id: 1, url: 'https://www.deezer.com/track/1', seconds: 213 });
    expect(found).not.toHaveProperty('bpm');
  });

  it('mira una segunda ficha, y no más', async () => {
    const second = deezer([hit(1), hit(2), hit(3)], { 2: 124 });
    expect(await deezerTempos(second, [song])).toEqual([{ id: 2, url: 'https://www.deezer.com/track/2', bpm: 124, seconds: 213 }]);
    const third = deezer([hit(1), hit(2), hit(3)], { 3: 124 });
    expect(await deezerTempos(third, [song])).toEqual([{ id: 1, url: 'https://www.deezer.com/track/1', seconds: 213 }]);
    expect(third).toHaveBeenCalledTimes(3);
  });

  it('ante la cuota espera y reintenta una vez', async () => {
    vi.useFakeTimers();
    const fetchFn = deezer([hit(1)], { 1: 124 });
    fetchFn.mockResolvedValueOnce(reply({ error: { code: 4 } }));
    const result = deezerTempos(fetchFn, [song]);
    await vi.advanceTimersByTimeAsync(1_400);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toEqual([{ id: 1, url: 'https://www.deezer.com/track/1', bpm: 124, seconds: 213 }]);
  });

  it('si el servicio no contesta, rechaza; si falla una sola canción, lo dice en vez de darla por desconocida', async () => {
    await expect(deezerTempos(vi.fn(async () => reply({}, 503)), [song])).rejects.toThrow('503');
    const fetchFn = deezer([hit(1)], { 1: 124 });
    const flaky = vi.fn(async (url: string) => (url.includes('Rota') ? reply({}, 500) : fetchFn(url)));
    expect(await deezerTempos(flaky, [{ artist: 'Soda Stereo', title: 'Rota' }, song])).toEqual([{ failed: true }, { id: 1, url: 'https://www.deezer.com/track/1', bpm: 124, seconds: 213 }]);
  });

  it('por el enlace solo pasan artista y título, hasta el tope', () => {
    expect(cleanLinkArgs('knowledge.tempos', [[{ ...song, cookie: 'x' }]])).toEqual([[song]]);
    expect(cleanLinkArgs('knowledge.tempos', [[{ artist: 'Soda Stereo' }]])).toBeNull();
    expect(cleanLinkArgs('knowledge.tempos', [['De música ligera']])).toBeNull();
    expect(cleanLinkArgs('knowledge.tempos', [Array(MAX_TEMPO_SONGS + 1).fill(song)])).toBeNull();
    expect(cleanLinkArgs('knowledge.tempos', [])).toBeNull();
  });

  it('la caché es por canción: solo pide las que faltan', async () => {
    await cacheClear();
    const tempos = vi.fn(async (songs: Array<{ artist: string; title: string }>) => songs.map((s) => (s.title === 'Sin' ? null : { bpm: 100 })));
    const bridge = withCache({ ytm: {}, spotify: {}, musicbrainz: {}, knowledge: { tempos } } as unknown as AtlasBridge);
    const [a, b, c] = ['Uno', 'Sin', 'Tres'].map((title) => ({ artist: 'X', title }));
    expect(await bridge.knowledge.tempos!([a, b, a])).toEqual([{ bpm: 100 }, null, { bpm: 100 }]);
    expect(tempos).toHaveBeenLastCalledWith([a, b]);
    expect(await bridge.knowledge.tempos!([b, c, a])).toEqual([null, { bpm: 100 }, { bpm: 100 }]);
    expect(tempos).toHaveBeenLastCalledWith([c]);
    // Sin tempo se vuelve a preguntar a la semana; con tempo, a los tres meses.
    vi.useFakeTimers({ now: Date.now() + 8 * 24 * 3600_000 });
    await bridge.knowledge.tempos!([a, b]);
    expect(tempos).toHaveBeenLastCalledWith([b]);
  });

  it('un fallo pasajero no se recuerda como «Deezer no la tiene»', async () => {
    cacheClear();
    const tempos = vi.fn(async (): Promise<Array<{ bpm?: number; failed?: true }>> => [{ bpm: 100 }]).mockResolvedValueOnce([{ failed: true }]);
    const bridge = withCache({ ytm: {}, spotify: {}, musicbrainz: {}, knowledge: { tempos } } as unknown as AtlasBridge);
    await bridge.knowledge.tempos!([{ artist: 'X', title: 'Falla' }]);
    expect(await bridge.knowledge.tempos!([{ artist: 'X', title: 'Falla' }])).toEqual([{ bpm: 100 }]);
  });

  // Al final: adelanta el reloj y deja anotadas peticiones «del futuro» en la cuota.
  it('una lista larga no pasa de la cuota', async () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    const times: number[] = [];
    const fetchFn = vi.fn(async () => { times.push(Date.now()); return reply({ data: [] }); });
    const result = deezerTempos(fetchFn, Array(70).fill(song));
    await vi.runAllTimersAsync();
    expect(await result).toEqual(Array(70).fill(null));
    expect(fetchFn).toHaveBeenCalledTimes(MAX_TEMPO_SONGS);
    for (const start of times) expect(times.filter((t) => t >= start && t < start + 5_000).length).toBeLessThanOrEqual(50);
  });
});
