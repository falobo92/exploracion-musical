import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistSummary, Track } from '@shared/types';
import { paced, PausedError } from '@shared/paced';

const h = vi.hoisted(() => ({ bridge: {} as Record<string, unknown> }));
vi.mock('@/platform/bridge', () => ({ bridge: h.bridge, errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)), hasAccounts: false, isDesktop: false }));
import { EMPTY_CRITERIA, resolveOnYouTube } from '@/lib/discovery';
import { runExploration } from '@/lib/exploreRun';
import { cached } from '@/lib/cache';

const reply = (status: number, headers: Record<string, string> = {}) => new Response('{}', { status, headers });

describe('las consultas a YouTube salen con pulso', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('nunca van más de las permitidas a la vez, y todas llegan', async () => {
    let now = 0;
    let peak = 0;
    const net = vi.fn(async () => { peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r, 100)); now--; return reply(200); });
    const go = paced(net as typeof fetch, { max: 6 });
    const all = Promise.all(Array.from({ length: 40 }, () => go('https://x')));
    await vi.runAllTimersAsync();
    expect((await all).every((r) => r.ok)).toBe(true);
    expect(peak).toBe(6);
  });

  it('cuando pide una pausa, se respeta: nadie insiste hasta que pasa', async () => {
    let status = 429;
    const net = vi.fn(async () => reply(status, { 'retry-after': '20' }));
    const go = paced(net as typeof fetch, { max: 2 });
    const first = await Promise.allSettled(Array.from({ length: 12 }, () => go('https://x')));
    expect(first.filter((r) => r.status === 'rejected' && r.reason instanceof PausedError).length).toBeGreaterThanOrEqual(10);
    expect(net.mock.calls.length).toBeLessThanOrEqual(2);
    await expect(go('https://x')).rejects.toThrow('429');
    const before = net.mock.calls.length;
    vi.setSystemTime(Date.now() + 41_000);
    status = 200;
    expect((await go('https://x')).ok).toBe(true);
    expect(net.mock.calls.length).toBe(before + 1);
  });

  it('un frenazo que alcanza a varias consultas en camino cuenta una vez', async () => {
    let status = 429;
    const net = vi.fn(async () => { await new Promise((r) => setTimeout(r, 50)); return reply(status); });
    const go = paced(net as typeof fetch, { max: 6 });
    const all = Promise.allSettled(Array.from({ length: 6 }, () => go('https://x')));
    await vi.advanceTimersByTimeAsync(60);
    await all;
    status = 200;
    vi.setSystemTime(Date.now() + 15_500);
    const after = go('https://x');
    await vi.advanceTimersByTimeAsync(60);
    expect((await after).ok).toBe(true);
  });

  it('el silencio repetido también es una pausa; que cancele quien pidió, no', async () => {
    const net = vi.fn(async () => { throw Object.assign(new Error('sin respuesta'), { name: 'TimeoutError' }); });
    const go = paced(net as unknown as typeof fetch);
    const gone = new AbortController();
    gone.abort();
    for (let i = 0; i < 5; i++) await expect(go('https://x', { signal: gone.signal })).rejects.toThrow('sin respuesta');
    for (let i = 0; i < 3; i++) await expect(go('https://x')).rejects.toThrow('sin respuesta');
    await expect(go('https://x')).rejects.toBeInstanceOf(PausedError);
  });
});

const song = (artist: string, title: string, more: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, kind: 'song', ...more });
const spotify = (artist: string, title: string): Track => ({ id: `sp:${artist}-${title}`, spotifyUri: `spotify:track:${artist}`, artist, title, kind: 'song' });

