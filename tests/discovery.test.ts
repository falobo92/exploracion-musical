import { trackTrust } from '@/lib/trust';
import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity, Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';
import {
  EMPTY_CRITERIA,
  applyPopularity,
  describeCriteria,
  describeMethod,
  discover,
  mergeResults,
  resolveOnYouTube,
  type AiSource,
} from '@/lib/discovery';
import { avoids, isSingleTrack, looksLikeChannel } from '@/lib/quality';
import { chooseIdentity, describeArtist } from '@/lib/identity';
import { interpret } from '@/lib/interpret';

const t = (id: string, artist: string, title = id, extra: Partial<Track> = {}): Track => ({ id, artist, title, ...extra });

describe('mergeResults', () => {
  it('intercala fuentes, quita duplicados y limita por artista', () => {
    const a = [t('1', 'A'), t('2', 'A'), t('3', 'A')];
    const b = [t('4', 'B'), t('1', 'A'), t('5', 'C')];
    const out = mergeResults([a, b], 10, 2);
    expect(out.map((x) => x.id)).toEqual(['1', '4', '2', '5']);
  });

  it('respeta la cantidad pedida', () => {
    const many = Array.from({ length: 30 }, (_, i) => t(String(i), `Artista ${i}`));
    expect(mergeResults([many], 12)).toHaveLength(12);
  });
});

describe('isSingleTrack', () => {
  it('descarta mezclas largas, karaokes y compilados', () => {
    expect(isSingleTrack(t('x', 'Selector', 'Los Destellos Vol.2 (1973/76) Cumbia Peruana'))).toBe(false);
    expect(isSingleTrack(t('x', 'Gabriel', 'Backing Track CUMBIA 90bpm'))).toBe(false);
    expect(isSingleTrack(t('x', 'Alguien', 'Canción', { durationSec: 3600 }))).toBe(false);
    expect(isSingleTrack(t('x', 'Los Mirlos', 'La Danza del Petrolero', { durationSec: 228 }))).toBe(true);
    expect(isSingleTrack(t('x', 'Alguien', 'Remix del amor'))).toBe(true);
    expect(isSingleTrack(t('x', 'Funk Groove Upbeat', 'Royalty Free Background Music'))).toBe(false);
    expect(isSingleTrack(t('x', 'DJ Phil', 'ICE ICE BABY SOUND CHECK X BASS BOOSTED REMIX'))).toBe(false);
  });
});

describe('describeCriteria', () => {
  it('resume la búsqueda en español', () => {
    expect(describeCriteria({ ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', decade: '1970' })).toBe('Cumbia amazónica, Perú, años 70');
    expect(describeCriteria(EMPTY_CRITERIA)).toBe('Sorpresa del mundo');
  });
});

const who = (name: string, countryCode?: string, extra: Partial<ArtistIdentity> = {}): ArtistIdentity => ({ name, countryCode, tags: [], score: 100, ...extra });

function fakeBridge(
  overrides: { search?: (q: string, options?: { limit?: number; kinds?: Array<'song' | 'video'> }) => Track[]; artists?: Record<string, ArtistIdentity[]>; areas?: Record<string, string | null> } = {},
): AtlasBridge & { queries: string[] } {
  const queries: string[] = [];
  const reject = async () => {
    throw new Error('no implementado');
  };
  const bridge = {
    platform: 'desktop',
    queries,
    accounts: { get: reject, login: reject, logout: reject, spotifyCookie: reject, onChange: () => () => undefined },
    ytm: {
      search: async (q: string, options?: { limit?: number; kinds?: Array<'song' | 'video'> }) => {
        queries.push(q);
        return (
          overrides.search?.(q, options) ?? [
            t('yt:a', 'Los Mirlos', 'La Danza del Petrolero', { videoId: 'a', durationSec: 228, kind: 'song' }),
            t('yt:b', 'Juaneco y su Combo', 'Vacilando con Ayahuasca', { videoId: 'b', durationSec: 190, kind: 'song' }),
            t('yt:c', 'Selector', 'Cumbia Amazónica Mix 1 hora', { videoId: 'c', durationSec: 3600, kind: 'video' }),
            t('yt:d', 'Los Wembler’s de Iquitos', 'Sonido Amazónico', { videoId: 'd', durationSec: 200, kind: 'song' }),
          ]
        );
      },
      searchPlaylists: async () => [],
      playlistTracks: async () => [],
      radio: async () => [],
      artistSongs: async () => [],
      suggestions: async () => [],
      myPlaylists: reject,
      likedSongs: reject,
      createPlaylist: reject,
      rate: reject,
    },
    spotify: { search: reject, myPlaylists: reject, playlistTracks: reject, createPlaylist: reject, open: reject },
    musicbrainz: {
      artists: async () => [],
      recordings: async () => [],
      locate: async () => null,
      identify: async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), overrides.artists?.[n] ?? []])),
      areaCountries: async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, overrides.areas?.[id] ?? null])),
    },
    ai: { status: async () => ({ providers: [] }), login: reject, run: reject, cancel: async () => undefined, onDelta: () => () => undefined, limits: async () => null, keyStatus: vi.fn(), saveKey: vi.fn(), removeKey: vi.fn() },
    knowledge: { summary: async () => null },
    player: {} as AtlasBridge['player'],
    system: {
      openExternal: async () => undefined,
      version: async () => 'test',
      reset: async () => undefined,
      updates: { state: reject, check: reject, install: reject, onChange: () => () => undefined },
    },
  } satisfies AtlasBridge & { queries: string[] };
  return bridge;
}

