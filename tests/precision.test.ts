import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity, Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';
import { searchIntent } from '@shared/searchIntent';
import {
  EMPTY_CRITERIA,
  describeMethod,
  discover,
} from '@/lib/discovery';
import { isSingleTrack, looksLikeChannel } from '@/lib/quality';
import { interpret } from '@/lib/interpret';

const mocks = vi.hoisted(() => ({
  cacheSet: vi.fn(async () => undefined),
  cacheGet: vi.fn(async () => null),
  identify: vi.fn<AtlasBridge['musicbrainz']['identify']>(async () => ({})),
  runExploration: vi.fn(),
}));

vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    ytm: {},
    musicbrainz: { identify: mocks.identify },
  },
  errorMessage: (e: Error) => e.message,
  isLoginError: () => false,
}));

vi.mock('@/lib/cache', () => ({
  cacheGet: mocks.cacheGet,
  cacheSet: mocks.cacheSet,
}));

vi.mock('@/lib/exploreRun', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/exploreRun')>()),
  runExploration: mocks.runExploration,
}));

vi.mock('@/hooks/useAtlas', () => ({ listeningInput: () => ({}) }));
vi.mock('@/lib/listening', () => ({
  knownMusic: () => ({ ids: new Set<string>(), artists: new Set<string>(), names: [] }),
  countryListening: () => [],
  nextDestinations: () => ['CL', 'AR'],
}));

const { useExplore, cacheTtlFor } = await import('@/stores/explore');
const knowledge = await import('@/lib/knowledge');
const { canonicalQuery } = await import('@/lib/searchQuery');
const { useLibrary } = await import('@/stores/library');
const { locateArtists } = await import('@/lib/enrich');

const t = (id: string, artist: string, title = id, extra: Partial<Track> = {}): Track => ({
  id: `yt:${id}`,
  videoId: id,
  artist,
  title,
  kind: 'song',
  durationSec: 210,
  ...extra,
});
const who = (name: string, countryCode?: string, extra: Partial<ArtistIdentity> = {}): ArtistIdentity => ({
  name,
  countryCode,
  tags: [],
  score: 100,
  ...extra,
});
const accounts = { youtube: { connected: false }, spotify: { connected: false } };

function fakeBridge(search: AtlasBridge['ytm']['search'], artists: Record<string, ArtistIdentity[]> = {}): AtlasBridge {
  return {
    platform: 'desktop',
    ytm: {
      search,
      searchPlaylists: async () => [],
      playlistTracks: async () => [],
      radio: async () => [],
      suggestions: async () => [],
    },
    spotify: { search: async () => [] },
    musicbrainz: {
      artists: async () => [],
      recordings: async () => [],
      locate: async () => null,
      identify: async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), artists[n] ?? []])),
      areaCountries: async () => ({}),
    },
    knowledge: { summary: async () => null },
  } as unknown as AtlasBridge;
}

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.clearAllMocks();
  useLibrary.setState({ artistCountry: {} });
  useExplore.setState({ criteria: { ...EMPTY_CRITERIA }, results: [], note: null, status: 'idle', error: null, progress: '', recent: [], variant: 0 });
});

afterEach(() => {
  useExplore.getState().cancel();
  vi.useRealTimers();
});

describe('W2-1: períodos abiertos', () => {
  it('«rock emergente chileno del año 2020 en adelante» fija 2020 hasta hoy y emergente', () => {
    const now = 2026;
    const intent = searchIntent('rock emergente chileno del año 2020 en adelante', now);
    expect(intent.released).toEqual({ from: 2020, to: now });
    expect(intent.emerging).toBe(true);
    const interp = interpret('rock emergente chileno del año 2020 en adelante');
    expect(interp.places).toEqual(['CL']);
    expect(interp.intent?.released).toEqual({ from: 2020, to: new Date().getFullYear() });
  });
});

