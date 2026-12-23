import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { centuryIn, centuryMeant, searchIntent } from '@shared/searchIntent';
import { withCache } from '@/lib/cache';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { findByEvidence, forgetPages } from '@/lib/evidence';
import { interpret } from '@/lib/interpret';
import { premiseOf } from '@/lib/premise';

const premise = (text: string) => premiseOf({ ...EMPTY_CRITERIA, text }, interpret(text));

/** Un puente en el que existe todo: así se ve qué pierde la caché por el camino. */
const PARTS = {
  ytm: ['search', 'searchPlaylists', 'playlistTracks', 'radio', 'artistSongs', 'artists', 'artistPage', 'album', 'suggestions', 'passList', 'myPlaylists', 'likedSongs', 'createPlaylist', 'rate'],
  spotify: ['search', 'open', 'myPlaylists', 'playlistTracks', 'createPlaylist'],
  musicbrainz: ['artists', 'recordings', 'locate', 'identify', 'areaCountries', 'status', 'credits'],
  wikidata: ['artists', 'identify'],
  knowledge: ['summary', 'scene', 'pages'],
};
const full = () => Object.fromEntries(Object.entries(PARTS).map(([part, methods]) => [part, Object.fromEntries(methods.map((m) => [m, vi.fn(async () => [])]))])) as unknown as AtlasBridge;

describe('las fuentes llegan hasta la búsqueda', () => {
  it('la caché no deja fuera ninguna función del puente', () => {
    const wrapped = withCache(full()) as unknown as Record<string, Record<string, unknown>>;
    for (const [part, methods] of Object.entries(PARTS)) for (const m of methods) expect(typeof wrapped[part][m], `${part}.${m}`).toBe('function');
  });

  it('con el puente que usa la app, la búsqueda lee Wikipedia', async () => {
    forgetPages();
    const raw = full();
    const result = await findByEvidence({ bridge: withCache(raw), premise: premise('canciones de películas chilenas')!, count: 5, popularity: 'any' });
    expect(raw.knowledge.pages).toHaveBeenCalled();
    expect(result.unreachable).toBe(false);
  });

  it('la página tiene permiso para abrir cada Wikipedia que se consulta', () => {
    const html = readFileSync('src/renderer/index.html', 'utf8');
    for (const lang of ['es', 'en', 'pt', 'fr', 'it', 'de']) expect(html).toContain(`https://${lang}.wikipedia.org`);
  });
});

describe('siglos', () => {
  it.each([
    ['música chilena de fines del siglo XIX', 1875, 1900], ['fin de siglo XIX', 1875, 1900], ['valses del siglo 19', 1801, 1900],
    ['19th century songs', 1801, 1900], ['early 20th century blues', 1901, 1925], ['salsa de mediados del siglo XX', 1936, 1965], ['segunda mitad del siglo XX', 1950, 2000],
  ])('%s', (text, from, to) => expect(centuryIn(text)).toMatchObject({ from, to }));

  it('el siglo en curso llega hasta hoy, y no hay siglos imposibles', () => {
    expect(searchIntent('rock chileno del siglo XXI', 2026).released).toEqual({ from: 2001, to: 2026 });
    expect(centuryIn('canciones del siglo 45')).toBeUndefined();
  });

  it('«siglo IX» sugiere el XIX sin cambiarlo por su cuenta', () => {
    expect(centuryMeant('musica chilena de fin de siglo IX')).toBe('musica chilena de fin de siglo XIX');
    expect(centuryMeant('canciones del siglo XIX')).toBeUndefined();
    expect(centuryMeant('cantos del siglo XII')).toBeUndefined();
  });

  it('un siglo con discos lo comprueban los catálogos; uno anterior, las fuentes', () => {
    expect(premise('rock chileno del siglo XXI')).toBeNull();
    expect(premise('música chilena de fines del siglo XIX')).toMatchObject({ terms: [], places: ['CL'], years: { from: 1875, to: 1900 } });
  });

  it('la fecha es la de la canción, no la vida de su autor', async () => {
    forgetPages();
    const page = (title: string, text: string) => ({ title, lang: 'es' as const, url: `https://es.wikipedia.org/wiki/${title}`, text });
    const pages = [
      page('Flor del valle', "«'''Flor del valle'''» es una canción compuesta en 1882 por Ana Prado.\n[[Categoría:Canciones de México]]"),
      page('Lobo viejo', "«'''Lobo viejo'''» es una canción mexicana de Juan Soto (1886-1950).\n[[Categoría:Canciones de México]]"),
    ];
    const songs = [['Coro Norte', 'Flor del valle'], ['Juan Soto', 'Lobo viejo']].map(([artist, title]) => ({ id: `yt:${title}`, videoId: title, kind: 'song' as const, artist, title }));
    const bridge = {
      knowledge: { pages: async (q: { lang: string; namespace?: number }) => (q.lang !== 'es' ? [] : q.namespace === 14 ? [{ title: 'Categoría:Canciones de México', lang: 'es', url: '' }] : pages) },
      ytm: { search: async () => songs },
    } as unknown as AtlasBridge;
    const { tracks } = await findByEvidence({ bridge, premise: premise('canciones mexicanas del siglo XIX')!, count: 5, popularity: 'any' });
    expect(tracks.map((t) => t.title)).toEqual(['Flor del valle']);
    expect(tracks[0].evidence).toMatchObject({ match: { kind: 'work' }, claim: expect.stringContaining('1882') });
  });
});
