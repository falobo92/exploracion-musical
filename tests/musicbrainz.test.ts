import { describe, expect, it, vi } from 'vitest';
import { artistLookupKey, MusicBrainzClient, musicBrainzRetryAt } from '@shared/musicbrainz';
import { bridge } from '@/platform/bridge';
import { locateArtists, retryArtistVerification } from '@/lib/enrich';
import { identifyArtists, knownIdentities } from '@/lib/identity';
import type { Track } from '@shared/types';

vi.mock('@/platform/bridge', () => ({ bridge: { musicbrainz: { identify: vi.fn() } } }));
vi.mock('@/stores/library', () => ({
  artistKey: (name: string) => name.toLowerCase(),
  useLibrary: { getState: () => ({ artistCountry, setArtistCountries }) },
}));
vi.mock('@/stores/explore', () => ({ useExplore: { getState: () => view } }));
const view = { results: [] as Track[], patchTrack: vi.fn(), applyLateFilter: vi.fn() };
const artistCountry: Record<string, string> = {};
const setArtistCountries = vi.fn();

const SANTIAGO = '77ec97c2-5377-4ac7-b156-620470e71940';
const COMUNA = '11111111-2222-3333-4444-555555555555';
const REGION = '99999999-8888-7777-6666-555555555555';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('MusicBrainz: artistas que solo traen ciudad', () => {
  it('la identidad guarda el id de la ciudad cuando no hay país', async () => {
    const client = new MusicBrainzClient((async () =>
      json({
        artists: [
          { id: 'a', name: 'SantaFeria', score: 100, type: 'Group', area: { id: SANTIAGO, type: 'City', name: 'Santiago' } },
          { id: 'b', name: 'Los Bunkers', score: 100, area: { id: REGION, name: 'Biobío', 'iso-3166-2-codes': ['CL-BI'] } },
        ],
      })) as unknown as typeof fetch);
    const found = await client.identify(['Santaferia', 'Los Bunkers']);
    expect(found.santaferia[0]).toMatchObject({ area: 'Santiago', areaId: SANTIAGO, countryCode: undefined });
    // Una región sí dice su país («CL-BI»).
    expect(found['los bunkers'][0]).toMatchObject({ countryCode: 'CL', areaId: undefined });
  });

  it('sube por «parte de» hasta encontrar el país y lo recuerda', async () => {
    const asked: string[] = [];
    const client = new MusicBrainzClient((async (url: string) => {
      asked.push(url);
      if (url.includes(SANTIAGO)) {
        return json({
          name: 'Santiago',
          type: 'City',
          relations: [
            { type: 'part of', direction: 'forward', area: { id: 'hijo', name: 'Ñuñoa' } },
            { type: 'part of', direction: 'backward', area: { id: COMUNA, name: 'Provincia de Santiago' } },
          ],
        });
      }
      if (url.includes(COMUNA)) {
        return json({ name: 'Provincia', relations: [{ type: 'part of', direction: 'backward', area: { id: REGION, 'iso-3166-2-codes': ['CL-RM'] } }] });
      }
      return json({});
    }) as unknown as typeof fetch);
    expect(await client.areaCountries([SANTIAGO, 'no-es-un-id'])).toEqual({ [SANTIAGO]: 'CL' });
    expect(asked).toHaveLength(2);
    // Segunda vez: de memoria, sin consultar.
    expect(await client.areaCountries([SANTIAGO])).toEqual({ [SANTIAGO]: 'CL' });
    expect(asked).toHaveLength(2);
  }, 10000);
});

it('pide fechas originales y descarta reediciones y créditos secundarios', async () => {
  const artist = '77de5f19-c7fe-4f43-b0c3-170ea9cf1685';
  const recording = (title: string, id: string, date?: string) => ({
    title, 'first-release-date': date, 'artist-credit': [{ artist: { id } }, { artist: { id: artist } }],
    releases: [{ date: '2025' }],
  });
  const client = new MusicBrainzClient(async (url) => {
    const query = new URL(url).searchParams.get('query')!;
    expect(query).toContain('arid:' + artist);
    expect(query).toContain('firstreleasedate:[2024-01-01 TO 2026-12-31]');
    expect(query).not.toContain('invalid');
    return json({ recordings: [
      recording('A pedazos', artist, '2026-09-24'),
      recording('Old', artist, '1990'),
      recording('Guest', 'other', '2025'),
      recording('Unknown', artist),
    ] });
  });
  expect(await client.recordings([artist, 'invalid'], { from: 2024, to: 2026 })).toEqual([{ artistId: artist, title: 'A pedazos', year: '2026' }]);
});