describe('applyPopularity', () => {
  const pool = [
    t('1', 'Grupo Raro', 'Uno', { views: 3_200 }),
    t('2', 'Banda de Culto', 'Dos', { views: 240_000 }),
    t('3', 'Estrella', 'Tres', { views: 90_000_000 }),
    t('4', 'Sin Datos', 'Cuatro'),
    t('5', 'Estrella', 'Cara B', { views: 20_000 }),
  ];

  it('«desconocida» deja lo de pocas reproducciones y descarta artistas famosos aunque la subida sea pequeña', () => {
    const { kept } = applyPopularity(pool, 'hidden', 2);
    expect(kept.map((x) => x.id)).toEqual(['1', '4']);
  });

  it('«de culto» y «conocida» usan sus rangos', () => {
    expect(applyPopularity(pool, 'cult', 1).kept.map((x) => x.id)).toEqual(['2']);
    expect(applyPopularity(pool, 'known', 1).kept.map((x) => x.id)).toEqual(['3']);
  });

  it('usa la fama comprobada del artista cuando la pista no trae reproducciones', () => {
    const fame = new Map([
      ['donna summer', 565_000_000],
      ['sangre cumbiera', 40_000],
    ]);
    const tracks = [t('a', 'Donna Summer', 'Bad Girls'), t('b', 'Sangre Cumbiera', 'La revancha'), t('c', 'Grupo Raro', 'Uno', { views: 900 })];
    expect(applyPopularity(tracks, 'hidden', 2, fame).kept.map((x) => x.id)).toEqual(['b', 'c']);
    expect(applyPopularity(tracks, 'known', 1, fame).kept.map((x) => x.id)).toEqual(['a']);
  });

  it('«cualquiera» no filtra', () => {
    expect(applyPopularity(pool, 'any', 3).kept).toHaveLength(5);
  });
});

describe('avoids', () => {
  it('detecta lo que no se quiere en título o artista', () => {
    expect(avoids(t('x', 'Trío', 'Solo de guitarra eléctrica'), ['guitarra'])).toBe(true);
    expect(avoids(t('x', 'Los Kjarkas', 'Llorando se fue'), ['guitarra'])).toBe(false);
    expect(avoids(t('x', 'A', 'B'), [])).toBe(false);
  });
});

