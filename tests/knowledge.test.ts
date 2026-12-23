import { beforeEach, describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { EMPTY_CRITERIA, type Criteria } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';
import { canonicalQuery, searchKey } from '@/lib/searchQuery';
import {
  CERTAIN_TTL_MS,
  UNCERTAIN_TTL_MS,
  VIEWS_FRESH_MS,
  findSearch,
  knowledgeStats,
  knownTracksOf,
  mergeKnown,
  pickFromKnown,
  rememberTracks,
  resetKnowledgeForTests,
  saveSearch,
  verifiedFacts,
  type KnownTrack,
} from '@/lib/knowledge';
import { evidenceOf, exportTracks } from '@/lib/export';

const keyOf = (text: string, extra: Partial<Criteria> = {}) => {
  const criteria = { ...EMPTY_CRITERIA, text, ...extra };
  return searchKey(canonicalQuery(criteria, text.trim() ? interpret(text) : null));
};

const t = (n: number, extra: Partial<Track> = {}): Track => ({
  id: `yt:v${n}`,
  videoId: `v${n}`,
  title: `Tema ${n}`,
  artist: `Banda ${n}`,
  kind: 'song',
  countryCode: 'CL',
  countrySource: 'musicbrainz',
  ...extra,
});

const note = { title: 'Rock chileno', interpretation: '', chips: [], story: 'Texto', storyStatus: 'done' as const, method: '', countries: ['CL'] };

beforeEach(() => resetKnowledgeForTests());

describe('consulta canónica', () => {
  it('frases equivalentes dan la misma consulta', () => {
    expect(keyOf('rock chileno')).toBe(keyOf('Rock de Chile'));
    expect(keyOf('rock chileno')).toBe(keyOf('  rock   chileno '));
    expect(keyOf('cumbia peruana de los 70')).toBe(keyOf('Cumbia de Perú de los 70'));
  });

  it('lo que cambia el resultado cambia la consulta', () => {
    expect(keyOf('rock chileno')).not.toBe(keyOf('rock argentino'));
    expect(keyOf('rock chileno')).not.toBe(keyOf('rock chileno', { popularity: 'hidden' }));
    expect(keyOf('rock chileno')).not.toBe(keyOf('rock chileno de los 80'));
    expect(keyOf('rock chileno')).not.toBe(keyOf('rock chileno sin guitarras'));
    // Un nombre propio o una región solo los conserva el texto.
    expect(keyOf('Los Prisioneros')).not.toBe(keyOf('Los Jaivas'));
    expect(keyOf('punk escocés')).not.toBe(keyOf('punk galés'));
    // Lo elegido en el mapa también cuenta.
    expect(keyOf('', { countryCode: 'CL', scene: 'Nueva canción' })).not.toBe(keyOf('', { countryCode: 'AR', scene: 'Nueva canción' }));
  });

  it('la cantidad no forma parte de la consulta', () => {
    expect(keyOf('rock chileno', { count: 10 })).toBe(keyOf('rock chileno', { count: 50 }));
  });

  it('es un JSON sin campos vacíos', () => {
    const query = canonicalQuery({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'rock chileno' }, interpret('rock chileno'));
    expect(query).toMatchObject({ v: 3, places: ['CL'], genres: ['rock'], popularity: 'hidden' });
    expect(query.text).toBeUndefined();
    expect(Object.values(query).every((v) => v !== undefined && !(Array.isArray(v) && !v.length))).toBe(true);
  });
});

describe('qué se considera cierto', () => {
  it('solo pistas reproducibles con país comprobado en un catálogo', () => {
    expect(verifiedFacts(t(1))).not.toBeNull();
    expect(verifiedFacts(t(2, { videoId: undefined }))).toBeNull();
    expect(verifiedFacts(t(3, { countryUnchecked: true }))).toBeNull();
    expect(verifiedFacts(t(4, { countrySource: undefined }))).toBeNull();
  });

  it('el año de la IA no cuenta y lo propio de una búsqueda no se guarda', () => {
    expect(verifiedFacts(t(1, { year: '1987', estimatedYear: true }))?.year).toBeUndefined();
    expect(verifiedFacts(t(1, { year: '1987' }))?.year).toBe('1987');
    const stored = verifiedFacts(t(1, { note: 'La IA dijo', countryHint: 'CL', origin: 'ai' }))!.track;
    expect(stored).not.toHaveProperty('note');
    expect(stored).not.toHaveProperty('countryHint');
  });

  it('el estilo sale de la ficha del artista o de la lista de Wikipedia de la escena', () => {
    expect(verifiedFacts(t(1), { tags: ['Post-Punk', 'rock'] })?.genres).toEqual(['post-punk', 'rock']);
    expect(verifiedFacts(t(1, { genreSource: 'wikipedia' }), { sceneGenre: 'Rock' })?.genres).toEqual(['rock']);
    // Lo que propone la IA no acredita el estilo.
    expect(verifiedFacts(t(1, { genreSource: 'ai' }), { sceneGenre: 'rock' })?.genres).toEqual([]);
  });

  it('al juntar datos: estilos sumados, el año más antiguo y las reproducciones más nuevas', () => {
    const old = verifiedFacts(t(1, { year: '1990', views: 100 }), { tags: ['rock'] }, 1000)!;
    const next = verifiedFacts(t(1, { year: '1987', views: 300 }), { tags: ['new wave'] }, 2000)!;
    const merged = mergeKnown(old, next);
    expect(merged).toMatchObject({ genres: ['new wave', 'rock'], year: '1987', views: 300, viewsAt: 2000, firstSeen: 1000 });
    // Si el catálogo cambió el país, los estilos anteriores eran de otro artista.
    const moved = mergeKnown(old, verifiedFacts(t(1, { countryCode: 'AR' }), { tags: ['tango'] }, 3000)!);
    expect(moved).toMatchObject({ countryCode: 'AR', genres: ['tango'] });
  });
});

describe('escena armada con lo comprobado', () => {
  const now = 10 * VIEWS_FRESH_MS;
  const row = (n: number, extra: Partial<KnownTrack> = {}): KnownTrack => ({
    ...verifiedFacts(t(n, { artist: `Banda ${Math.ceil(n / 3)}`, year: '1985', views: 20_000 }), { tags: ['rock'] }, now)!,
    ...extra,
  });
  const rows = Array.from({ length: 30 }, (_, i) => row(i + 1));
  const request = { country: 'CL', genres: ['rock'], popularity: 'any' as const, count: 10, random: () => 0.5, now };

  it('aplica país, estilo, período y dos canciones por artista', () => {
    const picked = pickFromKnown(rows, { ...request, released: { from: 1980, to: 1989 } })!;
    expect(picked).toHaveLength(10);
    const perArtist = new Map<string, number>();
    for (const p of picked) perArtist.set(p.artist, (perArtist.get(p.artist) ?? 0) + 1);
    expect(Math.max(...perArtist.values())).toBeLessThanOrEqual(2);
    expect(picked.every((p) => p.countryCode === 'CL' && p.year === '1985' && p.estimatedYear === false)).toBe(true);
    expect(pickFromKnown(rows, { ...request, released: { from: 1990, to: 1999 } })).toBeNull();
    expect(pickFromKnown(rows, { ...request, country: 'AR' })).toBeNull();
    expect(pickFromKnown(rows, { ...request, genres: ['cumbia'] })).toBeNull();
  });

  it('usa la misma equivalencia de estilos que la búsqueda en vivo', () => {
    const postPunk = rows.map((r) => ({ ...r, genres: ['post-punk'] }));
    expect(pickFromKnown(postPunk, request)).toHaveLength(10);
  });

  it('sin suficientes canciones no inventa: devuelve null', () => {
    expect(pickFromKnown(rows.slice(0, 9), request)).toBeNull();
  });

  it('la popularidad exige reproducciones vistas este mes', () => {
    expect(pickFromKnown(rows, { ...request, popularity: 'hidden' })).toHaveLength(10);
    const stale = rows.map((r) => ({ ...r, viewsAt: now - VIEWS_FRESH_MS - 1 }));
    expect(pickFromKnown(stale, { ...request, popularity: 'hidden' })).toBeNull();
    // Famosas: fuera de «Desconocida».
    const famous = rows.map((r) => ({ ...r, views: 5_000_000 }));
    expect(pickFromKnown(famous, { ...request, popularity: 'hidden' })).toBeNull();
    expect(pickFromKnown(famous, { ...request, popularity: 'known' })).toHaveLength(10);
  });
});

describe('base de búsquedas', () => {
  const query = canonicalQuery({ ...EMPTY_CRITERIA, text: 'rock chileno' }, interpret('rock chileno'));
  const save = (tracks: Track[], ai: string | null = 'claude:x:low', now = 1000) =>
    saveSearch({ query, criteria: { ...EMPTY_CRITERIA, text: 'rock chileno', count: 20 }, count: 20, tracks, note, ai }, now);

  it('sirve la misma cantidad o menos, recortada', async () => {
    await save(Array.from({ length: 20 }, (_, i) => t(i)));
    expect((await findSearch(query, { count: 10, aiActive: true, now: 2000 }))?.tracks).toHaveLength(10);
    expect((await findSearch(query, { count: 20, aiActive: true, now: 2000 }))?.tracks).toHaveLength(20);
    expect(await findSearch(query, { count: 30, aiActive: true, now: 2000 })).toBeNull();
  });

  it('dura un mes si todo está comprobado y una hora si no', async () => {
    await save([t(1)]);
    expect(await findSearch(query, { count: 1, aiActive: true, now: 1000 + CERTAIN_TTL_MS - 1 })).not.toBeNull();
    expect(await findSearch(query, { count: 1, aiActive: true, now: 1000 + CERTAIN_TTL_MS })).toBeNull();
    await save([t(1, { countryUnchecked: true })]);
    expect(await findSearch(query, { count: 1, aiActive: true, now: 1000 + UNCERTAIN_TTL_MS + 1 })).toBeNull();
  });

  it('una selección sin IA no reemplaza una con IA si ahora hay una activa', async () => {
    await save([t(1)], null);
    expect(await findSearch(query, { count: 1, aiActive: true, now: 2000 })).toBeNull();
    expect(await findSearch(query, { count: 1, aiActive: false, now: 2000 })).not.toBeNull();
  });

  it('guarda solo las canciones comprobadas, por país', async () => {
    expect(await rememberTracks([t(1), t(2, { countryUnchecked: true }), t(3, { countryCode: 'AR' })])).toBe(2);
    expect((await knownTracksOf('CL')).map((r) => r.id)).toEqual(['yt:v1']);
    expect((await knownTracksOf('AR')).map((r) => r.id)).toEqual(['yt:v3']);
    expect((await knowledgeStats()).tracks).toBe(2);
  });
});

describe('exportar como JSON estructurado', () => {
  it('incluye la consulta canónica y qué está comprobado de cada canción', () => {
    const query = canonicalQuery({ ...EMPTY_CRITERIA, text: 'rock chileno' }, interpret('rock chileno'));
    const tracks = [t(1, { year: '1986', views: 1200, genreSource: 'musicbrainz' }), t(2, { countryUnchecked: true, year: '1990', estimatedYear: true })];
    const data = JSON.parse(exportTracks(tracks, 'Rock chileno', 'json', (x) => x.countryCode, { query, note }));
    expect(data.schema).toBe('atlas.search/1');
    expect(data.query).toEqual(query);
    expect(data.tracks[0].verified).toEqual({ country: 'musicbrainz', genre: 'musicbrainz', year: true, popularity: true });
    expect(data.tracks[1].verified).toEqual(evidenceOf(tracks[1]));
    expect(data.tracks[1].verified).toMatchObject({ country: null, year: false, popularity: false });
  });
});
