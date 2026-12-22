import { BandcampClient, cleanIndieQuery, type IndieRelease } from '../src/shared/bandcamp';
import { cached, cacheKey } from './cache';

const client = new BandcampClient((url, init) => fetch(url, init));

export function indieReleases(raw: unknown): Promise<IndieRelease[]> {
  const query = cleanIndieQuery(raw);
  if (!query) return Promise.resolve([]);
  // Lo aleatorio tiene que cambiar; lo nuevo y lo más vendido, no tanto.
  return cached(cacheKey('indie', query), query.order === 'rand' ? 900 : 6 * 3600, () => client.releases(query), { keep: (list) => list.length > 0 });
}
