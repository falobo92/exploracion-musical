import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { artistLookupKey } from '@shared/musicbrainz';
import type { AccountsState, ArtistIdentity, Track } from '@shared/types';
import { interpret } from '@/lib/interpret';
import { cacheClear } from '@/lib/cache';
import { admitSceneArtist, enforceUncheckedCap, mergeSceneCandidate, type SceneCandidate } from '@/lib/sceneEvidence';
import { sceneIntent } from '@/lib/sceneIntent';
import { runScenePipeline } from '@/lib/scenePipeline';

const accounts = (spotify = false): AccountsState => ({
  youtube: { connected: true },
  spotify: { connected: spotify },
});

const track = (id: string, artist: string, title: string, extra: Partial<Track> = {}): Track => ({
  id,
  videoId: id,
  title,
  artist,
  durationSec: 210,
  kind: 'song',
  ...extra,
});

const idOf = (name: string, extra: Partial<ArtistIdentity> = {}): ArtistIdentity => ({
  name,
  countryCode: 'CL',
  type: 'Group',
  tags: ['rock'],
  score: 100,
  ...extra,
});

function makeBridge(opts: {
  wiki?: () => Promise<Array<{ name: string; title: string; url: string; lang: 'es' | 'en'; formed?: number }>>;
  mbArtists?: () => Promise<Array<{ id: string; name: string; countryCode?: string; area?: string; begin?: string; end?: string; tags: string[]; type?: string; score: number }>>;
  mbIdentify?: (names: string[]) => Promise<Record<string, ArtistIdentity[]>>;
  artistSongs?: (name: string) => Promise<Track[]>;
  ytSearch?: (q: string) => Promise<Track[]>;
  spotifySearch?: (q: string) => Promise<Track[]>;
}): AtlasBridge {
  const unused = async () => {
    throw new Error('no usado');
  };
  return {
    platform: 'desktop',
    accounts: { get: unused, login: unused, logout: unused, spotifyCookie: unused, onChange: () => () => undefined },
    ytm: {
      search: (q) => opts.ytSearch?.(q) ?? Promise.resolve([]),
      searchPlaylists: async () => [],
      playlistTracks: async () => [],
      radio: async () => [],
      artistSongs: (name) => opts.artistSongs?.(name) ?? Promise.resolve([]),
      suggestions: async () => [],
      myPlaylists: unused,
      likedSongs: unused,
      createPlaylist: unused,
      rate: unused,
    },
    spotify: {
      search: (q) => opts.spotifySearch?.(q) ?? Promise.resolve([]),
      myPlaylists: unused,
      playlistTracks: unused,
      createPlaylist: unused,
      open: unused,
    },
    musicbrainz: {
      artists: () => opts.mbArtists?.() ?? Promise.resolve([]),
      recordings: async () => [],
      locate: async () => null,
      identify: (names) =>
        opts.mbIdentify?.(names) ?? Promise.resolve(Object.fromEntries(names.map((n) => [artistLookupKey(n), []]))),
      areaCountries: async () => ({}),
    },
    ai: { status: async () => ({ providers: [] }), login: unused, run: unused, cancel: async () => undefined, onDelta: () => () => undefined, limits: async () => null, keyStatus: vi.fn(), saveKey: vi.fn(), removeKey: vi.fn() },
    knowledge: {
      summary: async () => null,
      scene: () => opts.wiki?.() ?? Promise.resolve([]),
    },
    player: {} as AtlasBridge['player'],
    system: {
      openExternal: async () => undefined,
      version: async () => 'test',
      reset: async () => undefined,
      updates: { state: unused, check: unused, install: unused, onChange: () => () => undefined },
    },
  };
}

