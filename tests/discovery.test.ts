import { describe, expect, it } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';
import { EMPTY_CRITERIA, describeCriteria, discover, isSingleTrack, mergeResults } from '@/lib/discovery';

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
    ai: { status: async () => ({ available: false, models: [] }), suggest: reject },
    player: {} as AtlasBridge['player'],
    system: { openExternal: async () => undefined, version: async () => 'test' },
  } satisfies AtlasBridge & { queries: string[] };
  return bridge;
}

describe('discover', () => {
  const accounts = { youtube: { connected: false }, spotify: { connected: false } };

  it('explora una escena concreta con su búsqueda y marca el país como pista', async () => {
    const bridge = fakeBridge();
    const partials: number[] = [];
    const tracks = await discover({ ...EMPTY_CRITERIA, countryCode: 'PE', scene: 'Cumbia amazónica', engine: 'youtube', count: 10 }, { bridge, accounts, onPartial: (p) => partials.push(p.length) }, () => 0.42);
    expect(bridge.queries[0]).toBe('cumbia amazónica psicodélica');
    expect(tracks.map((x) => x.videoId).sort()).toEqual(['a', 'b', 'd']);
    expect(tracks.every((x) => x.countryHint === 'PE' && !x.countryCode)).toBe(true);
    expect(partials.length).toBeGreaterThan(0);
  });

  it('se detiene al cancelar y devuelve lo que tenía', async () => {
    const controller = new AbortController();
    const bridge = fakeBridge();
    const promise = discover({ ...EMPTY_CRITERIA, continent: 'SA', engine: 'youtube' }, { bridge, accounts, signal: controller.signal }, () => 0.1);
    controller.abort();
    await expect(promise).resolves.toBeInstanceOf(Array);
  });

  it('informa el error si ninguna fuente respondió', async () => {
    const bridge = fakeBridge({
      search: () => {
        throw new Error('[NETWORK] Sin conexión');
      },
    });
    await expect(discover({ ...EMPTY_CRITERIA, prompt: 'algo', engine: 'youtube' }, { bridge, accounts }, () => 0.5)).rejects.toThrow('Sin conexión');
  });
});
