import { describe, expect, it } from 'vitest';
import type { ArtistIdentity } from '@shared/types';
import { eraConflict, genreOrigin, plausibleTags } from '@shared/genreEra';
import { interpret } from '@/lib/interpret';
import { admitSceneArtist, mergeSceneCandidate, type SceneCandidate } from '@/lib/sceneEvidence';
import { sceneIntent } from '@/lib/sceneIntent';

const who = (extra: Partial<ArtistIdentity>): ArtistIdentity => ({ name: 'X', tags: [], score: 100, ...extra });

describe('géneros imposibles para la época del artista', () => {
  it('reconoce el año de origen de los estilos con fecha clara', () => {
    expect(genreOrigin('New Wave')).toBe(1977);
    expect(genreOrigin('post-punk')).toBe(1977);
    expect(genreOrigin('reggaetón')).toBe(1990);
    expect(genreOrigin('bolero')).toBeUndefined();
    expect(genreOrigin('nueva ola')).toBeUndefined();
  });

  it('descarta «new wave» de Antonio Prieto (n. 1926) y conserva sus géneros reales', () => {
    const prieto = who({ name: 'Antonio Prieto', type: 'Person', begin: '1926', tags: ['bolero', 'canción melódica', 'vals peruano', 'new wave'] });
    expect(eraConflict(prieto, 'new wave')).toBe(true);
    expect(plausibleTags(prieto)).toEqual(['bolero', 'canción melódica', 'vals peruano']);
  });

  it('un solista nacido en los 60 sí puede hacer post-punk', () => {
    expect(eraConflict(who({ type: 'Person', begin: '1961' }), 'post-punk')).toBe(false);
  });

  it('un grupo formado mucho antes del estilo no lo hace; uno contemporáneo sí', () => {
    expect(eraConflict(who({ type: 'Group', begin: '1955' }), 'new wave')).toBe(true);
    expect(eraConflict(who({ type: 'Group', begin: '1975' }), 'new wave')).toBe(false);
  });

  it('nadie hace un estilo nacido después de su muerte o separación', () => {
    expect(eraConflict(who({ type: 'Group', begin: '1970', end: '1974' }), 'punk')).toBe(true);
    expect(eraConflict(who({ type: 'Person', begin: '1950', end: '2010' }), 'punk')).toBe(false);
  });

  it('sin fechas no se descarta nada', () => {
    expect(plausibleTags(who({ tags: ['new wave'] }))).toEqual(['new wave']);
  });
});

it('la escena «Post-punk chileno» no admite a un cantante de 1926 por la etiqueta «new wave» de Wikidata', () => {
  const plan = sceneIntent(
    { text: '', countryCode: 'CL', scene: 'Post-punk chileno', decade: '', popularity: 'any', count: 20 },
    interpret(''),
  );
  expect(plan).toBeTruthy();
  const map = new Map<string, SceneCandidate>();
  const prieto = mergeSceneCandidate(map, {
    name: 'Antonio Prieto',
    countryCode: 'CL',
    source: 'musicbrainz',
    catalogCandidates: [who({ name: 'Antonio Prieto', countryCode: 'CL', type: 'Person', begin: '1926', tags: ['bolero', 'new wave'] })],
  })!;
  expect(admitSceneArtist(prieto, plan!).status).toBe('rejected');
  // Control: la misma ficha con un nacimiento compatible con el estilo sí entra.
  const control = mergeSceneCandidate(map, {
    name: 'Cantante Ochentero',
    countryCode: 'CL',
    source: 'musicbrainz',
    catalogCandidates: [who({ name: 'Cantante Ochentero', countryCode: 'CL', type: 'Person', begin: '1961', tags: ['bolero', 'new wave'] })],
  })!;
  expect(admitSceneArtist(control, plan!).status).not.toBe('rejected');
});