describe('sceneIntent', () => {
  it('activa escena para «rock emergente chileno del año 2020 en adelante» limpiando residuos temporales', () => {
    const interp = interpret('rock emergente chileno del año 2020 en adelante');
    const plan = sceneIntent(
      { text: 'rock emergente chileno del año 2020 en adelante', countryCode: '', scene: '', decade: '', popularity: 'any', count: 30 },
      interp,
    );
    expect(plan).not.toBeNull();
    expect(plan?.countryCode).toBe('CL');
    expect(plan?.genre).toBe('rock');
    expect(plan?.emerging).toBe(true);
    expect(plan?.canUseWiki).toBe(true);
    expect(plan?.canUseAiWeb).toBe(true);
    expect(plan?.released?.from).toBe(2020);
  });

  it('no activa escena para nombres propios, actividades ni regiones', () => {
    const base = { countryCode: '', scene: '', decade: '', popularity: 'any' as const, count: 20 };
    expect(sceneIntent({ ...base, text: 'Los Prisioneros' }, interpret('Los Prisioneros'))).toBeNull();
    expect(sceneIntent({ ...base, text: 'música para hacer aseo' }, interpret('música para hacer aseo'))).toBeNull();
    expect(sceneIntent({ ...base, text: 'punk escocés' }, interpret('punk escocés'))).toBeNull();
    expect(sceneIntent({ ...base, text: 'rock chileno' }, interpret('rock chileno'), { novelty: true })).toBeNull();
  });

  it('activa Tropicália desde los filtros sin texto, con sus dos etiquetas de género', () => {
    const criteria = { text: '', countryCode: 'BR', scene: 'Tropicália', decade: '', popularity: 'hidden' as const, count: 50 };
    expect(sceneIntent(criteria, null)).toMatchObject({
      countryCode: 'BR', genre: 'Tropicália', genres: ['tropicália', 'tropicalismo'],
      canUseWiki: true, canUseAiWeb: true,
    });
    expect(sceneIntent({ ...criteria, countryCode: 'CL', scene: 'Rock chileno 80s' }, null)?.released).toEqual({ from: 1980, to: 1989 });
  });
});

describe('sceneEvidence: evidencia independiente y regla única de admisión', () => {
  const plan = sceneIntent(
    { text: 'rock emergente chileno del año 2020 en adelante', countryCode: 'CL', scene: '', decade: '', popularity: 'any', count: 30 },
    interpret('rock emergente chileno del año 2020 en adelante'),
  )!;

  it('dos citas de IA a Wikipedia cuentan como UNA sola fuente (evidencia circular)', () => {
    const map = new Map<string, SceneCandidate>();
    mergeSceneCandidate(map, {
      name: 'Banda Misteriosa',
      countryCode: 'CL',
      genre: 'rock',
      formed: 2022,
      source: 'ai-web',
      provider: 'claude',
      urls: ['https://es.wikipedia.org/wiki/Banda_Misteriosa'],
    });
    const entry = mergeSceneCandidate(map, {
      name: 'Banda Misteriosa',
      countryCode: 'CL',
      genre: 'rock',
      formed: 2022,
      source: 'ai-web',
      provider: 'gemini',
      urls: ['https://en.wikipedia.org/wiki/Banda_Misteriosa'],
    })!;
    expect(entry.originSources.size).toBe(1);
    const adm = admitSceneArtist(entry, plan);
    expect(adm.status).toBe('unchecked');
    expect(adm.countryUnchecked).toBe(true);
  });

  it('rechaza Pegotes (1994), homónimos sin resolver y países extranjeros confirmados', () => {
    const map = new Map<string, SceneCandidate>();
    const pegotes = mergeSceneCandidate(map, {
      name: 'Pegotes',
      countryCode: 'CL',
      genre: 'rock',
      formed: 1994,
      debut: 2022,
      source: 'musicbrainz',
      catalogCandidates: [idOf('Pegotes', { begin: '1994' })],
    })!;
    expect(admitSceneArtist(pegotes, plan).status).toBe('rejected');

    const homonym = mergeSceneCandidate(map, {
      name: 'Eco',
      countryCode: 'CL',
      genre: 'rock',
      formed: 2021,
      source: 'wikipedia',
      catalogCandidates: [idOf('Eco', { countryCode: 'CL', begin: '2021' }), idOf('Eco', { countryCode: 'ES', begin: '1999' })],
    })!;
    expect(admitSceneArtist(homonym, plan).status).toBe('rejected');

    const argentine = mergeSceneCandidate(map, {
      name: 'Superuva',
      countryCode: 'CL',
      genre: 'rock',
      formed: 2021,
      source: 'ai-web',
      urls: ['https://prensa.example/a', 'https://sello.example/b'],
      catalogCandidates: [idOf('Superuva', { countryCode: 'AR', begin: '1991' })],
    })!;
    expect(admitSceneArtist(argentine, plan).status).toBe('rejected');
  });

  it('limita countryUnchecked al 25% y los ordena al final', () => {
    const verified = Array.from({ length: 6 }, (_, i) => track(`v${i}`, `V${i}`, `S${i}`, { countryCode: 'CL', year: '2023' }));
    const unchecked = Array.from({ length: 5 }, (_, i) => track(`u${i}`, `U${i}`, `S${i}`, { countryUnchecked: true, year: '2023' }));
    const out = enforceUncheckedCap([...unchecked, ...verified], 10);
    expect(out.filter((t) => t.countryUnchecked)).toHaveLength(2);
    expect(out.slice(0, 6).every((t) => !t.countryUnchecked)).toBe(true);
  });
});