describe('MusicBrainz: cola con prioridades', () => {
  const artistsJson = () => json({ artists: [] });

  it('lo de una búsqueda adelanta a las tareas de fondo ya encoladas', async () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      const client = new MusicBrainzClient(async (url) => {
        order.push(new URL(url).searchParams.get('query')!);
        return artistsJson();
      });
      const background = ['Uno', 'Dos', 'Tres'].map((name) => client.locate(name));
      const search = client.artists({ countryCode: 'CL' });
      await vi.runAllTimersAsync();
      await Promise.all([...background, search]);
      // La primera de fondo ya había salido; la búsqueda va justo después.
      expect(order).toEqual(['artist:"Uno"', 'country:CL AND (type:group OR type:person)', 'artist:"Dos"', 'artist:"Tres"']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('espacia los inicios sin esperar a que termine la anterior', async () => {
    vi.useFakeTimers();
    try {
      const started: number[] = [];
      const t0 = Date.now();
      const client = new MusicBrainzClient(async () => {
        started.push(Date.now() - t0);
        await new Promise((r) => setTimeout(r, 4000));
        return artistsJson();
      });
      const all = Promise.all([client.artists({ countryCode: 'CL' }), client.artists({ countryCode: 'PE' }), client.artists({ countryCode: 'AR' })]);
      await vi.runAllTimersAsync();
      await all;
      expect(started).toEqual([0, 1050, 2100]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('comparte una consulta idéntica en curso y reintenta tras un 503', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const client = new MusicBrainzClient(async () => {
        calls++;
        return calls === 1 ? new Response('', { status: 503 }) : artistsJson();
      });
      const both = Promise.all([client.artists({ countryCode: 'CL' }), client.artists({ countryCode: 'CL' })]);
      await vi.runAllTimersAsync();
      expect(await both).toEqual([[], []]);
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MusicBrainz: identificar nombres difíciles', () => {
  const artist = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, score: 100, country: 'CL', ...extra });

  it('no confunde «Earth, Wind & Fire» con «Earth» y prefiere el nombre entero', async () => {
    const client = new MusicBrainzClient((async () =>
      json({ artists: [artist('e', 'Earth', { country: 'US' }), artist('f', 'Earth, Wind & Fire', { country: 'US', score: 90 })] })) as unknown as typeof fetch);
    const found = await client.identify(['Earth, Wind & Fire']);
    expect(found.earth.map((a) => a.name)).toEqual(['Earth, Wind & Fire', 'Earth']);
  });

  it('repite en lotes pequeños lo que tapó un lote repleto, y después busca por alias y por el primer artista', async () => {
    vi.useFakeTimers();
    try {
      const queries: string[] = [];
      const many = Array.from({ length: 100 }, (_, i) => artist(`luna${i}`, `Luna ${i}`));
      const client = new MusicBrainzClient((async (url: string) => {
        const query = new URL(url).searchParams.get('query')!;
        queries.push(query);
        if (queries.length === 1) return json({ artists: many, count: 400 });
        if (query.includes('artist:"Kudai"')) return json({ artists: [artist('k', 'Kudai')] });
        if (query.includes('alias:')) {
          return json({ artists: [artist('s', 'Сплин', { country: 'RU', aliases: [{ name: 'Splean' }] }), artist('b', 'Bad Bunny', { country: 'PR' })] });
        }
        return json({ artists: [] });
      }) as unknown as typeof fetch);
      const pending = client.identify(['Kudai', 'Splean', 'Bad Bunny & J Balvin']);
      await vi.runAllTimersAsync();
      const found = await pending;
      expect(found.kudai[0]).toMatchObject({ name: 'Kudai' });
      expect(found.splean[0]).toMatchObject({ name: 'Сплин', countryCode: 'RU' });
      expect(found['bad bunny j balvin'][0]).toMatchObject({ name: 'Bad Bunny', countryCode: 'PR' });
      expect(queries).toHaveLength(3);
      expect(queries[2]).toContain('alias:"Splean"');
      expect(queries[2]).toContain('artist:"Bad Bunny"');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MusicBrainz: cortacircuitos', () => {
  const busy = () => new Response('', { status: 503 });
  const cooldown = 15_000;

  it('abre al tercer 503 y duplica la pausa si la única prueba posterior falla', async () => {
    vi.useFakeTimers();
    try {
      const started: number[] = [];
      const start = Date.now();
      const fetchFn = vi.fn(async () => {
        started.push(Date.now() - start);
        if (started.length <= 4) return busy();
        await new Promise((r) => setTimeout(r, 100));
        return json({ artists: [] });
      });
      const client = new MusicBrainzClient(fetchFn);
      const queued = [client.artists({ countryCode: 'CL' }), client.locate('Uno'), client.locate('Dos')];
      const results = Promise.allSettled(queued);
      await vi.advanceTimersByTimeAsync(4500);
      expect(started).toEqual([0, 1500, 4500]);
      const opened = Date.now();
      expect(client.circuitState).toEqual({ open: true, since: opened, retryAt: opened + cooldown, reason: 'HTTP 503' });
      for (const result of await results) {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') expect(musicBrainzRetryAt(result.reason)).toBe(opened + cooldown);
      }
      await vi.advanceTimersByTimeAsync(cooldown - 1);
      await expect(client.identify(['Tres'])).rejects.toThrow('MusicBrainz está ocupado');
      expect(fetchFn).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);

      // Una prueba fallida vuelve a abrir el circuito sin reintentos ni esperas.
      await vi.advanceTimersByTimeAsync(1);
      await expect(client.locate('Tres')).rejects.toThrow('MusicBrainz está ocupado');
      expect(client.circuitState.retryAt).toBe(Date.now() + 2 * cooldown);
      expect(fetchFn).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(2 * cooldown);
      const trial = client.artists({ countryCode: 'CL' });
      const sameTrial = client.artists({ countryCode: 'CL' });
      await expect(client.locate('Cuatro')).rejects.toThrow('MusicBrainz está ocupado');
      expect(client.circuitState).toMatchObject({ open: true, probing: true, retryAt: Date.now() + 6000 });
      await vi.advanceTimersByTimeAsync(100);
      expect(await trial).toEqual([]);
      expect(await sameTrial).toEqual([]);
      expect(client.circuitState).toEqual({ open: false, since: Date.now(), retryAt: undefined });
      const normal = client.locate('Cuatro');
      await vi.runAllTimersAsync();
      expect(await normal).toBeNull();
      expect(fetchFn).toHaveBeenCalledTimes(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('si pide volver en un segundo insiste a ese ritmo, y solo se rinde tras varias seguidas', async () => {
    vi.useFakeTimers();
    try {
      const started: number[] = [];
      const start = Date.now();
      let failing = 4;
      const client = new MusicBrainzClient(async () => {
        started.push(Date.now() - start);
        return failing-- > 0 ? new Response('', { status: 503, headers: { 'Retry-After': '1' } }) : json({ artists: [] });
      });
      const found = client.artists({ countryCode: 'CO', tags: ['champeta'] });
      await vi.advanceTimersByTimeAsync(5000);
      expect(await found).toEqual([]);
      expect(started).toEqual([0, 1050, 2100, 3150, 4200]);
      expect(client.circuitState.open).toBe(false);

      failing = 99;
      const lost = expect(client.artists({ countryCode: 'BO' })).rejects.toThrow('MusicBrainz está ocupado');
      await vi.advanceTimersByTimeAsync(10_000);
      await lost;
      expect(started).toHaveLength(11);
      expect(client.circuitState.open).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cuenta los timeouts de seis segundos, aunque el fetch no responda al aborto', async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const client = new MusicBrainzClient(async (_url, init) => {
        signals.push(init!.signal!);
        return new Promise(() => {});
      });
      const results = Promise.allSettled(['Uno', 'Dos', 'Tres'].map((name) => client.locate(name)));
      await vi.advanceTimersByTimeAsync(8100);
      expect((await results).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
      expect(signals).toHaveLength(3);
      expect(signals.every((s) => s.aborted)).toBe(true);
      expect(client.circuitState.open).toBe(true);
      await expect(client.artists({ countryCode: 'CL' })).rejects.toThrow('MusicBrainz está ocupado');
      expect(signals).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('una respuesta buena rompe la racha y combina 503 y timeouts consecutivos', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(json({ artists: [] }))
        .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
        .mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy());
      const client = new MusicBrainzClient(fetchFn);
      const good = client.locate('Uno');
      await vi.runAllTimersAsync();
      expect(await good).toBeNull();
      const timeout = expect(client.locate('Dos')).rejects.toMatchObject({ name: 'TimeoutError' });
      await vi.runAllTimersAsync();
      await timeout;
      expect(client.circuitState.open).toBe(false);
      const failed = expect(client.locate('Tres')).rejects.toThrow('MusicBrainz está ocupado');
      await vi.runAllTimersAsync();
      await failed;
      expect(client.circuitState.open).toBe(true);
      expect(fetchFn).toHaveBeenCalledTimes(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('una respuesta anterior al corte no vuelve a cerrar el circuito', async () => {
    vi.useFakeTimers();
    try {
      const client = new MusicBrainzClient(vi.fn()
        .mockImplementationOnce(async () => {
          await new Promise((r) => setTimeout(r, 5900));
          return json({ artists: [] });
        })
        .mockImplementation(async () => busy()));
      const all = Promise.allSettled([client.locate('Lento'), client.artists({ countryCode: 'CL' })]);
      await vi.advanceTimersByTimeAsync(5550);
      expect((await all).map((r) => r.status)).toEqual(['rejected', 'rejected']);
      const state = client.circuitState;
      expect(state.open).toBe(true);
      await vi.advanceTimersByTimeAsync(350);
      expect(client.circuitState).toEqual(state);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un corte durante la búsqueda de alias conserva el error y permite identificar tras recuperarse', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(json({ artists: [] }))
        .mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy())
        .mockResolvedValueOnce(json({ artists: [{ id: 'a', name: 'Uno', score: 100 }] }));
      const client = new MusicBrainzClient(fetchFn);
      const failed = expect(client.identify(['Uno'])).rejects.toThrow('MusicBrainz está ocupado');
      await vi.runAllTimersAsync();
      await failed;
      await vi.advanceTimersByTimeAsync(cooldown);
      expect(await client.identify(['Uno'])).toMatchObject({ uno: [{ name: 'Uno' }] });
      expect(fetchFn).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cierra el circuito si la petición de prueba recibe un 4xx (el servidor respondió)', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy())
        .mockResolvedValueOnce(new Response('', { status: 400 }))
        .mockResolvedValueOnce(json({ artists: [] }));
      const client = new MusicBrainzClient(fetchFn);
      const open = expect(client.locate('Uno')).rejects.toThrow('MusicBrainz está ocupado');
      await vi.runAllTimersAsync();
      await open;
      expect(client.circuitState.open).toBe(true);
      await vi.advanceTimersByTimeAsync(cooldown);
      await expect(client.artists({ countryCode: 'CL' })).rejects.toThrow('MusicBrainz respondió 400');
      expect(client.circuitState.open).toBe(false);
      const next = client.artists({ countryCode: 'CL' });
      await vi.runAllTimersAsync();
      expect(await next).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('conserva los artistas resueltos en la pasada 1 aunque falle la búsqueda de alias', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(json({ artists: [{ id: 'a', name: 'Conocido', country: 'CL', score: 100 }] }))
        .mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy());
      const client = new MusicBrainzClient(fetchFn);
      const pending = client.identify(['Conocido', 'Desconocido']);
      await vi.runAllTimersAsync();
      const found = await pending;
      expect(found.conocido).toEqual([expect.objectContaining({ name: 'Conocido', countryCode: 'CL' })]);
      expect(found.desconocido).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('el enriquecimiento se pausa y se reanuda solo, sin otra búsqueda ni trabajos duplicados', async () => {
    vi.useFakeTimers();
    try {
      let recovered = false;
      const fetchFn = vi.fn(async (url: string) => {
        if (!recovered) return busy();
        const query = new URL(url).searchParams.get('query')!;
        const artists = [...query.matchAll(/artist:"([^"]+)"/g)].map(([, name]) => ({
          id: artistLookupKey(name), name, country: 'CL', score: 100,
        }));
        return json({ artists });
      });
      const client = new MusicBrainzClient(fetchFn);
      const identify = vi.mocked(bridge.musicbrainz.identify);
      identify.mockImplementation(async (names, options) => {
        try {
          return await client.identify(names, options);
        } catch (error) {
          // Electron conserva el mensaje del error, aunque se pierda su tipo.
          throw new Error(`Error invoking remote method 'atlas:invoke': ${error}`);
        }
      });
      const tracks = Array.from({ length: 35 }, (_, i) => ({ id: String(i), title: 'Canción', artist: `Artista ${i}` }));
      locateArtists(tracks);
      await vi.advanceTimersByTimeAsync(4500);
      expect(identify).toHaveBeenCalledTimes(1);
      expect(setArtistCountries).not.toHaveBeenCalled();
      expect(fetchFn).toHaveBeenCalledTimes(3);
      locateArtists(tracks);
      await vi.advanceTimersByTimeAsync(cooldown - 1);
      expect(identify).toHaveBeenCalledTimes(1);
      expect(fetchFn).toHaveBeenCalledTimes(3);
      recovered = true;
      await vi.runAllTimersAsync();
      expect(identify).toHaveBeenCalledTimes(5);
      expect(fetchFn).toHaveBeenCalledTimes(7);
      expect(client.circuitState.open).toBe(false);
      expect(identify.mock.calls.slice(1).flatMap(([names]) => names)).toEqual(tracks.map((t) => t.artist));
      expect(setArtistCountries).toHaveBeenLastCalledWith({ 'artista 30': 'CL', 'artista 31': 'CL', 'artista 32': 'CL', 'artista 33': 'CL', 'artista 34': 'CL' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MusicBrainz: recuperación tras una saturación', () => {
  const ir = (name: string) => ({ name, countryCode: 'IR', tags: [], score: 100 });

  it('recupera de la caché ciudad de origen y ficha sin repetir una consulta ni confundir homónimos', async () => {
    const client = new MusicBrainzClient(async () => json({ artists: [
      { id: '1', name: 'Solista', country: 'IR', type: 'Person', score: 100,
        area: { type: 'Country', name: 'Iran' }, 'begin-area': { type: 'City', name: 'Tehran' },
        'life-span': { begin: '1980' } },
      { id: '2', name: 'Doble', country: 'IR', type: 'Group', score: 100 },
      { id: '3', name: 'Doble', country: 'DE', type: 'Person', score: 100 },
    ] }));
    const identify = vi.mocked(bridge.musicbrainz.identify).mockReset().mockImplementation((names) => client.identify(names));
    await identifyArtists(bridge, ['Solista', 'Doble']);
    artistCountry.solista = artistCountry.doble = 'IR';
    view.results = [
      { id: 'a', artist: 'Solista', title: 'A', countryUnchecked: true },
      { id: 'b', artist: 'Doble', title: 'B', countryUnchecked: true },
    ];
    try {
      locateArtists(view.results);
      expect(identify).toHaveBeenCalledTimes(1);
      expect(view.applyLateFilter).toHaveBeenCalledWith({
        a: { countryCode: 'IR', countrySource: 'musicbrainz', city: 'Tehran', places: ['Tehran'], about: 'Solista, Teherán, n. 1980', aboutSource: 'musicbrainz', aboutUrl: undefined },
        b: { countryCode: 'IR' },
      });
    } finally {
      delete artistCountry.solista;
      delete artistCountry.doble;
      view.results = [];
    }
  });

  it('respeta Retry-After en segundos y en fecha sin bloquear una búsqueda por una espera larga', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-20T20:27:00Z'));
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '5' } }))
        .mockResolvedValueOnce(json({ artists: [] }))
        .mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': 'Sun, 20 Dec 2026 20:28:00 GMT' } }));
      const client = new MusicBrainzClient(fetchFn);
      const first = client.locate('Hassan Kasaei');
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchFn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toBeNull();
      const second = expect(client.artists({ countryCode: 'IR' })).rejects.toThrow('MusicBrainz está ocupado');
      await vi.advanceTimersByTimeAsync(1050);
      await second;
      expect(client.circuitState.retryAt).toBe(Date.parse('2026-12-20T20:28:00Z'));
      expect(fetchFn).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un fallo de red no declara que el servidor haya vuelto al probar la recuperación', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
      const client = new MusicBrainzClient(fetchFn);
      const first = Promise.allSettled(['Uno', 'Dos', 'Tres'].map((n) => client.locate(n)));
      await vi.runAllTimersAsync();
      await first;
      for (const delay of [15_000, 30_000, 60_000, 120_000, 180_000, 180_000]) {
        expect(client.circuitState.retryAt).toBe(Date.now() + delay);
        await vi.advanceTimersByTimeAsync(delay);
        await expect(client.locate('Prueba')).rejects.toThrow('MusicBrainz está ocupado');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('una consulta fallida cede el paso al siguiente lote y conserva sus coincidencias', async () => {
    vi.useFakeTimers();
    try {
      const first = Array.from({ length: 10 }, (_, i) => 'Pendiente ' + i);
      const order: string[] = [];
      const client = new MusicBrainzClient(async (url) => {
        const q = new URL(url).searchParams.get('query')!;
        order.push(q);
        if (q.startsWith('artist:"Keivan Saket"')) return json({ artists: [{ name: 'Keivan Saket', country: 'IR' }] });
        return new Response('', { status: 503 });
      });
      const result = client.identify([...first, 'Keivan Saket']);
      await vi.runAllTimersAsync();
      expect(order[1]).toBe('artist:"Keivan Saket"');
      expect(await result).toMatchObject({ 'keivan saket': [{ countryCode: 'IR' }] });
      expect((await result)['pendiente 0']).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('no guarda ausencias por una respuesta parcial y caduca los vacíos verdaderos en una hora', async () => {
    vi.useFakeTimers();
    try {
      const names = ['Real', 'Pendiente', 'Vacío'];
      const identify = vi.mocked(bridge.musicbrainz.identify).mockReset()
        .mockResolvedValueOnce({ real: [ir('Real')], vacio: [] })
        .mockResolvedValueOnce({ pendiente: [ir('Pendiente')] })
        .mockResolvedValueOnce({ vacio: [ir('Vacío')] });
      const found = await identifyArtists(bridge, names);
      expect(found.get('pendiente')).toBeNull();
      expect(knownIdentities(names).has('pendiente')).toBe(false);
      expect(knownIdentities(names).get('vacio')).toEqual([]);
      await identifyArtists(bridge, names);
      expect(identify).toHaveBeenLastCalledWith(['Pendiente'], undefined);
      await vi.advanceTimersByTimeAsync(3600_000);
      await identifyArtists(bridge, names);
      expect(identify).toHaveBeenLastCalledWith(['Vacío'], undefined);
      expect([...knownIdentities(names).values()].every((list) => list[0].countryCode === 'IR')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('al pausar los créditos admite otra búsqueda, resuelve su ciudad y retoma solo el crédito pendiente', async () => {
    vi.useFakeTimers();
    try {
      const busy = new Error(`MusicBrainz está ocupado, reintenta después de ${new Date(Date.now() + 15_000).toISOString()}.`);
      const credits = vi.fn().mockRejectedValueOnce(busy).mockResolvedValueOnce(['santur']);
      bridge.musicbrainz.credits = credits;
      bridge.musicbrainz.areaCountries = vi.fn().mockResolvedValue({ [SANTIAGO]: 'CL' });
      const identify = vi.mocked(bridge.musicbrainz.identify).mockReset().mockResolvedValueOnce({
        'grupo local': [{ name: 'Grupo local', area: 'Santiago', areaId: SANTIAGO, tags: [], score: 100 }],
      });
      locateArtists([{ id: '1', title: 'Inicial', artist: 'Confirmado', countryCode: 'IR' }]);
      await vi.advanceTimersByTimeAsync(1);
      view.results = [{ id: '2', title: 'Siguiente', artist: 'Grupo local', countryUnchecked: true, instruments: ['guitarra'] }];
      locateArtists(view.results);
      await vi.advanceTimersByTimeAsync(14998);
      expect(identify).not.toHaveBeenCalled();
      expect(credits).toHaveBeenCalledTimes(1);
      await vi.runAllTimersAsync();
      expect(identify).toHaveBeenCalledTimes(1);
      expect(view.applyLateFilter).toHaveBeenCalledWith({ '2': expect.objectContaining({ countryCode: 'CL', city: 'Santiago' }) });
      expect(credits).toHaveBeenCalledTimes(2);
      expect(view.patchTrack).toHaveBeenCalledWith('1', { instruments: ['santur'], instrumentsSource: 'verified' });
    } finally {
      view.results = [];
      delete bridge.musicbrainz.credits;
      vi.useRealTimers();
    }
  });

  it('un reintento manual despierta la cola si MusicBrainz se recuperó antes por otra consulta', async () => {
    vi.useFakeTimers();
    try {
      const retryAt = Date.now() + 60_000;
      const busy = new Error(`MusicBrainz está ocupado, reintenta después de ${new Date(retryAt).toISOString()}.`);
      const identify = vi.mocked(bridge.musicbrainz.identify).mockReset()
        .mockRejectedValueOnce(busy)
        .mockResolvedValueOnce({ 'grupo recuperado': [{ name: 'Grupo recuperado', countryCode: 'CL', tags: [], score: 100 }] });
      view.results = [{ id: 'recovered', title: 'Canción', artist: 'Grupo recuperado', countryUnchecked: true }];
      locateArtists(view.results);
      await vi.advanceTimersByTimeAsync(1);
      expect(identify).toHaveBeenCalledTimes(1);
      retryArtistVerification(view.results);
      await vi.advanceTimersByTimeAsync(1);
      expect(identify).toHaveBeenCalledTimes(2);
      expect(view.applyLateFilter).toHaveBeenCalledWith({ recovered: expect.objectContaining({ countryCode: 'CL' }) });
      await vi.runAllTimersAsync();
      expect(identify).toHaveBeenCalledTimes(2);
    } finally {
      view.results = [];
      vi.useRealTimers();
    }
  });
});

describe('D2: AbortSignal y carril opcional en areaCountries, Wikipedia y ListenBrainz', () => {
  it('areaCountries acepta lane later para no adelantar a una búsqueda urgente y propaga AbortSignal', async () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      const client = new MusicBrainzClient(async (url) => {
        order.push(new URL(url).pathname);
        if (url.includes(SANTIAGO)) return json({ name: 'Santiago', 'iso-3166-2-codes': ['CL-RM'] });
        return json({ artists: [] });
      });
      const first = client.locate('Primero');
      const area = client.areaCountries([SANTIAGO], { lane: 'later' });
      const urgent = client.artists({ countryCode: 'CL' });
      await vi.runAllTimersAsync();
      expect(await area).toEqual({ [SANTIAGO]: 'CL' });
      await Promise.all([first, urgent]);
      // La urgente sale antes que areaCountries cuando esta va en carril 'later'.
      expect(order).toEqual(['/ws/2/artist', '/ws/2/artist', `/ws/2/area/${SANTIAGO}`]);

      const aborted = new AbortController();
      aborted.abort(new DOMException('cancelado', 'AbortError'));
      await expect(client.areaCountries([COMUNA], { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('abortar una consulta en curso no abre el cortacircuitos de MusicBrainz', async () => {
    vi.useFakeTimers();
    try {
      const ac = new AbortController();
      let seenSignal: AbortSignal | undefined;
      const client = new MusicBrainzClient(async (_url, init) => {
        seenSignal = init?.signal;
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
        });
      });
      const job = client.artists({ countryCode: 'CL' }, { signal: ac.signal });
      await vi.advanceTimersByTimeAsync(10);
      ac.abort(new DOMException('abortado', 'AbortError'));
      await expect(job).rejects.toMatchObject({ name: 'AbortError' });
      expect(seenSignal?.aborted).toBe(true);
      expect(client.circuitState.open).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('wikipediaSummary y taggedSongs respetan AbortSignal sin reintentar', async () => {
    const { wikipediaSummary } = await import('@shared/wikipedia');
    const { taggedSongs } = await import('@shared/listenbrainz');
    const aborted = new AbortController();
    aborted.abort(new DOMException('cancelado', 'AbortError'));
    const wikiFetch = vi.fn(async () => new Response(JSON.stringify({ query: { pages: [] } })));
    await expect(wikipediaSummary(wikiFetch, 'Rock', { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(wikiFetch).not.toHaveBeenCalled();

    const lbAc = new AbortController();
    const lbFetch = vi.fn(async () => {
      lbAc.abort(new DOMException('cancelado', 'AbortError'));
      throw lbAc.signal.reason;
    });
    await expect(taggedSongs(lbFetch, { tags: ['punk'] }, undefined, lbAc.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(lbFetch).toHaveBeenCalledTimes(1);
  });
});
