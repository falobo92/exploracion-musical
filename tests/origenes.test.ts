import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtistIdentity, ArtistLookup, Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';
import { planJourney } from '@/lib/journey';
import { toVec } from '@/lib/sphere';

const mocks = vi.hoisted(() => ({
  local: vi.fn(),
  remote: vi.fn(),
}));

vi.mock('@/platform/bridge', () => ({
  bridge: { platform: 'desktop', catalog: { identify: mocks.local }, musicbrainz: { identify: mocks.remote }, ytm: {} },
  errorMessage: (e: Error) => e.message,
}));
vi.mock('@/lib/cache', () => ({ cacheGet: async () => null, cacheSet: async () => undefined }));

const { knowOrigins, useOriginStatus } = await import('@/lib/knowOrigins');
const { countryOfTrack, useLibrary } = await import('@/stores/library');

const CHANNEL = 'UC' + 'j'.repeat(22);
const identity = (name: string, countryCode: string, youtubeIds: string[] = []): ArtistIdentity => ({ name, countryCode, youtubeIds, source: 'wikidata', tags: [], score: 100 });
const song = (artist: string, extra: Partial<Track> = {}): Track => ({ id: `${artist}-${Math.random()}`, title: 't', artist, ...extra });
const answer = (rows: ArtistIdentity[]) => async (artists: ArtistLookup[]) =>
  Object.fromEntries(artists.flatMap((a) => {
    const found = rows.filter((r) => artistLookupKey(r.name) === artistLookupKey(a.name));
    return found.length ? [[artistLookupKey(a.name), found]] : [];
  }));
const known = () => useLibrary.getState().artistCountry;

beforeEach(() => {
  mocks.local.mockReset().mockImplementation(async () => ({}));
  mocks.remote.mockReset().mockImplementation(async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), []])));
  useLibrary.setState({ artistCountry: {} });
});

describe('orígenes de una lista', () => {
  it('una canción con país no enseña el de un nombre que puede llevar otro', async () => {
    await knowOrigins([song('Juice', { countryCode: 'NO', countrySource: 'wikidata' }), song('Fleetwood Mac', { countryCode: 'GB', countrySource: 'wikidata' })]);
    expect(known()).toEqual({ 'fleetwood mac': 'GB' });
  });

  it('pregunta al catálogo de una vez, sin repetir artistas ni volver a preguntar', async () => {
    mocks.local.mockImplementation(answer([identity('Elton John', 'GB'), identity('Fleetwood Mac', 'GB')]));
    const list = [song('Elton John'), song('Elton John'), song('Fleetwood Mac')];
    await knowOrigins(list);
    await knowOrigins([...list]);
    expect(mocks.local).toHaveBeenCalledTimes(1);
    expect(mocks.local.mock.calls[0][0]).toHaveLength(2);
    expect(known()).toEqual({ 'elton john': 'GB', 'fleetwood mac': 'GB' });
    expect(mocks.remote).not.toHaveBeenCalled();
  });

  it('un nombre corto solo se guarda por su canal, y lo ambiguo no se guarda', async () => {
    mocks.local.mockImplementation(answer([identity('Journey', 'US', [CHANNEL]), identity('Muse', 'GB'), identity('Dos Bandas Iguales', 'CL'), identity('Dos Bandas Iguales', 'AR')]));
    await knowOrigins([song('Journey', { artistId: CHANNEL }), song('Muse'), song('Dos Bandas Iguales')]);
    expect(known()).toEqual({ [CHANNEL]: 'US' });
    expect(countryOfTrack(song('Journey', { artistId: CHANNEL }), known())).toBe('US');
    expect(countryOfTrack(song('Journey'), known())).toBeUndefined();
  });

  it('aprende de las canciones con país confirmado, nunca de una suposición', async () => {
    await knowOrigins([
      song('Sol y Lluvia', { countryCode: 'CL' }),
      song('Banda Dudosa', { countryCode: 'PE', countryUnchecked: true }),
      song('Banda Inventada', { countryCode: 'MX', aboutSource: 'ai' }),
      song('Banda Cercana', { countryHint: 'ES' }),
    ]);
    expect(known()).toEqual({ 'sol y lluvia': 'CL' });
  });

  it('lo que llega de la red después entra en el viaje', async () => {
    mocks.remote.mockImplementation(async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), [{ name: n, countryCode: 'ES', tags: [], score: 100 }]])));
    const list = [song('Elton Tardío', { countryCode: 'GB' }), song('La Raíz')];
    const points: Record<string, [number, number]> = { GB: [51, 0], ES: [40, -3] };
    const route = () => planJourney(list, (t) => {
      const at = points[countryOfTrack(t, known()) ?? ''];
      return at && toVec(...at);
    }).legs;
    expect(route()).toHaveLength(0);
    await knowOrigins(list);
    await vi.waitFor(() => expect(useOriginStatus.getState().keys.size).toBe(0));
    expect(route()).toHaveLength(1);
  });
});
