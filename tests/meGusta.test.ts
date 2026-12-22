import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

const rate = vi.fn(async (_id: string, _rating: string) => {});
vi.mock('@/platform/bridge', () => ({ bridge: { ytm: { rate } }, errorMessage: (e: Error) => e.message, isDesktop: true, hasAccounts: true }));
vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn() }));
vi.mock('@/stores/accounts', () => {
  const state = { accounts: { youtube: { connected: true } } };
  return { useAccounts: { getState: () => state }, onLogout: new Set() };
});
const toast = vi.fn();
vi.mock('@/stores/ui', () => ({ useUi: { getState: () => ({ toast, setView: vi.fn() }) } }));
const { isLiked, toggleLike } = await import('@/lib/likes');
const { useAccounts } = await import('@/stores/accounts');
const { useExternal } = await import('@/stores/external');
const { useLibrary } = await import('@/stores/library');

const song = { id: 'yt:abc12345', videoId: 'abc12345', title: 'Spaceman', artist: 'Otra Banda' } as Track;
const liked = () => isLiked(useExternal.getState().liked, song);

describe('«Me gusta» de YouTube Music desde el corazón', () => {
  beforeEach(() => {
    rate.mockReset().mockResolvedValue(undefined);
    toast.mockClear();
    useExternal.setState({ liked: [] });
    useLibrary.setState({ favorites: [] });
    useAccounts.getState().accounts.youtube.connected = true;
  });

  it('lo pone en tu cuenta y la guarda como favorita; otra vez, lo quita y la favorita se queda', async () => {
    await toggleLike(song);
    expect(rate).toHaveBeenLastCalledWith('abc12345', 'like');
    expect([liked(), useLibrary.getState().isFavorite(song.id)]).toEqual([true, true]);
    await toggleLike(song);
    expect(rate).toHaveBeenLastCalledWith('abc12345', 'none');
    expect([liked(), useLibrary.getState().isFavorite(song.id)]).toEqual([false, true]);
  });

  it('si YouTube no lo acepta, el corazón vuelve a como estaba y se dice por qué', async () => {
    rate.mockRejectedValueOnce(new Error('Vuelve a conectar la cuenta.'));
    const sent = toggleLike(song);
    expect(liked()).toBe(true);
    await sent;
    expect(liked()).toBe(false);
    expect(toast).toHaveBeenCalledWith('Vuelve a conectar la cuenta.', 'error');
  });

  it('no manda dos peticiones a la vez, ni ninguna sin cuenta', async () => {
    await Promise.all([toggleLike(song), toggleLike(song)]);
    expect(rate).toHaveBeenCalledTimes(1);
    useAccounts.getState().accounts.youtube.connected = false;
    await toggleLike(song);
    expect(rate).toHaveBeenCalledTimes(1);
  });

  it('reconoce la misma canción por su vídeo aunque venga de otra fuente', () => {
    useExternal.getState().setLiked(song, true);
    expect(isLiked(useExternal.getState().liked, { id: 'discogs:9', videoId: 'abc12345' })).toBe(true);
    expect(isLiked(useExternal.getState().liked, { id: 'discogs:9' })).toBe(false);
  });
});
