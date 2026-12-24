import { describe, expect, it, vi } from 'vitest';
import { WikidataClient } from '@shared/wikidata';
import { ITEM_COUNTRIES } from '@shared/wikidataCountries';
import { chooseIdentity } from '@/lib/identity';

const entity = (id: string) => `http://www.wikidata.org/entity/${id}`;
const CHANNEL = 'UCYvK6UYKyaf0ykPLh7lWwBw';
const row = (id: string, kind: string, value: string, label?: string, country?: string) => ({
  artist: { value: entity(id) },
  kind: { value: kind },
  value: { value: /^Q\d+$/.test(value) ? entity(value) : value, 'xml:lang': 'en' },
  ...(label ? { label: { value: label } } : {}),
  ...(country ? { country: { value: entity(country) } } : {}),
});
const group = (id: string, name: string, country: string) => [
  row(id, 'label', name), row(id, 'type', 'Q215380', 'musical group'), row(id, 'origin', country),
];
const response = (body: unknown) => new Response(JSON.stringify(body));

function fixture(ids: string[], rows: ReturnType<typeof row>[]) {
  return vi.fn(async (url: string) => {
    const { searchParams } = new URL(url);
    if (searchParams.get('action') === 'query') return response({ query: { search: ids.map((title) => ({ title })), searchinfo: { totalhits: ids.length } } });
    const query = searchParams.get('query') ?? '';
    const wanted = new Set(query.match(/VALUES \?artist \{ ([^}]+) \}/)?.[1].split(' ').map((id) => id.replace('wd:', '')));
    return response({ results: { bindings: rows.filter((r) => wanted.has(r.artist.value.split('/').at(-1)!)) } });
  });
}

