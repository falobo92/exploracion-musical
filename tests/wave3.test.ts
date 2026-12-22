import { describe, expect, it, vi } from 'vitest';
import { PicksReader } from '@shared/aiTasks';
import type { AtlasBridge } from '@shared/bridge';
import { inferredPopularity } from '@shared/searchIntent';
import {
  SPOTIFY_PKCE_REDIRECT_URI,
  buildSpotifyAuthorizeUrl,
  isValidSpotifyClientId,
  normalizeSpotifyClientId,
} from '@shared/spotifyPkce';
import type { Track } from '@shared/types';
import { sortTracks } from '@/lib/sortTracks';
import { migrateSettings } from '@/stores/settings';

vi.mock('@/platform/bridge', () => ({
  bridge: {},
  errorMessage: (e: Error) => e.message,
  isLoginError: () => false,
}));

const { buildForYou, summarizeTaste } = await import('@/lib/forYou');

const tr = (id: string, artist: string, title: string, extra: Partial<Track> = {}): Track => ({
  id,
  videoId: id,
  artist,
  title,
  durationSec: 210,
  kind: 'song',
  ...extra,
});

describe('W3-1: popularidad mixta por defecto', () => {
  it('usa any en texto libre y detecta rarezas, culto y clásicos explícitos', () => {
    expect(inferredPopularity('rock emergente chileno del año 2020 en adelante')).toBe('any');
    expect(inferredPopularity('cumbia psicodélica peruana')).toBe('any');
    expect(inferredPopularity('joyas ocultas del rock argentino')).toBe('hidden');
    expect(inferredPopularity('bandas raras y desconocidas de punk')).toBe('hidden');
    expect(inferredPopularity('rock underground japonés')).toBe('hidden');
    expect(inferredPopularity('bandas de culto de los 80')).toBe('cult');
    expect(inferredPopularity('clásicos del rock chileno')).toBe('known');
    expect(inferredPopularity('grandes éxitos del pop')).toBe('known');
    expect(inferredPopularity('')).toBe('any');
  });
});

describe('W3-2: BPM e instrumentos (IA + ordenación sin filtro estricto)', () => {
  it('PicksReader extrae bpm válido (40–240) e instrumentos y descarta valores fuera de rango', () => {
    const reader = new PicksReader();
    reader.push(
      JSON.stringify({
        description: { summary: 's', sound: 's', context: 'c' },
        title: 'Rock',
        interpretation: 'Rock',
        location: { countries: ['CL'], regions: [] },
        queries: [],
        tags: ['rock'],
        avoid: [],
        picks: [
          { artist: 'Hesse Kassel', title: 'La Brea', album: '', year: '2023', debut: '2022', country: 'CL', city: 'Santiago', genre: 'post-punk', bpm: 138, instruments: ['guitarra', 'bajo', 'batería'], why: 'Sonido crudo' },
          { artist: 'Candelabro', title: 'Angel', album: '', year: '2024', debut: '2021', country: 'CL', city: 'Santiago', genre: 'indie rock', bpm: 999, instruments: [], why: 'Indie' },
        ],
      }),
    );
    expect(reader.picks[0].bpm).toBe(138);
    expect(reader.picks[0].instruments).toEqual(['guitarra', 'bajo', 'batería']);
    expect(reader.picks[1].bpm).toBeUndefined();
    expect(reader.picks[1].instruments).toBeUndefined();
  });

  it('sortTracks ordena por BPM, año y escuchas sin eliminar pistas sin dato', () => {
    const a = tr('1', 'A', 'Uno', { bpm: 95, year: '2021', views: 50_000 });
    const b = tr('2', 'B', 'Dos', { bpm: 145, year: '2024', views: 10_000 });
    const c = tr('3', 'C', 'Tres', { year: '2022' });
    expect(sortTracks([a, b, c], 'relevance').map((x) => x.id)).toEqual(['1', '2', '3']);
    expect(sortTracks([a, b, c], 'bpm-desc').map((x) => x.id)).toEqual(['2', '1', '3']);
    expect(sortTracks([a, b, c], 'bpm-asc').map((x) => x.id)).toEqual(['1', '2', '3']);
    expect(sortTracks([a, b, c], 'year-desc').map((x) => x.id)).toEqual(['2', '3', '1']);
    expect(sortTracks([a, b, c], 'views-asc').map((x) => x.id)).toEqual(['2', '1', '3']);
  });
});