function world(youtube: 'bien' | 'frena') {
  const busy = async () => { throw new Error('YouTube está frenando las búsquedas'); };
  const own = [song('La Polla Records', 'Ellos dicen mierda'), ...Array.from({ length: 5 }, (_, i) => song(`Otro ${i}`, `Tema ${i}`))];
  Object.assign(h.bridge, {
    platform: 'desktop',
    knowledge: { pages: vi.fn(async () => []), summary: vi.fn(async () => null), tagged: vi.fn(async () => []) },
    ytm: {
      search: vi.fn(youtube === 'frena' ? busy : async (q: string) => [song(q.replace(/ canción \d+$/, ''), /canción \d+$/.exec(q)?.[0] ?? q)]),
      searchPlaylists: vi.fn(youtube === 'frena' ? busy : async () => [{ id: 'a', title: 'Música antisistema' }] as PlaylistSummary[]),
      playlistTracks: vi.fn(async () => own),
      artistSongs: vi.fn(async () => []), artistPage: vi.fn(async () => null), radio: vi.fn(async () => []),
    },
    spotify: {
      search: vi.fn(async () => []),
      searchPlaylists: vi.fn(async () => [{ id: 's', title: 'Punk antisistema latino', url: 'https://open.spotify.com/playlist/s' }] as PlaylistSummary[]),
      playlistTracks: vi.fn(async () => [spotify('La Polla Records', 'Ellos dicen mierda'), ...Array.from({ length: 9 }, (_, i) => spotify(`Banda ${'abcdefghi'[i]}`, `canción ${i}`))]),
    },
    musicbrainz: { identify: vi.fn(async () => { throw new Error('503'); }), artists: vi.fn(async () => { throw new Error('503'); }) },
    ai: { run: vi.fn() },
  });
}
const explore = (text: string) => runExploration({ ...EMPTY_CRITERIA, text, count: 20 });

describe('Spotify es otro camino, y un respaldo', () => {
  it('una canción que está en una lista de cada servicio es muy afín, y dice de dónde sale', async () => {
    world('bien');
    const { tracks } = await explore('musica antisistema');
    const both = tracks.find((t) => t.artist === 'La Polla Records')!;
    expect(both.match).toMatchObject({ tier: 'strong', why: expect.arrayContaining(['Lista «Punk antisistema latino», en Spotify', 'Lista «Música antisistema»']) as string[] });
    expect(both.evidence?.sources.map((s) => s.url)).toContain('https://open.spotify.com/playlist/s');
    // Las que solo trae Spotify llegan con su grabación de YouTube Music.
    const only = tracks.filter((t) => t.artist.startsWith('Banda'));
    expect(only.length).toBeGreaterThan(5);
    expect(only.every((t) => t.videoId && t.spotifyUri)).toBe(true);
  });

  it('si YouTube Music no contesta, la búsqueda igual trae canciones y lo dice', async () => {
    world('frena');
    const { tracks, note } = await explore('musica antisistema');
    expect(tracks.length).toBeGreaterThan(5);
    expect(tracks.every((t) => !t.videoId && t.unheard)).toBe(true);
    expect(note.interpretation).toContain('YouTube Music está frenando');
    // Y no se le insiste por cada canción.
    expect(vi.mocked((h.bridge.ytm as { search: () => unknown }).search).mock.calls.length).toBeLessThan(16);
  });

  it('para encontrar una grabación basta el catálogo; los vídeos solo se miran si no está', async () => {
    const search = vi.fn(async (_: string, o: { kinds: string[] }) => (o.kinds[0] === 'song' ? [song('Fulano', 'Suite Recoleta')] : [song('Congreso', 'Hijo del sol luminoso', { kind: 'video' })]));
    const bridge = { ytm: { search } } as never;
    expect((await resolveOnYouTube(bridge, 'Fulano', 'Suite Recoleta'))?.title).toBe('Suite Recoleta');
    expect(search).toHaveBeenCalledTimes(1);
    expect((await resolveOnYouTube(bridge, 'Congreso', 'Hijo del sol luminoso'))?.kind).toBe('video');
  });
});

it('lo guardado, aunque haya caducado, vale más que un error', async () => {
  expect(await cached('k1', -1, async () => ['viejo'])).toEqual(['viejo']);
  expect(await cached('k1', 1000, async () => { throw new Error('429'); })).toEqual(['viejo']);
  await expect(cached('k2', 1000, async () => { throw new Error('429'); })).rejects.toThrow('429');
});