describe('WikidataClient', () => {
  it('resuelve nombres en dos peticiones, excluye créditos no musicales y distingue ciudadanía de origen', async () => {
    const fetchFn = fixture(['Q1', 'Q2', 'Q3', 'Q4'], [
      ...group('Q1', 'Machuca', 'Q298'),
      row('Q1', 'formationDate', '1991-01-01T00:00:00Z'),
      row('Q2', 'label', 'Pedro Machuca'), row('Q2', 'alias', 'Machuca'),
      row('Q2', 'type', 'Q5', 'human'), row('Q2', 'occupation', 'Q1028181', 'painter'), row('Q2', 'discogs', '4133585'),
      row('Q3', 'label', 'Cantante itinerante'), row('Q3', 'type', 'Q5', 'human'),
      row('Q3', 'occupation', 'Q177220', 'singer'), row('Q3', 'citizenship', 'Q155'),
      ...group('Q4', 'Os Artistas', 'Q155'), row('Q4', 'alias', 'Los Artistas'),
      row('Q4', 'formed', 'Q501', 'São Paulo', 'Q155'),
      row('Q4', 'genre', 'Q1413061', 'tropicália'),
    ]);
    const client = new WikidataClient(fetchFn, 'Atlas/Test');
    const found = await client.identify([{ name: 'Machuca' }, { name: 'Cantante itinerante' }, { name: 'Los Artistas' }]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(found.machuca).toMatchObject([{ name: 'Machuca', countryCode: 'CL', source: 'wikidata', begin: '1991' }]);
    expect(found['cantante itinerante']).toMatchObject([{ countryCode: undefined, countryHint: 'BR', type: 'Person' }]);
    expect(found['los artistas']).toMatchObject([{ wikidataId: 'Q4', countryCode: 'BR', area: 'São Paulo', tags: ['tropicália'] }]);
    const search = new URL(fetchFn.mock.calls[0][0]).searchParams.get('srsearch');
    expect(search).toContain('("Machuca" OR "Cantante itinerante" OR "Los Artistas")');
  });

  it('accede por QID sin búsqueda y reutiliza las fichas ya leídas; el canal resuelve homónimos', async () => {
    const fetchFn = fixture(['Q1', 'Q2'], [
      ...group('Q1', 'Homónimo', 'Q298'), row('Q1', 'youtube', CHANNEL),
      ...group('Q2', 'Homónimo', 'Q155'),
    ]);
    const client = new WikidataClient(fetchFn);
    const direct = await client.identify([{ name: 'Homónimo', wikidataId: 'Q1' }]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(new URL(fetchFn.mock.calls[0][0]).hostname).toBe('query.wikidata.org');
    expect(direct.homonimo).toMatchObject([{ countryCode: 'CL', wikidataId: 'Q1', youtubeIds: [CHANNEL] }]);
    await client.identify([{ name: 'Homónimo', wikidataId: 'Q1' }]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const byName = await client.identify([{ name: 'Homónimo' }]);
    expect(chooseIdentity(byName.homonimo, ['CL'])).toMatchObject({ certain: false, ambiguous: true });
    const linked = await client.identify([{ name: 'Homónimo', youtubeId: CHANNEL }]);
    expect(linked.homonimo).toMatchObject([{ countryCode: 'CL', wikidataId: 'Q1' }]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('filtra país, género y formación tras consultar el índice por propiedades', async () => {
    const tropical = (id: string) => row(id, 'genre', 'Q1413061', 'tropicália');
    const fetchFn = fixture(['Q10', 'Q11', 'Q12', 'Q13'], [
      ...group('Q10', 'Banda brasileña', 'Q155'), tropical('Q10'), row('Q10', 'formationDate', '1968-01-01T00:00:00Z'),
      ...group('Q11', 'Banda chilena', 'Q298'), tropical('Q11'), row('Q11', 'formationDate', '1969-01-01T00:00:00Z'),
      row('Q12', 'label', 'Disco Tropicália'), row('Q12', 'type', 'Q482994', 'album'), tropical('Q12'), row('Q12', 'origin', 'Q155'),
      ...group('Q13', 'Banda reciente', 'Q155'), tropical('Q13'), row('Q13', 'formationDate', '2022-01-01T00:00:00Z'),
    ]);
    const client = new WikidataClient(fetchFn);
    const found = await client.artists({ countryCode: 'BR', tags: ['tropicália', 'tropicalismo'], beginFrom: 1960, beginTo: 1970, groupsOnly: true });
    expect(found).toMatchObject([{ name: 'Banda brasileña', countryCode: 'BR', wikidataId: 'Q10', begin: '1968' }]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // Con los subgéneros incluidos y el país como origen o nacionalidad.
    const query = new URL(fetchFn.mock.calls[0][0]).searchParams.get('srsearch');
    expect(query).toContain('haswbstatement:P495=Q155|P27=Q155');
    expect(query).toContain('haswbstatement:P136=Q1413061');
    expect(ITEM_COUNTRIES.get('Q298')).toBe('CL');
  });

  it('una región se busca por sus ciudades y un subgénero cuenta para el género pedido', async () => {
    const fetchFn = fixture(['Q20'], [
      row('Q20', 'label', 'Oi Polloi'), row('Q20', 'type', 'Q215380', 'musical group'), row('Q20', 'genre', 'Q274401', 'Oi!'),
      row('Q20', 'formed', 'Q23436', 'Edinburgh', 'Q145'),
    ]);
    const [found] = await new WikidataClient(fetchFn).artists({ countryCode: 'GB', region: 'scotland', tags: ['punk'] });
    const query = new URL(fetchFn.mock.calls[0][0]).searchParams.get('srsearch');
    expect(query).toContain('P740=Q22|P19=Q22|P740=Q4093');
    expect(query).toMatch(/P136=Q3071\|.*P136=Q274401/);
    expect(found).toMatchObject({ name: 'Oi Polloi', area: 'Edinburgh', countryCode: 'GB', tags: ['Oi!', 'punk'] });
  });

  it('quien hace sobre todo ese género va antes que quien lo roza, por citado que sea', async () => {
    const person = (id: string, name: string, ...genres: string[]) => [
      row(id, 'label', name), row(id, 'type', 'Q5'), row(id, 'musicbrainz', 'x'), row(id, 'origin', 'Q17'), ...genres.map((g) => row(id, 'genre', g)),
    ];
    const fetchFn = fixture(['Q31', 'Q32'], [...person('Q31', 'Namie Amuro', 'Q131578', 'Q37073', 'Q45981', 'Q11401'), ...person('Q32', 'Zeebra', 'Q11401')]);
    const found = await new WikidataClient(fetchFn).artists({ countryCode: 'JP', tags: ['hip hop'] });
    expect(found.map((a) => a.name)).toEqual(['Zeebra', 'Namie Amuro']);
  });

  it('si el servicio de consultas está caído, lee las mismas fichas de la API principal', async () => {
    const claim = (value: unknown, rank = 'normal') => ({ rank, mainsnak: { datavalue: { value } } });
    const fetchFn = vi.fn(async (url: string) => {
      const { hostname, searchParams } = new URL(url);
      if (hostname === 'query.wikidata.org') return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
      if (searchParams.get('action') === 'query') return response({ query: { search: [{ title: 'Q20' }], searchinfo: { totalhits: 1 } } });
      if (searchParams.get('props') === 'labels') return response({ entities: { Q23436: { id: 'Q23436', labels: { en: { value: 'Edinburgh' } } }, Q5741069: { id: 'Q5741069', labels: { en: { value: 'rock band' } } } } });
      return response({ entities: { Q20: {
        id: 'Q20', labels: { en: { value: 'The Exploited' } }, aliases: { en: [{ value: 'Exploited' }] },
        claims: {
          P31: [claim({ id: 'Q5741069' })], P136: [claim({ id: 'Q274401' })], P495: [claim({ id: 'Q145' })], P740: [claim({ id: 'Q23436' })],
          P571: [claim({ time: '+1979-00-00T00:00:00Z' }), claim({ time: '+1985-00-00T00:00:00Z' }, 'deprecated')],
        },
      } } });
    });
    const client = new WikidataClient(fetchFn);
    expect(await client.artists({ countryCode: 'GB', region: 'scotland', tags: ['punk'] })).toMatchObject([
      { name: 'The Exploited', type: 'Group', countryCode: 'GB', area: 'Edinburgh', begin: '1979', tags: ['oi!', 'punk'] },
    ]);
    // La pausa es solo del servicio caído: la app sigue preguntando por la otra vía.
    expect(client.retryAt).toBeUndefined();
  });

  it('respeta Retry-After sin volver a pedir datos durante una pausa del servicio', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 503, headers: { 'Retry-After': '30' } }));
    const client = new WikidataClient(fetchFn);
    await expect(client.identify([{ name: 'Banda' }])).rejects.toThrow('503');
    expect(client.retryAt).toBeGreaterThan(Date.now() + 28_000);
    await expect(client.artists({ countryCode: 'BR', tags: ['tropicália'] })).rejects.toThrow('temporalmente ocupado');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('pausas cortas de Wikidata', () => {
  it('espera los segundos que pide y repite la petición, en vez de dejar la lista sin comprobar', async () => {
    vi.useFakeTimers();
    try {
      const fetchFn = vi.fn()
        .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '6' } }))
        .mockImplementation(async () => new Response(JSON.stringify({ query: { search: [], searchinfo: { totalhits: 0 } } })));
      const client = new WikidataClient(fetchFn);
      const job = client.identify([{ name: 'Mulatu Astatke' }]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(fetchFn).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4000);
      expect(await job).toEqual({ 'mulatu astatke': [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('D2: respaldo de entidades sin P495', () => {
  it('resuelve P17 de las ciudades P19/P740 cuando SPARQL falla para no perder countryCode', async () => {
    const claim = (value: unknown, rank = 'normal') => ({ rank, mainsnak: { datavalue: { value } } });
    const fetchFn = vi.fn(async (url: string) => {
      const { hostname, searchParams } = new URL(url);
      if (hostname === 'query.wikidata.org') return new Response('', { status: 503 });
      if (searchParams.get('action') === 'query') return response({ query: { search: [{ title: 'Q20' }], searchinfo: { totalhits: 1 } } });
      if (searchParams.get('props') === 'labels') {
        return response({ entities: { Q23436: { id: 'Q23436', labels: { en: { value: 'Edinburgh' } } }, Q5741069: { id: 'Q5741069', labels: { en: { value: 'rock band' } } } } });
      }
      if (searchParams.get('props') === 'claims') {
        return response({ entities: { Q23436: { id: 'Q23436', claims: { P17: [claim({ id: 'Q145' })] } } } });
      }
      return response({ entities: { Q20: {
        id: 'Q20', labels: { en: { value: 'Only City Band' } },
        claims: { P31: [claim({ id: 'Q5741069' })], P740: [claim({ id: 'Q23436' })] },
      } } });
    });
    const client = new WikidataClient(fetchFn);
    const found = await client.identify([{ name: 'Only City Band' }]);
    expect(found['only city band']).toMatchObject([{ name: 'Only City Band', countryCode: 'GB', area: 'Edinburgh' }]);
  });
});