describe('W3-3: playlist «Para mí» local por defecto', () => {
  it('aiTasteSummary viene desactivado por defecto en la migración de ajustes', () => {
    expect(migrateSettings(undefined).aiTasteSummary).toBe(false);
    expect(migrateSettings({ aiTasteSummary: true }).aiTasteSummary).toBe(true);
  });

  it('arma una lista local con radios de YouTube Music excluyendo artistas y pistas ya conocidos', async () => {
    const radio = vi.fn(async (vid: string) => {
      if (vid === 'seed1') {
        return [
          tr('known-track', 'Hesse Kassel', 'Otra del mismo'),
          tr('new-1', 'Banda Nueva A', 'Tema Inédito'),
          tr('new-2', 'Banda Nueva B', 'Tema Compartido'),
        ];
      }
      return [
        tr('new-2', 'Banda Nueva B', 'Tema Compartido'),
        tr('new-3', 'Banda Nueva C', 'Tercer Descubrimiento'),
      ];
    });
    const unused = async () => {
      throw new Error('no usado');
    };
    const bridge: AtlasBridge = {
      platform: 'desktop',
      accounts: { get: unused, login: unused, logout: unused, spotifyCookie: unused, onChange: () => () => undefined },
      ytm: {
        search: async () => [],
        searchPlaylists: async () => [],
        playlistTracks: async () => [],
        radio,
        artistSongs: async () => [],
        suggestions: async () => [],
        myPlaylists: unused,
        likedSongs: unused,
        createPlaylist: unused,
        rate: unused,
      },
      spotify: { search: unused, myPlaylists: unused, playlistTracks: unused, createPlaylist: unused, open: unused },
      musicbrainz: { artists: async () => [], recordings: async () => [], locate: async () => null, identify: async () => ({}), areaCountries: async () => ({}) },
      ai: { status: async () => ({ providers: [] }), login: unused, run: unused, cancel: async () => undefined, onDelta: () => () => undefined, limits: async () => null, keyStatus: vi.fn(), saveKey: vi.fn(), removeKey: vi.fn() },
      knowledge: { summary: async () => null },
      player: {} as AtlasBridge['player'],
      system: { openExternal: async () => undefined, version: async () => 'test', reset: async () => undefined, updates: { state: unused, check: unused, install: unused, onChange: () => () => undefined } },
    };
    const input = {
      favorites: [tr('seed1', 'Hesse Kassel', 'La Brea', { countryCode: 'CL', style: 'post-punk' })],
      liked: [tr('seed2', 'Candelabro', 'Angel', { countryCode: 'CL', style: 'indie rock' })],
      history: [],
      saved: [],
      playlists: [],
      artistCountry: {},
    };
    const taste = summarizeTaste(input, () => 0.5);
    expect(taste.seeds).toHaveLength(2);
    expect(taste.topCountries).toEqual(['CL']);

    const res = await buildForYou({ bridge, input, count: 10, allowAi: false, random: () => 0.5 });
    expect(res.usedAi).toBe(false);
    expect(radio).toHaveBeenCalledTimes(2);
    expect(res.tracks.map((t) => t.artist)).not.toContain('Hesse Kassel');
    expect(res.tracks.map((t) => t.artist)).not.toContain('Candelabro');
    // «Banda Nueva B» apareció en ambas radios, así que queda primera por puntuación.
    expect(res.tracks[0].artist).toBe('Banda Nueva B');
    expect(res.tracks).toHaveLength(3);
  });
});

describe('W3-4: utilidades compartidas de Spotify PKCE', () => {
  it('valida Client IDs de 32 caracteres hex y arma la URL con loopback 127.0.0.1 y S256', () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(isValidSpotifyClientId(id)).toBe(true);
    expect(isValidSpotifyClientId(` ${id} `)).toBe(true);
    expect(isValidSpotifyClientId('corto')).toBe(false);
    expect(normalizeSpotifyClientId(` ${id} `)).toBe(id);

    const url = new URL(buildSpotifyAuthorizeUrl({ clientId: id, codeChallenge: 'chal', state: 'st' }));
    expect(url.origin).toBe('https://accounts.spotify.com');
    expect(url.searchParams.get('client_id')).toBe(id);
    expect(url.searchParams.get('redirect_uri')).toBe(SPOTIFY_PKCE_REDIRECT_URI);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('chal');
    expect(url.searchParams.get('state')).toBe('st');
  });
});