describe('discover', () => {
  const accounts = { youtube: { connected: false }, spotify: { connected: false } };

  it('explora una escena concreta y verifica el país de cada artista', async () => {
    const bridge = fakeBridge({
      artists: {
        'Los Mirlos': [who('Los Mirlos', 'PE', { area: 'Moyobamba', type: 'Group', begin: '1972', tags: ['cumbia', 'peruvian'] })],
        'Juaneco y su Combo': [who('Juaneco y su Combo', 'PE', { tags: ['cumbia'] })],
      },
    });
    const partials: number[] = [];
    const { tracks, log } = await discover(
      { ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', popularity: 'any', count: 10 },
      { bridge, accounts, onPartial: (p) => partials.push(p.length) },
      () => 0.42,
    );
    expect(bridge.queries[0]).toBe('cumbia amazónica psicodélica');
    expect(log.queries).toContain('cumbia amazónica psicodélica');
    // La búsqueda literal sola no acredita pertenencia a la escena.
    expect(tracks.map((x) => x.videoId)).toEqual(['a', 'b']);
    expect(tracks[0]).toMatchObject({ countryCode: 'PE', about: 'Banda de cumbia, Moyobamba, desde 1972', aboutSource: 'musicbrainz' });
    expect(log).toMatchObject({ verified: 2, unverified: 0 });
    expect(partials.length).toBeGreaterThan(0);
  });

  it('un país desde el mapa también busca a sus músicos en Wikidata, y de cada uno una canción poco conocida', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `Músico ${i}`);
    const bridge = fakeBridge({
      search: (q) => names.includes(q)
        ? [
            t(`yt:${q}-hit`, q, `El éxito de ${q}`, { videoId: `${q}-hit`, durationSec: 200, kind: 'song', views: 400_000 }),
            t(`yt:${q}-rara`, q, `Lado B de ${q}`, { videoId: `${q}-rara`, durationSec: 200, kind: 'song', views: 900 }),
          ]
        : [],
    });
    const artists = vi.fn<NonNullable<AtlasBridge['wikidata']>['artists']>(async ({ tags }) => (tags?.length ? [] : names.map((n) => who(n, 'ML', { source: 'wikidata' }))));
    bridge.wikidata = { artists, identify: async () => ({}) };
    const { tracks } = await discover({ ...EMPTY_CRITERIA, countryCode: 'ML', popularity: 'hidden', count: 10 }, { bridge, accounts }, () => 0.3);
    expect(artists.mock.calls.filter(([q]) => !q.tags?.length)).toHaveLength(1);
    expect(tracks).toHaveLength(10);
    expect(tracks.every((x) => x.countryCode === 'ML' && !x.countryUnchecked && x.title.startsWith('Lado B'))).toBe(true);
    // Si se pide un estilo, no se rellena con músicos del país que hacen otra cosa.
    artists.mockClear();
    await discover({ ...EMPTY_CRITERIA, countryCode: 'ML', scene: 'Wassoulou', count: 10 }, { bridge, accounts }, () => 0.3);
    expect(artists.mock.calls.every(([q]) => q.tags?.length)).toBe(true);
  });

  it('verifica artistas con Wikidata cuando MusicBrainz está en pausa', async () => {
    const named = 'Grupo de prueba andino';
    const channel = 'UC1234567890123456789012';
    const profile = who(named, 'PE', { source: 'wikidata', wikidataId: 'Q12345678', type: 'Group', tags: ['cumbia'], youtubeIds: [channel] });
    const bridge = fakeBridge({ search: () => [t('yt:wikidata', named, 'Una canción', { artistId: channel, videoId: 'wikidata', durationSec: 200, kind: 'song' })] });
    bridge.musicbrainz.status = async () => ({ open: true, since: Date.now(), retryAt: Date.now() + 30_000 });
    bridge.musicbrainz.identify = vi.fn(async () => { throw new Error('MB 503'); });
    const identify = vi.fn<NonNullable<AtlasBridge['wikidata']>['identify']>(async (requests) => Object.fromEntries(requests.map((r) => [artistLookupKey(r.name), [profile]])));
    bridge.wikidata = { artists: async () => [], identify };
    const { tracks } = await discover({ ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', count: 10 }, { bridge, accounts }, () => 0.42);
    expect(bridge.musicbrainz.identify).not.toHaveBeenCalled();
    expect(identify).toHaveBeenCalledWith([{ name: named, youtubeId: channel }]);
    expect(tracks).toMatchObject([{ countryCode: 'PE', countrySource: 'wikidata', aboutSource: 'wikidata', aboutUrl: 'https://www.wikidata.org/wiki/Q12345678' }]);
  });

  it('«chile» no trae Chili Peppers ni artistas de otros países', async () => {
    const bridge = fakeBridge({
      search: () => [
        t('yt:1', 'Red Hot Chili Peppers', 'Dani California', { videoId: '1', durationSec: 283, kind: 'song' }),
        t('yt:2', 'Los Prisioneros', 'Tren al sur', { videoId: '2', durationSec: 321, kind: 'song' }),
        t('yt:3', 'Iron Maiden', 'Seventh Son of a Seventh Son', { videoId: '3', durationSec: 595, kind: 'song' }),
        t('yt:4', 'Kudai', 'Escapar', { videoId: '4', durationSec: 285, kind: 'song' }),
        t('yt:5', 'Héroes del Silencio', 'Entre dos tierras', { videoId: '5', durationSec: 369, kind: 'song' }),
        t('yt:6', 'Santaferia', 'Que te vaya bien', { videoId: '6', durationSec: 180, kind: 'song' }),
        // Vídeo subido por alguien, con artista y título al revés; y un canal con nombre de género.
        t('yt:7', 'Cuéntale', 'Intocables de Chile ft. Talismanes', { videoId: '7', durationSec: 216, kind: 'video' }),
        t('yt:8', 'Nueva canción chilena', 'Gracias a la vida', { videoId: '8', durationSec: 260, kind: 'song' }),
      ],
      areas: { '77ec97c2-5377-4ac7-b156-620470e71940': 'CL' },
      artists: {
        // MusicBrainz solo dice «Santiago» (ciudad): el país se averigua subiendo a su región.
        Santaferia: [who('SantaFeria', undefined, { area: 'Santiago', areaId: '77ec97c2-5377-4ac7-b156-620470e71940', type: 'Group', begin: '2006' })],
        'Red Hot Chili Peppers': [who('Red Hot Chili Peppers', 'US')],
        'Los Prisioneros': [who('Los Prisioneros', 'CL', { area: 'Santiago', type: 'Group', begin: '1982', tags: ['rock', 'new wave', 'chilean'] })],
        'Iron Maiden': [who('Iron Maiden', 'GB')],
        // Homónimos: hay un Kudai español y uno chileno; vale el de Chile.
        Kudai: [who('Kudai', 'ES', { type: 'Group' }), who('Kudai', 'CL', { type: 'Group', area: 'Santiago', tags: ['pop rock'] })],
        'Héroes del Silencio': [who('Héroes del Silencio', 'ES')],
      },
    });
    const criteria = { ...EMPTY_CRITERIA, text: 'chile', popularity: 'any' as const, count: 10 };
    const { tracks, log } = await discover(criteria, { bridge, accounts, interpretation: interpret(criteria.text) }, () => 0.2);
    expect(bridge.queries.some((q) => /chile music/i.test(q))).toBe(false);
    expect(tracks.map((x) => x.artist).sort()).toEqual(['Kudai', 'Los Prisioneros', 'Santaferia']);
    expect(tracks.find((x) => x.artist === 'Santaferia')).toMatchObject({ countryCode: 'CL', about: 'Banda, Santiago, desde 2006' });
    expect(log.unverified).toBe(0);
    expect(tracks.find((x) => x.artist === 'Los Prisioneros')).toMatchObject({ countryCode: 'CL', about: 'Banda de rock y new wave, Santiago, desde 1982' });
    expect(log.droppedOtherCountry).toBe(3);
    expect(log.droppedUnsure).toBe(2);
    expect(log.droppedExamples).toContain('Red Hot Chili Peppers (Estados Unidos)');
    expect(describeMethod(criteria, log)).toMatch(/Descarté 3 artistas de otros países/);
  });

  it('una canción de la IA solo vale si coincide el artista, no solo el título', async () => {
    const bridge = fakeBridge({ search: () => [t('yt:x', 'Luzmila Carpio', 'Inti Watana (en vivo)', { videoId: 'x', durationSec: 300, kind: 'song' })] });
    expect(await resolveOnYouTube(bridge, 'Wara', 'Inti Watana')).toBeNull();
    expect(await resolveOnYouTube(bridge, 'Luzmila Carpio', 'Inti Watana')).toMatchObject({ videoId: 'x' });
  });

  it('entre homónimos de varios países, el más relevante manda', () => {
    const kudai = [who('Kudai', 'CL', { score: 92 }), who('Kudai', 'ES', { score: 89 })];
    expect(chooseIdentity(kudai, ['CL'])?.identity.countryCode).toBe('CL');
    const tryo = [who('Tryo', 'FR', { score: 100 }), who('Tryo', 'CL', { score: 91 })];
    expect(chooseIdentity(tryo, ['CL'])?.identity.countryCode).toBe('FR');
    // …pero no se afirma: puede ser cualquiera de los dos.
    expect(chooseIdentity(tryo, ['CL'])).toMatchObject({ certain: false, ambiguous: true });
    // Sin país pedido no se puede afirmar quién es.
    expect(chooseIdentity(tryo)?.ambiguous).toBe(true);
  });

  it('reconoce canales que no son artistas', () => {
    expect(looksLikeChannel('Nueva canción chilena', ['CL'])).toBe(true);
    expect(looksLikeChannel('Cumbias Chilenas', ['CL'])).toBe(true);
    expect(looksLikeChannel('Rock Music Channel')).toBe(true);
    expect(looksLikeChannel('Post-Punk • Coldwave • Darkwave')).toBe(true);
    expect(looksLikeChannel('AC/DC')).toBe(false);
    expect(looksLikeChannel('Los Jaivas', ['CL'])).toBe(false);
    expect(looksLikeChannel('Mon Laferte', ['CL'])).toBe(false);
    expect(looksLikeChannel('Perú Negro', ['PE'])).toBe(false);
    expect(looksLikeChannel('Huaynos Peruanos', ['PE'])).toBe(true);
  });

  it('describe al artista con datos de MusicBrainz, en español', () => {
    expect(describeArtist(who('Violeta Parra', 'CL', { type: 'Person', area: 'San Carlos', begin: '1917-10-04', tags: ['folk', 'singer-songwriter', 'chilean'] }))).toBe(
      'Solista de folk y canción de autor, San Carlos, n. 1917',
    );
    expect(describeArtist(who('La Combo Tortuga', 'CL', { type: 'Group', area: 'Valparaíso', tags: ['latín', 'cumbia', 'valparaíso'] }))).toBe(
      'Banda de cumbia, Valparaíso',
    );
    expect(describeArtist(who('Congreso', 'CL', { type: 'Group', tags: ['nueva canción chilena', 'progressive folk'] }))).toBe('Banda de nueva canción chilena y folk progresivo');
    expect(describeArtist(who('X'))).toBeUndefined();
  });

  it('pone primero las canciones de la IA que existen y quita lo que se pidió evitar', async () => {
    const bridge = fakeBridge({
      search: (q) =>
        q.startsWith('Los Kjarkas')
          ? [t('yt:k', 'Los Kjarkas', 'Llorando se fue', { videoId: 'k', durationSec: 200, kind: 'song' })]
          : q.startsWith('Nadie')
            ? []
            : [
                t('yt:g', 'Trío', 'Solo de guitarra', { videoId: 'g', durationSec: 200, kind: 'song' }),
                t('yt:z', 'Zampoñeros', 'Viento andino', { videoId: 'z', durationSec: 210, kind: 'song' }),
              ],
    });
    // La IA escribe la línea de datos y luego cada canción (como llega en vivo).
    const ai: AiSource = {
      run: async ({ onMeta, onPick }) => {
        onMeta({ title: 'Rock con zampoñas', interpretation: '', queries: [], countries: ['BO'], avoid: ['guitarra'] });
        onPick({ artist: 'Los Kjarkas', title: 'Llorando se fue', genre: 'rock andino', countryCode: 'BO', why: 'Clásico andino' });
        await new Promise((r) => setTimeout(r, 5));
        onPick({ artist: 'Nadie', title: 'Inventada' });
      },
    };
    const criteria = { ...EMPTY_CRITERIA, text: 'rock con zampoñas', popularity: 'any' as const, count: 10 };
    const { tracks, log, leftOut } = await discover(criteria, { bridge, accounts, interpretation: interpret(criteria.text), ai }, () => 0.3);
    // Lo que tu IA propuso y no existe en el catálogo también se cuenta, con su motivo.
    expect(leftOut?.[0]).toMatchObject({ track: { artist: 'Nadie', title: 'Inventada', origin: 'ai' }, why: 'missing' });
    expect(tracks[0]).toMatchObject({ videoId: 'k', note: 'Clásico andino', origin: 'ai', countryCode: 'BO' });
    expect(log).toMatchObject({ aiPicks: 2, aiVerified: 1 });
    expect(tracks.some((x) => x.videoId === 'g')).toBe(false);
    // Salió por sus palabras y nadie dice qué estilo hace: no se da por rock.
    expect(tracks.some((x) => x.videoId === 'z')).toBe(false);
  });

  it('lo que salió de una búsqueda sugerida por la IA no cuenta como propuesto por ella', async () => {
    const bridge = fakeBridge({
      search: (q) => /micronesia/i.test(q)
        ? [
            t('yt:m1', 'Parker Legends', 'I Won’t Let You Go', { videoId: 'm1', durationSec: 200, kind: 'song' }),
            t('yt:m2', 'ZWEII', 'Never let u go', { videoId: 'm2', durationSec: 190, kind: 'song' }),
          ]
        : [],
    });
    bridge.musicbrainz.identify = async () => { throw new Error('MusicBrainz no responde'); };
    // Escribe el tema y dos búsquedas, pero no se atreve con ninguna canción.
    const ai: AiSource = { run: async ({ onMeta }) => onMeta({ title: 'Voces e islas de Micronesia', interpretation: '', queries: ['chuukese music micronesia'], countries: ['FM'], avoid: [] }) };
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, countryCode: 'FM', popularity: 'any', count: 10 }, { bridge, accounts, ai }, () => 0.3);
    expect(log.aiVerified).toBe(0);
    expect(tracks.length).toBeGreaterThan(0);
    for (const track of tracks) {
      expect(track.origin).not.toBe('ai');
      expect(trackTrust(track, { strictCountries: ['FM'] })).toMatchObject({ level: 'open', gap: 'Falta confirmar el origen' });
    }
  }, 20_000);

  it('se detiene al cancelar y devuelve lo que tenía', async () => {
    const controller = new AbortController();
    const bridge = fakeBridge();
    const promise = discover({ ...EMPTY_CRITERIA, countryCode: 'BO' }, { bridge, accounts, signal: controller.signal }, () => 0.1);
    controller.abort();
    await expect(promise).resolves.toHaveProperty('tracks');
  });

  it('informa el error si ninguna fuente respondió', async () => {
    const bridge = fakeBridge({
      search: () => {
        throw new Error('[NETWORK] Sin conexión');
      },
    });
    await expect(discover({ ...EMPTY_CRITERIA, text: 'algo' }, { bridge, accounts, interpretation: interpret('algo') }, () => 0.5)).rejects.toThrow('Sin conexión');
  });
});

