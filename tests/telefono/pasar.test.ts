import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

const env = vi.hoisted(() => ({
  hasAccounts: true,
  bridge: {
    ytm: { createPlaylist: vi.fn() },
    spotify: { createPlaylist: vi.fn() },
  },
  resolve: vi.fn(),
}));
vi.mock('@/platform/bridge', () => ({
  bridge: env.bridge,
  get hasAccounts() { return env.hasAccounts; },
}));
vi.mock('@/lib/discovery', () => ({ resolveOnYouTube: env.resolve }));
vi.mock('@/stores/desk', () => ({ musicAccounts: () => env.hasAccounts }));

import { passTo, temporaryList } from '@/lib/passTo';

const track = (id: string, videoId?: string): Track => ({ id, title: id, artist: 'A', videoId }) as Track;
const quiet = () => undefined;

beforeEach(() => {
  vi.clearAllMocks();
  env.hasAccounts = true;
  env.bridge.ytm.createPlaylist.mockImplementation(async (_t, _d, ids: string[]) => ({ id: 'PL1', url: 'https://music.youtube.com/playlist?list=PL1', added: ids.length, total: ids.length }));
});

describe('pasar una lista a la app oficial', () => {
  it('busca el vídeo de las que no lo tienen, sin repetir, y cuenta las que faltaron', async () => {
    env.resolve.mockResolvedValueOnce({ videoId: 'v3' }).mockResolvedValueOnce(null);
    const done: number[] = [];
    const list = await passTo('youtube', 'Cueca', [track('a1', 'v1'), track('a2', 'v1'), track('a3'), track('a4')], (n) => done.push(n));
    expect(env.bridge.ytm.createPlaylist).toHaveBeenCalledWith('Cueca', expect.any(String), ['v1', 'v3']);
    expect(list).toMatchObject({ url: 'https://music.youtube.com/playlist?list=PL1', added: 2, total: 4 });
    expect(done).toEqual([1, 2, 3, 4]);
  });

  it('volver a pulsar abre la misma lista en vez de crear otra', async () => {
    const tracks = [track('b1', 'v1')];
    expect(await passTo('youtube', 'X', tracks, quiet)).toBe(await passTo('youtube', 'X', tracks, quiet));
    expect(env.bridge.ytm.createPlaylist).toHaveBeenCalledTimes(1);
  });

  it('una lista a medias de Spotify se puede reintentar', async () => {
    env.bridge.spotify.createPlaylist.mockResolvedValue({ id: 'S', url: 'https://open.spotify.com/playlist/S', added: 1, total: 2, partial: true });
    const tracks = [track('c1'), track('c2')];
    await passTo('spotify', 'X', tracks, quiet);
    await passTo('spotify', 'X', tracks, quiet);
    expect(env.bridge.spotify.createPlaylist).toHaveBeenCalledTimes(2);
    expect(env.resolve).not.toHaveBeenCalled();
  });

  it('sin cuentas, arma un enlace de paso y no crea nada', async () => {
    env.hasAccounts = false;
    const list = await passTo('youtube', 'X', [track('d1', 'v1'), track('d2', 'v2')], quiet);
    expect(list).toMatchObject({ id: '', url: 'https://www.youtube.com/watch_videos?video_ids=v1,v2', added: 2 });
    expect(env.bridge.ytm.createPlaylist).not.toHaveBeenCalled();
    expect(temporaryList(Array.from({ length: 80 }, (_, i) => `v${i}`)).split(',')).toHaveLength(50);
  });

  it('si no encuentra ninguna, lo dice y no crea una lista vacía', async () => {
    env.resolve.mockResolvedValue(null);
    await expect(passTo('youtube', 'X', [track('e1')], quiet)).rejects.toThrow('No encontré');
    expect(env.bridge.ytm.createPlaylist).not.toHaveBeenCalled();
  });
});
