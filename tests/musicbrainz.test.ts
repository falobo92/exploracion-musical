import { describe, expect, it, vi } from 'vitest';
import { MusicBrainzClient } from '@shared/musicbrainz';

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