describe('rock emergente entre 2024 y 2026', () => {
  const criteria = { ...EMPTY_CRITERIA, text: 'bandas chilenas de rock emergente entre 2024 y 2026', countryCode: 'CL', popularity: 'any' as const };
  const accounts = { youtube: { connected: false }, spotify: { connected: false } };
  const band = (name: string, begin: string, country = 'CL', tags = ['indie rock']) => who(name, country, { type: 'Group', begin, tags });
  const track = (artist: string, title: string, year?: string) => t('yt:' + title, artist, title, { videoId: title, year, kind: 'song' });

  it('si el modelo falla, ni la lista ni los avances se rellenan con clásicos, solistas, otros géneros o años', async () => {
    const candidates = [
      track('Los Tres', 'El Aval', '1991'), track('Lucybell', 'Reedición', '2025'),
      track('Los Jaivas', 'Reciente', '2024'), track('Década Cero', 'Sin fecha'),
      track('Desierto Gris', 'Antigua', '2023'), track('Rama Extranjera', 'Frontera', '2024'),
      track('Folk Local', 'Otra escena', '2024'), track('Solista Local', 'Sola', '2026'),
      track('Candelabro', 'Angel', '2025'), track('Candelabro', 'Angel (Remastered)', '2026'),
    ];
    const bridge = fakeBridge({
      search: () => candidates,
      artists: {
        'Los Tres': [band('Los Tres', '1989')], Lucybell: [band('Lucybell', '1991')],
        'Los Jaivas': [band('Los Jaivas', '1963')], 'Década Cero': [band('Década Cero', '2024')],
        'Desierto Gris': [band('Desierto Gris', '2022')], 'Rama Extranjera': [band('Rama Extranjera', '2023', 'AR')],
        'Folk Local': [band('Folk Local', '2023', 'CL', ['folk'])],
        'Solista Local': [who('Solista Local', 'CL', { type: 'Person', begin: '2000', tags: ['rock'] })],
        Candelabro: [band('Candelabro', '2021', 'CL', ['progressive rock'])],
      },
    });
    bridge.ytm.searchPlaylists = async () => [{ id: 'mix', title: 'Selección', service: 'youtube' }];
    bridge.ytm.playlistTracks = async () => candidates;
    const partials: Track[][] = [];
    const { tracks, log } = await discover(criteria, {
      bridge, accounts, ai: { async run() { throw new Error('IA no disponible'); } },
      onPartial: (p) => partials.push(p),
    });
    expect(tracks.map((t) => t.title)).toEqual(['Angel']);
    expect(partials.flat().every((t) => t.title === 'Angel')).toBe(true);
    expect(log).toMatchObject({ verified: 1, period: '2024–2026', emergingFrom: 2019, atlas: ['Rock, Chile'] });
  });

  it('busca las grabaciones de las bandas verificadas, no su canción más popular', async () => {
    const bridge = fakeBridge({ search: (q) => q === 'Estoy Bien A pedazos' ? [track('Estoy Bien', 'A pedazos')] : [] });
    const asked: unknown[] = [];
    bridge.musicbrainz.artists = async (q) => {
      asked.push(q);
      return [{ id: 'mb1', ...band('Estoy Bien', '2019') }, { id: 'old', ...band('Congreso', '1969') }];
    };
    bridge.musicbrainz.recordings = async (ids, years) => {
      asked.push(ids, years);
      return [{ artistId: 'mb1', year: '2026', title: 'A pedazos' }];
    };
    const { tracks } = await discover(criteria, { bridge, accounts });
    expect(asked).toEqual([
      expect.objectContaining({ groupsOnly: true, countryCode: 'CL', tags: ['rock'], beginFrom: 2019, beginTo: 2026 }),
      ['mb1'], { from: 2024, to: 2026 },
    ]);
    expect(tracks).toMatchObject([{ artist: 'Estoy Bien', title: 'A pedazos', year: '2026', countryCode: 'CL' }]);
    expect(bridge.queries).not.toContain('Estoy Bien');
  });

  it('no permite que la IA cambie el año del catálogo o atribuya un estreno a una banda veterana', async () => {
    const bridge = fakeBridge({
      search: (q) => q.startsWith('Propuesta') ? [track('Propuesta', 'Canción', '2015')] :
        q.startsWith('Veteranos') ? [track('Veteranos', 'Hoy', '2025')] : [],
      artists: { Veteranos: [band('Veteranos', '1980')] },
    });
    const { tracks } = await discover(criteria, { bridge, accounts, ai: { async run({ onPick }) {
      onPick({ artist: 'Propuesta', title: 'Canción', countryCode: 'CL', year: '2025', debut: '2022' });
      onPick({ artist: 'Veteranos', title: 'Hoy', countryCode: 'CL', year: '2025', debut: '2022' });
      onPick({ artist: 'Otro año', title: 'Nunca', countryCode: 'CL', year: '2022' });
    } } });
    expect(bridge.queries).not.toContain('Otro año Nunca');
    expect(tracks).toEqual([]);
  });

  it('recupera la fecha y el enlace de Spotify de la canción correcta, sin perder el vídeo', async () => {
    const bridge = fakeBridge({
      search: (q) => q === 'Señal Austral Bruma' ? [track('Señal Austral', 'Bruma')] : [],
      artists: { 'Señal Austral': [band('Señal Austral', '2021')] },
    });
    bridge.spotify.search = async (q) => q.startsWith('track:') ? [
      t('sp:otra', 'Otra Banda', 'Bruma', { year: '2026', spotifyUri: 'spotify:track:otra' }),
      t('sp:si', 'Señal Austral', 'Bruma', { year: '2024', spotifyUri: 'spotify:track:si' }),
    ] : [];
    const result = await discover(criteria, {
      bridge, accounts: { ...accounts, spotify: { connected: true } },
      ai: { async run({ onPick }) { onPick({ artist: 'Señal Austral', title: 'Bruma', countryCode: 'CL', year: '2025' }); } },
    });
    expect(result.tracks).toMatchObject([{ year: '2024', videoId: 'Bruma', spotifyUri: 'spotify:track:si', estimatedYear: false }]);
    expect(result.log.spotify).toBe(1);
  });
});

