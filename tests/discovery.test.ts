import { describe, expect, it } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { AiPlan, Track } from '@shared/types';
import { EMPTY_CRITERIA, applyPopularity, avoids, describeCriteria, discover, isSingleTrack, mergeResults } from '@/lib/discovery';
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
    expect(describeCriteria({ ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', decade: '1970' })).toBe('Cumbia amazónica · Perú · años 70');
    expect(describeCriteria(EMPTY_CRITERIA)).toBe('Sorpresa del mundo');
  });
});

function fakeBridge(overrides: { search?: (q: string) => Track[] } = {}): AtlasBridge & { queries: string[] } {
  const queries: string[] = [];
  const reject = async () => {
    throw new Error('no implementado');
  };
  const bridge = {
    platform: 'desktop',
    queries,
    accounts: { get: reject, login: reject, logout: reject, onChange: () => () => undefined },
    ytm: {
      search: async (q: string) => {
        queries.push(q);
        return (
          overrides.search?.(q) ?? [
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
      suggestions: async () => [],
      myPlaylists: reject,
      likedSongs: reject,
      createPlaylist: reject,
      rate: reject,
    },
    spotify: { search: reject, myPlaylists: reject, playlistTracks: reject, createPlaylist: reject, open: reject },
    musicbrainz: { artists: async () => [], locate: async () => null },
    ai: { status: async () => ({ providers: [] }), login: reject, plan: reject },
    knowledge: { summary: async () => null },
    player: {} as AtlasBridge['player'],
    system: { openExternal: async () => undefined, version: async () => 'test' },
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
    expect(applyPopularity(pool, 'cult', 1).kept.map((x) => x.id)).toEqual(['2', '4']);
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

  it('explora una escena concreta con su búsqueda y marca el país como pista', async () => {
    const bridge = fakeBridge();
    const partials: number[] = [];
    const { tracks, log } = await discover(
      { ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', popularity: 'any', count: 10 },
      { bridge, accounts, onPartial: (p) => partials.push(p.length) },
      () => 0.42,
    );
    expect(bridge.queries[0]).toBe('cumbia amazónica psicodélica');
    expect(log.queries).toContain('cumbia amazónica psicodélica');
    expect(tracks.map((x) => x.videoId).sort()).toEqual(['a', 'b', 'd']);
    expect(tracks.every((x) => x.countryHint === 'PE' && !x.countryCode)).toBe(true);
    expect(partials.length).toBeGreaterThan(0);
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
    const plan: AiPlan = {
      title: 'Rock con zampoñas',
      interpretation: '',
      story: '',
      queries: [],
      tags: [],
      countries: ['BO'],
      avoid: ['guitarra'],
      picks: [
        { artist: 'Los Kjarkas', title: 'Llorando se fue', countryCode: 'BO', why: 'Clásico andino' },
        { artist: 'Nadie', title: 'Inventada' },
      ],
    };
    const criteria = { ...EMPTY_CRITERIA, text: 'rock con zampoñas', popularity: 'any' as const, count: 10 };
    const { tracks, log } = await discover(criteria, { bridge, accounts, interpretation: interpret(criteria.text), plan: Promise.resolve(plan) }, () => 0.3);
    expect(tracks[0]).toMatchObject({ videoId: 'k', note: 'Clásico andino', origin: 'ai', countryCode: 'BO' });
    expect(log).toMatchObject({ aiPicks: 2, aiVerified: 1 });
    expect(tracks.some((x) => x.videoId === 'g')).toBe(false);
    expect(tracks.some((x) => x.videoId === 'z')).toBe(true);
  });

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