describe('W2-1: compilados, batallas y canales', () => {
  it('filtra compilados, top N, lo mejor de, mix, batallas y freestyle fuera de rap/hip hop', () => {
    expect(isSingleTrack(t('1', 'CENTRALDELASBATALLAS', 'LAS 5 BATALLAS MÁS VISTAS DE LA HISTORIA'))).toBe(false);
    expect(isSingleTrack(t('2', 'Canal', 'Top 10 canciones de rock chileno'))).toBe(false);
    expect(isSingleTrack(t('3', 'Canal', 'Lo mejor de Los Prisioneros'))).toBe(false);
    expect(isSingleTrack(t('4', 'Canal', 'Compilado indie 2025'))).toBe(false);
    expect(isSingleTrack(t('5', 'Canal', 'Rock Chileno Mix'))).toBe(false);
    expect(isSingleTrack(t('6', 'MC', 'Batalla de gallos final'))).toBe(false);
    expect(isSingleTrack(t('7', 'MC', 'Freestyle en la plaza'))).toBe(false);
    // En rap/hip hop se permite freestyle/batalla, pero no un ranking de «más vistas».
    expect(isSingleTrack(t('8', 'MC', 'Freestyle en la plaza'), { allowFreestyle: true })).toBe(true);
    expect(isSingleTrack(t('9', 'MC', 'Batalla de gallos final'), { allowFreestyle: true })).toBe(true);
    expect(isSingleTrack(t('10', 'CENTRALDELASBATALLAS', 'LAS 5 BATALLAS MÁS VISTAS'), { allowFreestyle: true })).toBe(false);
  });

  it('detecta canales genéricos sin rechazar bandas reales', () => {
    expect(looksLikeChannel('Pasión Rockera Chilena', ['CL'])).toBe(true);
    expect(looksLikeChannel('Pasión Rockera Chilena')).toBe(true);
    expect(looksLikeChannel('CENTRALDELASBATALLAS', ['CL'])).toBe(true);
    expect(looksLikeChannel('Lo mejor del Rock', ['CL'])).toBe(true);
    expect(looksLikeChannel('Top 5 Rock')).toBe(true);
    expect(looksLikeChannel('Los Prisioneros', ['CL'])).toBe(false);
    expect(looksLikeChannel('Hesse Kassel', ['CL'])).toBe(false);
    expect(looksLikeChannel('Candelabro', ['CL'])).toBe(false);
    expect(looksLikeChannel('Teodioteodio', ['CL'])).toBe(false);
    expect(looksLikeChannel('Cámara Chilena de la Destrucción', ['CL'])).toBe(false);
  });
});

