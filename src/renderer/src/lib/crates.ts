import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import { artistLookupKey } from '@shared/musicbrainz';
import type { ArtistIdentity } from '@shared/types';
import type { IndieRequest } from './indie';

/** Discogs, convertido en fichas como las de los demás catálogos: quién es, de dónde, qué hace y qué canción buscar. */
const LIMIT = 80;
/** Los discos de los últimos dos años apenas están fichados, y casi nunca traen vídeo. */
const FRESH_FROM = new Date().getFullYear() - 1;

export function crateIdentities(discs: CrateDisc[]): ArtistIdentity[] {
  const found = new Map<string, ArtistIdentity>();
  for (const disc of discs) {
    // «A, B» son dos artistas: basta el primero para dar con la canción.
    const name = disc.artist.split(', ')[0];
    const key = artistLookupKey(name);
    if (!key) continue;
    const url = `https://www.discogs.com/release/${disc.id}`;
    const releases = disc.songs.map((song) => ({ title: disc.title, track: song.title, year: disc.year ? String(disc.year) : undefined, url, label: disc.label, video: { id: song.videoId, seconds: song.seconds } }));
    const previous = found.get(key);
    if (previous) {
      if (!previous.countryCode && !disc.countryGuessed) previous.countryCode = disc.countryCode;
      previous.releases!.push(...releases);
      continue;
    }
    found.set(key, {
      name,
      source: 'discogs',
      countryCode: disc.countryGuessed ? undefined : disc.countryCode,
      countryHint: disc.countryCode,
      tags: disc.tags,
      score: 100,
      url,
      releases,
    });
  }
  return [...found.values()];
}

export async function crateArtists(bridge: AtlasBridge, request: IndieRequest): Promise<ArtistIdentity[]> {
  if (!bridge.crates || request.fresh || request.popularity === 'known' || (request.released && request.released.from >= FRESH_FROM)) return [];
  if (!request.countryCode && !request.countries && !request.tags.length) return [];
  const discs = await bridge.crates.dig({
    countryCode: request.countryCode,
    countries: request.countryCode ? undefined : request.countries,
    tags: request.tags,
    years: request.released,
    guesses: true,
    limit: LIMIT,
  }).catch(() => []);
  return crateIdentities(discs);
}
