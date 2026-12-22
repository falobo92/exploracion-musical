import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity, Track } from '@shared/types';
import { crateArtists, crateIdentities } from '@/lib/crates';
import { indieSong } from '@/lib/indie';
import { mergeSceneCandidate, type SceneCandidate } from '@/lib/sceneEvidence';

describe('de un disco a una canción', () => {
  const [artist] = crateIdentities([{ id: 7, artist: 'Grupo Raro, Otro', title: 'Primer LP', year: 1974, label: 'Sello', countryCode: 'ZM', tags: ['Psychedelic Rock'], songs: [{ videoId: 'bbbbbbbbbbb', seconds: 180, title: 'Noche' }] }]);
  const bridge = (found: Track[], alive = true) => ({ ytm: { search: vi.fn(async () => found) }, crates: { alive: vi.fn(async () => alive) } }) as unknown as AtlasBridge;

  it('la fecha es la del disco original, no la de la reedición', async () => {
    expect(artist).toMatchObject({ name: 'Grupo Raro', countryCode: 'ZM', source: 'discogs' });
    const reissue: Track = { id: 'yt:x', videoId: 'x', kind: 'song', title: 'Noche', artist: 'Grupo Raro', year: '2015', views: 900 };
    expect(await indieSong(bridge([reissue]), artist, (t) => Number(t.year) < 1980)).toMatchObject({ year: '1974', views: 900, origin: 'discogs' });
  });

  it('si no está en YouTube Music usa el vídeo de la ficha, solo si sigue existiendo', async () => {
    expect(await indieSong(bridge([]), artist)).toMatchObject({ videoId: 'bbbbbbbbbbb', kind: 'video', title: 'Noche', year: '1974', origin: 'discogs' });
    expect(await indieSong(bridge([], false), artist)).toBeNull();
  });

  it('un país probable no se afirma', () => {
    expect(crateIdentities([{ id: 8, artist: 'X Y', title: 'Z', countryCode: 'NL', countryGuessed: true, tags: [], songs: [] }])[0]).toMatchObject({ countryCode: undefined, countryHint: 'NL' });
  });

  it('no se consulta para bandas emergentes ni sin nada que pedir', async () => {
    const dig = vi.fn(async () => []);
    const b = { crates: { dig } } as unknown as AtlasBridge;
    await crateArtists(b, { countryCode: 'CL', tags: ['rock'], popularity: 'any', fresh: true });
    await crateArtists(b, { tags: [], popularity: 'any' });
    expect(dig).not.toHaveBeenCalled();
    await crateArtists(b, { countryCode: 'CL', tags: ['rock'], popularity: 'any' });
    expect(dig).toHaveBeenCalledTimes(1);
  });

  it('ante otro catálogo, el país de Discogs cede en cualquier orden', () => {
    const raw = (source: 'discogs' | 'wikidata', countryCode: string) => ({
      name: 'Grupo Raro', source, countryCode, catalogCandidates: [{ name: 'Grupo Raro', source, countryCode, tags: ['rock'], score: 100 } as ArtistIdentity],
    });
    for (const order of [['discogs', 'wikidata'], ['wikidata', 'discogs']] as const) {
      const map = new Map<string, SceneCandidate>();
      for (const s of order) mergeSceneCandidate(map, raw(s, s === 'wikidata' ? 'ZM' : 'GB'));
      const [entry] = map.values();
      expect(entry.catalogAmbiguous).toBeUndefined();
      expect(entry.catalog?.countryCode).toBe('ZM');
      expect(entry.countryCode).toBe('ZM');
    }
  });
});
