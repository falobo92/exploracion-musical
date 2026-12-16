import { describe, expect, it } from 'vitest';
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