describe('W2-1: rescate estricto y orden de evidencia', () => {
  it('con período explícito rechaza pistas sin año, compilados, batallas y canales', async () => {
    const candidates = [
      t('ok', 'Banda Precisa Cl', 'Faro', { year: '2024' }),
      t('noyear', 'Banda Sin Fecha Cl', 'Niebla'),
      t('old', 'Banda Vieja Cl', 'Ayer', { year: '2018' }),
      t('comp', 'Banda Compilada Cl', 'Lo mejor de mi banda', { year: '2024' }),
      t('battle', 'MC Battle Cl', 'LAS 5 BATALLAS MÁS VISTAS', { year: '2024' }),
      t('chan', 'Pasión Rockera Chilena', 'Riff', { year: '2024' }),
      t('caps', 'CENTRALDELASBATALLAS', 'Final', { year: '2024' }),
    ];
    const bridge = fakeBridge(async () => candidates);
    bridge.musicbrainz.identify = async () => {
      throw new Error('503');
    };
    const criteria = { ...EMPTY_CRITERIA, text: 'rock emergente chileno del año 2020 en adelante', popularity: 'any' as const, count: 10 };
    const { tracks, log } = await discover(criteria, {
      bridge, accounts, ai: { async run({ onPick }) {
        for (const t of candidates) onPick({ artist: t.artist, title: t.title, countryCode: 'CL', genre: 'rock', debut: '2022' });
      } },
    });
    expect(tracks.map((x) => x.videoId)).toEqual(['ok']);
    expect(tracks[0]).toMatchObject({ countryHint: 'CL', countryUnchecked: true });
    expect(tracks[0].countryCode).toBeUndefined();
    expect(log).toMatchObject({ unchecked: 1, verified: 0, requested: 10, found: 1 });
    expect(describeMethod(criteria, log)).toContain('Encontré 1 de 10 canciones (0 de 10 con evidencia).');
  });

  it('conserva countryCode preexistente en rescate marcándolo countryUnchecked y lo ordena tras las verificadas', async () => {
    const bridge = fakeBridge(
      async () => [
        t('res-pop', 'Banda Rescatada Sin Pop W2', 'Oeste', { year: '2024', countryCode: 'CL' }),
        t('res-ok', 'Banda Rescatada W2', 'Sur', { year: '2024', countryCode: 'CL', views: 500 }),
        t('ver-pop', 'Banda Verificada Sin Pop W2', 'Este', { year: '2024' }),
      ],
    );
    bridge.musicbrainz.artists = async () => [
      { id: 'mb-ver', ...who('Banda Verificada W2', 'CL', { type: 'Group', begin: '2021', tags: ['rock'] }) },
      { id: 'mb-ver-pop', ...who('Banda Verificada Sin Pop W2', 'CL', { type: 'Group', begin: '2021', tags: ['rock'] }) },
    ];
    bridge.musicbrainz.recordings = async () => [
      { artistId: 'mb-ver', title: 'Norte', year: '2024' },
      { artistId: 'mb-ver-pop', title: 'Este', year: '2024' },
    ];
    const baseSearch = bridge.ytm.search;
    bridge.ytm.search = async (q, opts) => {
      if (q === 'Banda Verificada W2 Norte') return [t('ver-ok', 'Banda Verificada W2', 'Norte', { year: '2024', views: 400 })];
      if (q === 'Banda Verificada Sin Pop W2 Este') return [t('ver-pop', 'Banda Verificada Sin Pop W2', 'Este', { year: '2024' })];
      if (opts?.kinds?.length === 1 && opts.kinds[0] === 'video') return [];
      return baseSearch(q, opts);
    };
    bridge.musicbrainz.identify = async () => {
      throw new Error('503');
    };
    const criteria = { ...EMPTY_CRITERIA, text: 'rock emergente chileno del año 2020 en adelante', popularity: 'hidden' as const, count: 10 };
    const { tracks, log } = await discover(criteria, {
      bridge, accounts, ai: { async run({ onPick }) {
        onPick({ artist: 'Banda Rescatada Sin Pop W2', title: 'Oeste', countryCode: 'CL', genre: 'rock', debut: '2022' });
        onPick({ artist: 'Banda Rescatada W2', title: 'Sur', countryCode: 'CL', genre: 'rock', debut: '2022' });
      } },
    });
    expect(tracks.map((x) => x.videoId)).toEqual(['ver-ok', 'ver-pop', 'res-ok', 'res-pop']);
    expect(tracks.map((x) => Boolean(x.countryUnchecked))).toEqual([false, false, true, true]);
    expect(tracks.map((x) => Boolean(x.popularityUnchecked))).toEqual([false, true, false, true]);
    expect(tracks.find((x) => x.videoId === 'res-ok')?.countryCode).toBe('CL');
    expect(log).toMatchObject({ verified: 2, unverified: 2, unchecked: 2, requested: 10, found: 4 });
  });
});