describe('runScenePipeline: escenarios integrados simulados', () => {
  it('filtra la popularidad en todo el repertorio antes de escoger canciones por artista', async () => {
    await cacheClear();
    const plan = sceneIntent({ text: '', countryCode: 'BR', scene: 'Tropicália', decade: '', popularity: 'hidden', count: 50 }, null)!;
    const bridge = makeBridge({
      mbArtists: async () => [
        { id: 'rare', ...idOf('Grupo Tropicalista Raro', { countryCode: 'BR', tags: ['tropicalismo'] }) },
        { id: 'famous', ...idOf('Grupo Tropicalista Famoso', { countryCode: 'BR', tags: ['tropicália'] }) },
      ],
      artistSongs: async (name) => name === 'Grupo Tropicalista Raro' ? [
        track('cult1', name, 'Uno', { views: 180_000 }),
        track('cult2', name, 'Dos', { views: 100_000 }),
        track('rare1', name, 'Tres', { views: 1300 }),
      ] : [
        track('small', name, 'Cara B', { views: 150 }),
        track('hit', name, 'Éxito', { views: 2_000_000 }),
      ],
    });
    const songs = vi.spyOn(bridge.ytm, 'artistSongs');
    const res = await runScenePipeline({
      bridge, accounts: accounts(), plan, count: 50, popularity: 'hidden', avoid: [],
      artistQuery: { countryCode: 'BR', tags: plan.genres }, fresh: true,
    });
    expect(songs).toHaveBeenCalledWith('Grupo Tropicalista Raro', 20, undefined, undefined);
    expect(res.tracks.map((t) => t.id)).toEqual(['rare1']);
    expect(res.meta.verifiedCount).toBe(1);
  });

  it('encuentra las cuatro bandas combinando Wikipedia, MB y streaming IA web, rechazando Pegotes y sin año', async () => {
    await cacheClear();
    const plan = sceneIntent(
      { text: 'rock emergente chileno del año 2020 en adelante', countryCode: 'CL', scene: '', decade: '', popularity: 'any', count: 10 },
      interpret('rock emergente chileno del año 2020 en adelante'),
    )!;
    const bridge = makeBridge({
      wiki: async () => [
        { name: 'Hesse Kassel', title: 'Hesse Kassel (banda)', url: 'https://es.wikipedia.org/wiki/Hesse_Kassel_(banda)', lang: 'es', formed: 2022 },
        { name: 'Candelabro', title: 'Candelabro (banda)', url: 'https://es.wikipedia.org/wiki/Candelabro_(banda)', lang: 'es', formed: 2021 },
      ],
      mbArtists: async () => [
        { id: 'peg', name: 'Pegotes', countryCode: 'CL', begin: '1994', tags: ['punk rock'], type: 'Group', score: 100 },
      ],
      mbIdentify: async (names) =>
        Object.fromEntries(
          names.map((n) => {
            if (n === 'Hesse Kassel') return [artistLookupKey(n), [idOf(n, { begin: '2022' })]];
            if (n === 'Candelabro') return [artistLookupKey(n), [idOf(n, { begin: '2021', tags: ['indie rock'] })]];
            if (n === 'Superuva') return [artistLookupKey(n), [idOf(n, { countryCode: 'AR', begin: '1991' })]];
            return [artistLookupKey(n), []];
          }),
        ),
      artistSongs: async (name) => {
        if (name === 'Hesse Kassel') return [track('hk1', name, 'La Brea', { year: '2023' }), track('hk0', name, 'Sin fecha')];
        if (name === 'Candelabro') return [track('cn1', name, 'Ahora o Nunca', { year: '2022' })];
        if (name === 'Teodioteodio') return [track('td1', name, 'Canción Uno', { year: '2023' })];
        if (name === 'Cámara Chilena de la Destrucción') return [track('cc1', name, 'Ruido', { year: '2024' })];
        if (name === 'Pegotes') return [track('pg1', name, 'Tienes Punk Rock', { year: '2021' })];
        if (name === 'Superuva') return [track('su1', name, 'El Murciélago Chileno', { year: '2022' })];
        return [];
      },
    });
    const songs = vi.spyOn(bridge.ytm, 'artistSongs');
    const res = await runScenePipeline({
      bridge,
      accounts: accounts(),
      plan,
      count: 10,
      popularity: 'any',
      avoid: [],
      artistQuery: { countryCode: 'CL', tags: ['rock'], beginFrom: 2015, beginTo: 2026, limit: 60 },
      aiWeb: {
        provider: 'claude',
        model: 'sonnet',
        run: async ({ onArtist }) => {
          onArtist({ name: 'Teodioteodio', countryCode: 'CL', genre: 'rock', formed: 2021, debut: null, city: 'Santiago', sources: ['https://prensa1.example/a', 'https://sello.example/b'] });
          onArtist({ name: 'Cámara Chilena de la Destrucción', countryCode: 'CL', genre: 'rock', formed: 2023, debut: null, city: 'Santiago', sources: ['https://prensa2.example/c', 'https://bandcamp.example/d'] });
          onArtist({ name: 'Superuva', countryCode: 'CL', genre: 'rock', formed: 2021, debut: null, city: 'Buenos Aires', sources: ['https://prensa3.example/e'] });
        },
      },
    });
    expect(songs).toHaveBeenCalledWith('Hesse Kassel', 20, undefined, expect.objectContaining({ from: 2020 }));
    const artists = res.tracks.map((t) => t.artist);
    expect(artists).toContain('Hesse Kassel');
    expect(artists).toContain('Candelabro');
    expect(artists).toContain('Teodioteodio');
    expect(artists).toContain('Cámara Chilena de la Destrucción');
    expect(artists).not.toContain('Pegotes');
    expect(artists).not.toContain('Superuva');
    expect(res.tracks.find((t) => t.title === 'Sin fecha')).toBeUndefined();
  });

  it('si Wikipedia y MB fallan y artistSongs viene vacío, cae a búsqueda YTM / Spotify sin lanzar', async () => {
    await cacheClear();
    const plan = sceneIntent(
      { text: 'rock emergente chileno del año 2020 en adelante', countryCode: 'CL', scene: '', decade: '', popularity: 'any', count: 10 },
      interpret('rock emergente chileno del año 2020 en adelante'),
    )!;
    const bridge = makeBridge({
      wiki: async () => {
        throw new Error('Wikipedia caída');
      },
      mbArtists: async () => {
        throw new Error('MB 503');
      },
      mbIdentify: async () => {
        throw new Error('MB circuito abierto');
      },
      artistSongs: async () => [],
      spotifySearch: async (q) => (q === 'Teodioteodio' ? [track('sp1', q, 'Fuego', { year: '2024', spotifyUri: 'spotify:track:1' })] : []),
      ytSearch: async (q) => (q.includes('Fuego') ? [track('ytf', 'Teodioteodio', 'Fuego')] : []),
    });
    const res = await runScenePipeline({
      bridge,
      accounts: accounts(true),
      plan,
      count: 10,
      popularity: 'any',
      avoid: [],
      fresh: true,
      artistQuery: { countryCode: 'CL', tags: ['rock'], beginFrom: 2015, beginTo: 2026, limit: 60 },
      aiWeb: {
        provider: 'claude',
        run: async ({ onArtist }) => {
          onArtist({ name: 'Teodioteodio', countryCode: 'CL', genre: 'rock', formed: 2022, debut: null, city: null, sources: ['https://prensa.example/a'] });
        },
      },
    });
    expect(res.meta.wikiFailed).toBe(true);
    expect(res.meta.mbFailed).toBe(true);
    expect(res.tracks.some((t) => t.artist === 'Teodioteodio' && t.year === '2024' && t.spotifyUri)).toBe(true);
  });

  it('combina entidades de Wikipedia y Wikidata y sigue descubriendo la escena durante un 503', async () => {
    const plan = sceneIntent({ text: '', countryCode: 'BR', scene: 'Tropicália', decade: '', popularity: 'any', count: 6 }, null)!;
    const linked = idOf('Os Brazões', { source: 'wikidata', countryCode: 'BR', wikidataId: 'Q10341886', tags: ['psychedelic rock'] });
    const alternative = idOf('Bala Desejo', { source: 'wikidata', countryCode: 'BR', wikidataId: 'Q114555498', tags: ['tropicália'], youtubeIds: ['UC1234567890123456789012'] });
    const mbIdentify = vi.fn(async () => { throw new Error('MB 503'); });
    const bridge = makeBridge({
      wiki: async () => [{ name: linked.name, title: linked.name, url: 'https://pt.wikipedia.org/wiki/Os_Brazões', lang: 'es', wikidataId: linked.wikidataId }],
      mbArtists: async () => { throw new Error('MB 503'); },
      mbIdentify,
    });
    bridge.musicbrainz.status = async () => ({ open: true, since: Date.now(), retryAt: Date.now() + 30_000 });
    const wdIdentify = vi.fn<NonNullable<AtlasBridge['wikidata']>['identify']>(async (lookups) => Object.fromEntries(lookups.map((r) => [artistLookupKey(r.name), [linked]])));
    bridge.wikidata = { artists: async () => [alternative], identify: wdIdentify };
    const artistSongs = vi.fn<AtlasBridge['ytm']['artistSongs']>(async (name, _limit, channel) => [track('yt:'+name, name, 'Canción', { artistId: channel })]);
    const result = await runScenePipeline({ bridge, accounts: accounts(), plan, count: 6, popularity: 'any', avoid: [], fresh: true, artistQuery: { countryCode: 'BR', tags: plan.genres }, artistSongs });
    expect(mbIdentify).not.toHaveBeenCalled();
    expect(wdIdentify).toHaveBeenCalledWith([{ name: linked.name, wikidataId: linked.wikidataId }]);
    expect(artistSongs).toHaveBeenCalledWith(alternative.name, 5, alternative.youtubeIds![0], undefined);
    expect(result.tracks).toHaveLength(2);
    expect(result.tracks.every((t) => t.countryCode === 'BR' && !t.countryUnchecked && t.countrySource === 'wikidata' && t.aboutSource === 'wikidata')).toBe(true);
    expect(result.tracks.find((t) => t.artist === linked.name)?.genreSource).toBe('wikipedia');
    expect(result.meta).toMatchObject({ verifiedCount: 2, mbFailed: true, wikidataFailed: false });
    expect(result.meta.sources).toContain('Wikidata');
  });

  it('cancela limpio con AbortController, también con la investigación web en marcha', async () => {
    await cacheClear();
    vi.useFakeTimers();
    try {
      const plan = sceneIntent(
        { text: 'rock emergente chileno del año 2020 en adelante', countryCode: 'CL', scene: '', decade: '', popularity: 'any', count: 10 },
        interpret('rock emergente chileno del año 2020 en adelante'),
      )!;
      const ctl = new AbortController();
      let aiAborted = false;
      const bridge = makeBridge({ wiki: async () => [] });
      const promise = runScenePipeline({
        bridge,
        accounts: accounts(),
        plan,
        count: 10,
        popularity: 'any',
        avoid: [],
        fresh: true,
        signal: ctl.signal,
        aiWeb: {
          provider: 'claude',
          run: ({ signal }) =>
            new Promise<void>((resolve) => {
              signal.addEventListener('abort', () => {
                aiAborted = true;
                resolve();
              });
              ctl.abort();
            }),
        },
      });
      await vi.runAllTimersAsync();
      const res = await promise;
      expect(aiAborted).toBe(true);
      expect(res.tracks).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no gasta tu IA si los catálogos ya completan la escena', async () => {
    await cacheClear();
    const plan = sceneIntent({ text: 'rock chileno', countryCode: '', scene: '', decade: '', popularity: 'any', count: 5 }, interpret('rock chileno'))!;
    const names = ['Banda Uno', 'Banda Dos', 'Banda Tres', 'Banda Cuatro', 'Banda Cinco'];
    const bridge = makeBridge({ wiki: async () => [] });
    bridge.musicbrainz.artists = async () => names.map((name, i) => ({ id: `mb-${i}`, name, countryCode: 'CL', tags: ['rock'], type: 'Group', score: 100 }));
    bridge.ytm.artistSongs = async (name) => [{ id: `yt:${name}`, videoId: name, artist: name, title: 'Tema', durationSec: 200, kind: 'song' }];
    const run = vi.fn(async () => undefined);
    const res = await runScenePipeline({
      bridge, accounts: accounts(), plan, count: 5, popularity: 'any', avoid: [], fresh: true,
      artistQuery: { countryCode: 'CL', tags: ['rock'] }, aiWeb: { provider: 'claude', run },
    });
    expect(res.tracks).toHaveLength(5);
    expect(run).not.toHaveBeenCalled();
  });

  it('corta el bucle fallback de Spotify en cuanto se alcanza el cupo goal', async () => {
    await cacheClear();
    const plan = sceneIntent({ text: 'rock chileno', countryCode: '', scene: '', decade: '', popularity: 'any', count: 1 }, interpret('rock chileno'))!;
    const ytQueries: string[] = [];
    const bridge = makeBridge({
      wiki: async () => [],
      mbArtists: async () => [
        { id: 'a1', name: 'Banda Uno', countryCode: 'CL', tags: ['rock'], type: 'Group', score: 100 },
        { id: 'a2', name: 'Banda Dos', countryCode: 'CL', tags: ['rock'], type: 'Group', score: 100 },
      ],
      artistSongs: async (name) => name === 'Banda Uno' ? [track('t1', name, 'Tema Uno')] : [],
      spotifySearch: async (name) => [
        track('sp1', name, 'Uno'),
        track('sp2', name, 'Dos'),
        track('sp3', name, 'Tres'),
      ],
      ytSearch: async (q) => {
        ytQueries.push(q);
        return [];
      },
    });
    const res = await runScenePipeline({
      bridge, accounts: accounts(true), plan, count: 1, popularity: 'any', avoid: [], fresh: true,
      artistQuery: { countryCode: 'CL', tags: ['rock'] },
    });
    expect(res.tracks).toHaveLength(1);
    expect(ytQueries.length).toBeLessThanOrEqual(1);
  });
});