describe('búsquedas que antes fallaban', () => {
  const accounts = { youtube: { connected: false }, spotify: { connected: false } };
  const song = (id: string, artist: string, title: string, extra: Partial<Track> = {}) => t(`yt:${id}`, artist, title, { videoId: id, durationSec: 220, kind: 'song', ...extra });

  it('Irán, 50 desconocidas: verifica dos lotes mientras Gemini piensa y conserva el catálogo al llegar la primera sugerencia', async () => {
    vi.useFakeTimers();
    try {
      const local = Array.from({ length: 25 }, (_, i) => song(`ir${i}`, `Intérprete Persa ${i}`, `Tema ${i}`, { views: 350 }));
      const aiPick = song('ia-ir', 'Conjunto Persa', 'Tar', { views: 500 });
      const bridge = fakeBridge({
        search: (q, opts) => opts?.kinds?.[0] === 'video' ? [] : q === 'Conjunto Persa Tar' ? [aiPick] : [
          song('famoso', 'Estrella Persa', 'Éxito', { views: 50_000_000 }), ...local,
        ],
      });
      const identify = vi.fn(async (names: string[]) => Object.fromEntries(names.map((n) => [artistLookupKey(n), [who(n, 'IR')]])));
      bridge.musicbrainz.identify = identify;
      const partials: Track[][] = [];
      const run = discover({ ...EMPTY_CRITERIA, popularity: 'hidden', countryCode: 'IR', count: 50 }, {
        bridge, accounts, onPartial: (p) => partials.push(p),
        ai: { async run({ onPick }) {
          await new Promise((r) => setTimeout(r, 15_000));
          onPick({ artist: aiPick.artist, title: aiPick.title, countryCode: 'IR', genre: 'setar' });
          await new Promise((r) => setTimeout(r, 5000));
          throw new Error('Gemini se interrumpió');
        } },
      });
      await vi.advanceTimersByTimeAsync(500);
      expect(identify).toHaveBeenCalledTimes(2);
      expect(identify.mock.calls.flatMap(([names]) => names)).toEqual(local.slice(0, 20).map((t) => t.artist));
      expect(partials.at(-1)).toHaveLength(20);
      expect(partials.at(-1)?.every((t) => t.countryCode === 'IR' && !t.countryUnchecked)).toBe(true);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(partials.at(-1)?.[0]).toMatchObject({ id: aiPick.id, countryCode: 'IR', about: 'setar', aboutSource: 'ai' });
      expect(partials.at(-1)?.map((t) => t.id)).toContain(local[0].id);
      await vi.runAllTimersAsync();
      const { tracks, log } = await run;
      expect(tracks).toHaveLength(26);
      expect(log.verified).toBe(26);
      expect(tracks.some((t) => t.artist === 'Estrella Persa')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('si MusicBrainz falla, descarta éxitos antes de recortar y aprovecha toda la lista ya descargada', async () => {
    const hits = Array.from({ length: 25 }, (_, i) => song(`hit${i}`, `Famoso ${i}`, `Éxito ${i}`, { views: 900_000 }));
    const hidden = Array.from({ length: 10 }, (_, i) => song(`rare${i}`, `Setar ${i}`, `Danza ${i}`, { views: 300 }));
    const bridge = fakeBridge({ search: (_q, opts) => opts?.kinds ? [] : hits });
    bridge.ytm.searchPlaylists = async (q) => q.endsWith(' underground') ? [{ id: 'raras', service: 'youtube', title: 'Raras' }] : [];
    bridge.ytm.playlistTracks = vi.fn(async () => [...hits.slice(0, 12), ...hidden]);
    bridge.musicbrainz.identify = async () => { throw new Error('503'); };
    const { tracks } = await discover({ ...EMPTY_CRITERIA, popularity: 'hidden', countryCode: 'IR', count: 10 }, { bridge, accounts }, () => 0.999);
    expect(bridge.ytm.playlistTracks).toHaveBeenCalledTimes(1);
    expect(tracks.map((t) => t.id)).toEqual(hidden.map((t) => t.id));
    expect(tracks.every((t) => t.countryUnchecked)).toBe(true);
  });

  it('si MusicBrainz tarda, muestra avances sin confirmar y nunca acredita el país solo por la IA', async () => {
    vi.useFakeTimers();
    try {
      const bridge = fakeBridge({
        search: (q) => q === 'Solista Oriental Setar' ? [song('oriental', 'Solista Oriental', 'Setar')] : [
          song('ir', 'Trío Pendiente', 'Danza'),
          song('ext', 'Trío Extranjero', 'Otra', { countryCode: 'ES' }),
          song('canal', 'Iran Music', 'Lista'),
        ],
      });
      bridge.musicbrainz.identify = async () => {
        await new Promise((r) => setTimeout(r, 5500));
        throw new Error('503');
      };
      const criteria = { ...EMPTY_CRITERIA, countryCode: 'IR', count: 50, popularity: 'any' as const };
      const partials: Track[][] = [];
      const run = discover(criteria, {
        bridge, accounts, onPartial: (p) => partials.push(p),
        ai: { async run({ onPick }) {
          await new Promise((r) => setTimeout(r, 8000));
          onPick({ artist: 'Solista Oriental', title: 'Setar', countryCode: 'IR' });
        } },
      });
      await vi.advanceTimersByTimeAsync(3600);
      expect(partials.at(-1)).toMatchObject([{ videoId: 'ir', countryHint: 'IR', countryUnchecked: true }]);
      await vi.runAllTimersAsync();
      const { tracks, log } = await run;
      expect(tracks.map((t) => t.videoId)).toEqual(['oriental', 'ir']);
      expect([...partials.flat(), ...tracks].every((t) => t.countryUnchecked && !t.countryCode)).toBe(true);
      expect(log).toMatchObject({ verified: 0, unverified: 2, aiVerified: 1 });
      expect(describeMethod(criteria, log)).not.toContain('Comprobé en MusicBrainz el país de cada artista');
    } finally {
      vi.useRealTimers();
    }
  });

  it('una década no exige año: entra el artista que estaba en actividad entonces', async () => {
    const bridge = fakeBridge({
      search: () => [song('a', 'Los Mirlos', 'La Danza del Petrolero'), song('b', 'Grupo Nuevo', 'Cumbia moderna'), song('c', 'Sin Ficha', 'Algo')],
      artists: {
        'Los Mirlos': [who('Los Mirlos', 'PE', { type: 'Group', begin: '1972' })],
        'Grupo Nuevo': [who('Grupo Nuevo', 'PE', { type: 'Group', begin: '2015' })],
      },
    });
    const { tracks } = await discover({ ...EMPTY_CRITERIA, text: 'cumbia peruana de los 70', popularity: 'any', count: 5 }, { bridge, accounts });
    expect(tracks.map((x) => x.videoId)).toEqual(['a']);
  });

  it('un nombre escrito no hereda el país del mapa ni se descarta por famoso', async () => {
    const bridge = fakeBridge({
      search: () => [song('m', 'Los Mirlos', 'Sonido amazónico', { views: 40_000_000 }), song('o', 'Otro Grupo', 'Tema', { views: 30_000_000 })],
      artists: { 'Los Mirlos': [who('Los Mirlos', 'PE')] },
    });
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, text: 'Los Mirlos', countryCode: 'CL', popularity: 'hidden', count: 5 }, { bridge, accounts });
    expect(log.strict).toEqual([]);
    expect(tracks.map((x) => x.videoId)).toEqual(['m']);
  });

  it('«Daft Punk» trae sus canciones, todas, aunque se pida poca fama', async () => {
    const hits = ['Da Funk', 'One More Time', 'Around the World', 'Get Lucky'].map((title, i) => song(`dp${i}`, 'Daft Punk', title, { views: 50_000_000 }));
    const bridge = fakeBridge({ search: () => [...hits, song('x', 'Otro Grupo', 'Algo', { views: 300 })] });
    const { tracks } = await discover({ ...EMPTY_CRITERIA, text: 'Daft Punk', popularity: 'hidden', count: 20 }, { bridge, accounts });
    expect(tracks.slice(0, 4).map((x) => x.artist)).toEqual(['Daft Punk', 'Daft Punk', 'Daft Punk', 'Daft Punk']);
  });

  it('si faltan canciones, completa con radios de lo ya elegido', async () => {
    const bridge = fakeBridge({ search: () => [song('s1', 'Grupo Semilla', 'Primera'), song('s2', 'Otro Semilla', 'Segunda')] });
    const radios: string[] = [];
    bridge.ytm.radio = async (videoId: string) => {
      radios.push(videoId);
      return Array.from({ length: 6 }, (_, i) => song(`${videoId}-r${i}`, `Parecido ${videoId} ${i}`, `Tema ${i}`));
    };
    const { tracks } = await discover({ ...EMPTY_CRITERIA, text: 'música para estudiar', popularity: 'any', count: 10 }, { bridge, accounts });
    expect(radios.sort()).toEqual(['s1', 's2']);
    expect(tracks).toHaveLength(10);
    expect(tracks.filter((x) => x.origin === 'ytm-radio').length).toBeGreaterThan(0);
  });

  it('con años escritos y MusicBrainz caído, rescata solo pistas fechadas en el período', async () => {
    const bridge = fakeBridge({
      search: () => [
        song('e1', 'Banda Emergente Sin Ficha', 'Nueva', { year: '2025' }),
        song('e2', 'Otra Emergente Sin Ficha', 'Debut', { year: '2024' }),
        song('e4', 'Sin Fecha En Rescate', 'Misterio'),
        // Millones de reproducciones: no es emergente, aunque no se sepa quién es.
        song('e3', 'Banda Consagrada Sin Ficha', 'Clásico', { year: '2025', views: 40_000_000 }),
      ],
    });
    bridge.musicbrainz.identify = async () => {
      throw new Error('503');
    };
    bridge.musicbrainz.artists = async () => {
      throw new Error('503');
    };
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, text: 'bandas chilenas de rock emergente entre 2024 y 2026', popularity: 'any', count: 10 }, {
      bridge, accounts, ai: { async run({ onPick }) {
        for (const [artist, title] of [['Banda Emergente Sin Ficha', 'Nueva'], ['Otra Emergente Sin Ficha', 'Debut'], ['Sin Fecha En Rescate', 'Misterio'], ['Banda Consagrada Sin Ficha', 'Clásico']]) {
          onPick({ artist, title, countryCode: 'CL', genre: 'rock', debut: '2023' });
        }
      } },
    });
    expect(tracks.map((x) => x.videoId).sort()).toEqual(['e1', 'e2']);
    expect(tracks.every((x) => x.countryUnchecked)).toBe(true);
    expect(log.unchecked).toBe(2);
    expect(log.verified).toBe(0);
  });

  it('si MusicBrainz no responde, admite grabaciones concretas propuestas por su género y avisa del país pendiente', async () => {
    const bridge = fakeBridge({
      // Nombres que ningún otro test identificó (la caché de identidades es compartida).
      search: () => [song('1', 'Banda Sin Ficha Uno', 'Tren'), song('2', 'Banda Sin Ficha Dos', 'Pared'), song('3', 'Banda Española Sin Ficha', 'Escapar', { countryCode: 'ES' }), song('4', 'Otro proyecto', 'Rock Chileno')],
    });
    bridge.musicbrainz.identify = async () => {
      throw new Error('503');
    };
    const { tracks, log } = await discover({ ...EMPTY_CRITERIA, text: 'rock chileno', popularity: 'any', count: 10 }, {
      bridge, accounts, ai: { async run({ onPick }) {
        onPick({ artist: 'Banda Sin Ficha Uno', title: 'Tren', countryCode: 'CL', genre: 'rock' });
        onPick({ artist: 'Banda Sin Ficha Dos', title: 'Pared', countryCode: 'CL', genre: 'rock' });
        onPick({ artist: 'Banda Española Sin Ficha', title: 'Escapar', countryCode: 'ES', genre: 'rock' });
      } },
    });
    expect(tracks.map((x) => x.videoId).sort()).toEqual(['1', '2']);
    expect(tracks.every((x) => x.countryCode === undefined)).toBe(true);
    expect(log.unchecked + log.unverified).toBeGreaterThan(0);
  });

  it('Tropicália de Brasil conserva la escena cuando MusicBrainz falla y Gemini aún está pensando', async () => {
    vi.useFakeTimers();
    try {
      const real = song('br-tropicalista', 'Os Brazões', 'Carolina, Carol Bela', { views: 1400 });
      const jazz = song('br-jazz', 'Jazz Café de Prueba', 'Tropicália Café', { views: 132 });
      const unrelated = [
        song('br-false-1', 'Mateo Leal', 'Tropicália Nocturna', { views: 132 }),
        song('br-false-2', 'Tropicália', 'Granada', { views: 200 }),
        song('br-false-3', 'Hapiveri Sounds', 'Tropicália Mirage', { views: 0 }),
      ];
      const bridge = fakeBridge({
        search: (q) => q === `${real.artist} ${real.title}` ? [real] : [jazz, ...unrelated, real],
      });
      bridge.musicbrainz.artists = async () => { throw new Error('503'); };
      bridge.musicbrainz.identify = async (names) => Object.fromEntries(
        names.filter((name) => name === jazz.artist).map((name) => [artistLookupKey(name), [who(name, 'BR', { tags: ['jazz'] })]]),
      );
      const partials: Track[][] = [];
      const run = discover({ ...EMPTY_CRITERIA, countryCode: 'BR', scene: 'Tropicália', count: 50 }, {
        bridge, accounts, onPartial: (p) => partials.push(p),
        ai: { async run({ onPick }) {
          await new Promise((r) => setTimeout(r, 8000));
          onPick({ artist: real.artist, title: real.title, countryCode: 'BR', genre: 'tropicalismo' });
        } },
      });
      await vi.advanceTimersByTimeAsync(3600);
      expect(partials.flat()).toEqual([]);
      await vi.runAllTimersAsync();
      const { tracks } = await run;
      expect(tracks).toEqual([expect.objectContaining({ id: real.id, countryHint: 'BR', countryUnchecked: true })]);
      expect(partials.flat().every((track) => track.id === real.id)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolveOnYouTube se conforma con el catálogo si la canción está ahí', async () => {
    const calls: Array<Array<'song' | 'video'> | undefined> = [];
    const bridge = fakeBridge({
      search: (_q, opts) => {
        calls.push(opts?.kinds);
        return [song('v1', 'Los Tres', 'La espada y la pared')];
      },
    });
    const found = await resolveOnYouTube(bridge, 'Los Tres', 'La espada y la pared');
    expect(found).toMatchObject({ videoId: 'v1' });
    expect(calls).toEqual([['song']]);
  });

  it('sin filtro de país ni época, no bloquea esperando a MusicBrainz y conserva ciudad y género de la IA', async () => {
    const mbIdentify = vi.fn(async () => ({}));
    const bridge = fakeBridge({
      search: () => [song('a1', 'Diavol Strain', 'Demencia')],
    });
    bridge.musicbrainz.identify = mbIdentify;
    const { tracks } = await discover(
      { ...EMPTY_CRITERIA, text: 'darkwave latino', popularity: 'any', count: 5 },
      {
        bridge,
        accounts,
        ai: {
          run: async ({ onPick }) => {
            onPick({ artist: 'Diavol Strain', title: 'Demencia', countryCode: 'CL', city: 'Valparaíso', genre: 'darkwave', why: 'Escena porteña' });
          },
        },
      },
    );
    expect(mbIdentify).not.toHaveBeenCalled();
    expect(tracks[0]).toMatchObject({ countryCode: 'CL', countryUnchecked: true, city: 'Valparaíso', style: 'darkwave', about: 'darkwave, Valparaíso', aboutSource: 'ai' });
  });

  it('en consultas semánticas con artista excluido no lanza búsqueda literal basura ni deja entrar al artista excluido', async () => {
    const queries: string[] = [];
    const bridge = fakeBridge({
      search: (q) => {
        queries.push(q);
        if (/clash/i.test(q)) return [song('c1', 'The Clash', 'Washington Bullets')];
        if (/ska-p/i.test(q)) return [song('s1', 'Ska-P', 'Juan Sin Tierra')];
        return [song('vj', 'Víctor Jara', 'Deja la Vida Volar')];
      },
    });
    const { tracks } = await discover(
      { ...EMPTY_CRITERIA, text: 'musica que diga victor jara en su letra, que no sea de Victor Jara', popularity: 'any', count: 5 },
      {
        bridge,
        accounts,
        ai: {
          run: async ({ onPick }) => {
            onPick({ artist: 'Víctor Jara', title: 'Deja la Vida Volar', why: 'Debería descartarse' });
            onPick({ artist: 'The Clash', title: 'Washington Bullets', why: 'Nombra a Víctor Jara en su letra' });
            onPick({ artist: 'Ska-P', title: 'Juan Sin Tierra', why: 'Homenaje explícito a Víctor Jara' });
          },
        },
      },
    );
    expect(queries.some((q) => q.includes('que no sea'))).toBe(false);
    expect(tracks.map((t) => t.artist)).toEqual(['The Clash', 'Ska-P']);
  });

  it('mergeResults unifica artistLookupKey como rankTracks', () => {
    const a = [t('1', 'Los Prisioneros', 'Tren al sur'), t('2', 'Los Prisioneros, Jorge González', 'El baile de los que sobran')];
    const out = mergeResults([a], 5, 1);
    expect(out.map((x) => x.id)).toEqual(['1']);
  });

  it('leftOut no etiqueta pistas sin reproducciones ni fama conocida como «popularity»', async () => {
    const bridge = fakeBridge({
      search: () => [
        t('0', 'Banda Pequeña', 'Intro', { videoId: '0', durationSec: 200, kind: 'song', views: 1_200 }),
        t('1', 'Banda Famosa', 'Hit', { videoId: '1', durationSec: 200, kind: 'song', views: 50_000_000 }),
        t('2', 'Artista Misterioso', 'Tema', { videoId: '2', durationSec: 200, kind: 'song' }),
        t('3', 'Otra Banda', 'Tema 3', { videoId: '3', durationSec: 200, kind: 'song', views: 2_000 }),
        t('4', 'Tercera Banda', 'Tema 4', { videoId: '4', durationSec: 200, kind: 'song', views: 3_000 }),
        t('5', 'Cuarta Banda', 'Tema 5', { videoId: '5', durationSec: 200, kind: 'song', views: 4_000 }),
        t('6', 'Quinta Banda', 'Tema 6', { videoId: '6', durationSec: 200, kind: 'song', views: 5_000 }),
      ],
      artists: {
        'Banda Pequeña': [who('Banda Pequeña', 'CL', { tags: ['rock'] })],
        'Banda Famosa': [who('Banda Famosa', 'CL', { tags: ['rock'] })],
        'Artista Misterioso': [who('Artista Misterioso', 'CL', { tags: ['rock'] })],
        'Otra Banda': [who('Otra Banda', 'CL', { tags: ['rock'] })],
        'Tercera Banda': [who('Tercera Banda', 'CL', { tags: ['rock'] })],
        'Cuarta Banda': [who('Cuarta Banda', 'CL', { tags: ['rock'] })],
        'Quinta Banda': [who('Quinta Banda', 'CL', { tags: ['rock'] })],
      },
    });
    const { tracks, leftOut } = await discover(
      { ...EMPTY_CRITERIA, text: 'rock', countryCode: 'CL', popularity: 'hidden', count: 5 },
      { bridge, accounts, interpretation: interpret('rock') },
    );
    expect(tracks.map((x) => x.id)).toEqual(['0', '3', '4', '5', '6']);
    expect(leftOut?.find((r) => r.track.id === '1')?.why).toBe('popularity');
    expect(leftOut?.find((r) => r.track.id === '2')?.why).toBe('unsure');
  });

  it('flushIdentities reparte pendingNames en lotes de IDENTIFY_BATCH', async () => {
    const batchSizes: number[] = [];
    const bridge = fakeBridge({
      search: () =>
        Array.from({ length: 25 }, (_, i) =>
          t(`id${i}`, `Grupo Único ${i}`, `Canción ${i}`, { videoId: `id${i}`, durationSec: 200, kind: 'song' }),
        ),
    });
    bridge.musicbrainz.identify = async (names) => {
      batchSizes.push(names.length);
      return Object.fromEntries(names.map((n) => [artistLookupKey(n), [who(n, 'CL', { tags: ['rock'] })]]));
    };
    await discover(
      { ...EMPTY_CRITERIA, countryCode: 'CL', popularity: 'any', count: 25 },
      { bridge, accounts },
    );
    expect(batchSizes.length).toBeGreaterThanOrEqual(2);
    expect(batchSizes.every((size) => size <= 10)).toBe(true);
  });
});