describe('W2-1: refiltrado tardío y TTL de caché', () => {
  it('elimina un artista argentino descubierto por locateArtists en una búsqueda estricta de CL y actualiza la nota', async () => {
    vi.useFakeTimers();
    const clTrack = t('cl1', 'Banda Chilena Real', 'Cordillera', { year: '2024', countryCode: 'CL' });
    const arTrack = t('ar1', 'Banda Argentina Tardía', 'Pampa', { year: '2024', countryHint: 'CL', countryUnchecked: true });
    useExplore.setState({
      results: [clTrack, arTrack],
      status: 'done',
      note: {
        title: 'Rock chileno',
        interpretation: '',
        chips: ['Chile'],
        story: '',
        storyStatus: 'none',
        method: '',
        selection: '1 de 2 artistas tienen su origen en Chile comprobado en MusicBrainz.',
        countries: ['CL'],
        strictCountries: ['CL'],
        strictPeriod: { from: 2020, to: 2026 },
      },
    });
    mocks.identify.mockResolvedValueOnce({
      'banda argentina tardia': [who('Banda Argentina Tardía', 'AR', { type: 'Group', begin: '2022' })],
    });
    locateArtists([clTrack, arTrack]);
    await vi.runAllTimersAsync();
    const state = useExplore.getState();
    expect(state.results.map((x) => x.videoId)).toEqual(['cl1']);
    expect(state.note?.selection).toContain('1 de 1 artistas con origen comprobado en Chile.');
    expect(state.note?.selection).toContain('Descarté 1 artista de otros países (Banda Argentina Tardía (Argentina)).');
    expect(state.note?.droppedOtherCountry).toBe(1);
    expect(state.note?.droppedExamples).toEqual(['Banda Argentina Tardía (Argentina)']);
  });

  it('descarta al instante si la caché local de países ya contradice strictCountries', () => {
    const arTrack = t('ar2', 'Grupo Vecino Cached', 'Río', { countryHint: 'CL', countryUnchecked: true });
    useLibrary.setState({ artistCountry: { 'grupo vecino cached': 'AR' } });
    useExplore.setState({
      results: [arTrack],
      status: 'done',
      note: {
        title: 'Chile',
        interpretation: '',
        chips: [],
        story: '',
        storyStatus: 'none',
        method: '',
        countries: ['CL'],
        strictCountries: ['CL'],
      },
    });
    locateArtists([arTrack]);
    expect(mocks.identify).not.toHaveBeenCalled();
    expect(useExplore.getState().results).toEqual([]);
    expect(useExplore.getState().error).toContain('no quedaron canciones');
  });

  it('descarta pistas cuyo año confirmado cae fuera de strictPeriod y confirma país coincidente', () => {
    const oldTrack = t('y1', 'Grupo Viejo', 'Pasado', { countryCode: 'CL' });
    const okTrack = t('y2', 'Grupo Nuevo', 'Presente', { countryHint: 'CL', countryUnchecked: true });
    useExplore.setState({
      results: [oldTrack, okTrack],
      status: 'done',
      note: {
        title: 'Rock 2020–2026',
        interpretation: '',
        chips: [],
        story: '',
        storyStatus: 'none',
        method: '',
        countries: ['CL'],
        strictCountries: ['CL'],
        strictPeriod: { from: 2020, to: 2026 },
      },
    });
    const res = useExplore.getState().applyLateFilter({
      [oldTrack.id]: { year: '2017', estimatedYear: false },
      [okTrack.id]: { countryCode: 'CL', year: '2023', estimatedYear: false },
    });
    expect(res.removed).toBe(1);
    const state = useExplore.getState();
    expect(state.results).toHaveLength(1);
    expect(state.results[0]).toMatchObject({ videoId: 'y2', countryCode: 'CL', year: '2023', estimatedYear: false });
    expect(state.results[0].countryUnchecked).toBeUndefined();
    expect(state.note?.selection).toContain('1 de 1 artistas con origen comprobado en Chile.');
    expect(state.note?.selection).toContain('fuera del período 2020–2026');
  });

  it('descarta artistas de otro género aunque su país coincida cuando se recupera MusicBrainz', async () => {
    vi.useFakeTimers();
    const wrong = t('br-jazz', 'Café Jazz Tardío', 'Tropicália Café', { countryHint: 'BR', countryUnchecked: true });
    const right = t('br-trop', 'Banda Tropicalista Tardía', 'Canción', { countryHint: 'BR', countryUnchecked: true });
    useExplore.setState({
      results: [wrong, right],
      status: 'done',
      note: {
        title: 'Tropicália', interpretation: '', chips: [], story: '', storyStatus: 'none', method: '',
        countries: ['BR'], strictCountries: ['BR'], strictGenres: ['tropicália', 'tropicalismo'],
      },
    });
    mocks.identify.mockResolvedValueOnce({
      'cafe jazz tardio': [who(wrong.artist, 'BR', { tags: ['jazz'] })],
      'banda tropicalista tardia': [who(right.artist, 'BR', { tags: ['tropicalismo'] })],
    });
    locateArtists([wrong, right]);
    await vi.runAllTimersAsync();
    expect(useExplore.getState().results).toEqual([expect.objectContaining({ id: right.id, countryCode: 'BR', countryUnchecked: undefined })]);
    expect(useExplore.getState().note?.selection).toContain('de otros géneros');
  });

  it('limita el TTL de caché a 1 hora si hay pistas sin comprobar país o popularidad', async () => {
    const HOUR = 60 * 60_000;
    const MONTH = 30 * 24 * HOUR;
    knowledge.resetKnowledgeForTests();
    const saved = async (text: string) => {
      const query = canonicalQuery({ ...EMPTY_CRITERIA, text }, interpret(text));
      // Leer la búsqueda dentro de su vigencia, y comprobar cuánto dura.
      const now = Date.now();
      const soon = await knowledge.findSearch(query, { count: 1, aiActive: false, now });
      const later = await knowledge.findSearch(query, { count: 1, aiActive: false, now: now + 2 * HOUR });
      return { soon: Boolean(soon), later: Boolean(later) };
    };
    const note = { title: 'Rock', interpretation: '', chips: [], story: '', storyStatus: 'none' as const, method: '', countries: ['CL'] };
    const clean = [t('c1', 'A', 'Uno', { countryCode: 'CL' })];
    const noCountry = [t('c2', 'B', 'Dos', { countryUnchecked: true })];
    const noPop = [t('c3', 'C', 'Tres', { popularityUnchecked: true })];
    expect(cacheTtlFor(clean)).toBe(MONTH);
    expect(cacheTtlFor(noCountry)).toBe(HOUR);
    expect(cacheTtlFor(noPop)).toBe(HOUR);

    mocks.runExploration.mockResolvedValueOnce({ tracks: noCountry, note });
    await useExplore.getState().run({ text: 'rock chileno w2 country' });
    await flush();
    expect(await saved('rock chileno w2 country')).toEqual({ soon: true, later: false });

    mocks.runExploration.mockResolvedValueOnce({ tracks: noPop, note });
    await useExplore.getState().run({ text: 'rock chileno w2 pop' });
    await flush();
    expect(await saved('rock chileno w2 pop')).toEqual({ soon: true, later: false });

    mocks.runExploration.mockResolvedValueOnce({ tracks: clean, note });
    await useExplore.getState().run({ text: 'rock chileno w2 clean' });
    await flush();
    expect(await saved('rock chileno w2 clean')).toEqual({ soon: true, later: true });
  });

  it('una escena que quedó corta se guarda un día: volver a ella no gasta otra consulta, pero se reintenta pronto', async () => {
    const note = {
      title: 'Tropicália', interpretation: '', chips: [], story: '', storyStatus: 'none' as const,
      method: '', countries: ['BR'], strictGenres: ['tropicália', 'tropicalismo'],
    };
    const tracks = [t('partial-scene', 'Grupo de Prueba', 'Uno', { countryCode: 'BR' })];
    mocks.runExploration.mockResolvedValueOnce({ tracks, note });
    knowledge.resetKnowledgeForTests();
    await useExplore.getState().run({ countryCode: 'BR', scene: 'Tropicália', count: 50 });
    expect(useExplore.getState().results).toEqual(tracks);
    await flush();
    const query = canonicalQuery({ ...EMPTY_CRITERIA, countryCode: 'BR', scene: 'Tropicália' }, null);
    const after = (hours: number) => knowledge.findSearch(query, { count: 50, aiActive: false, now: Date.now() + hours * 3600_000 });
    expect((await after(0.5))?.tracks).toHaveLength(1);
    expect(await after(25)).toBeNull();
  });
});
