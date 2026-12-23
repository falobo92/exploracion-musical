import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import { arrowVolume } from '../src/renderer/src/lib/volume';
import { EMPTY_LIBRARY, trimForSync } from '../src/renderer/src/lib/librarySync';

const accounts = { youtube: { connected: true }, spotify: { connected: true } };
const ytm = { likedSongs: vi.fn(), myPlaylists: vi.fn(), playlistTracks: vi.fn() };
const spotify = { myPlaylists: vi.fn(), playlistTracks: vi.fn() };
const logout = new Set<(s: 'youtube' | 'spotify') => void>();

vi.mock('@/platform/bridge', () => ({ bridge: { ytm, spotify }, errorMessage: String, isDesktop: true, hasAccounts: true }));
vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));
vi.mock('@/stores/accounts', () => ({ useAccounts: { getState: () => ({ accounts }) }, onLogout: logout }));

const song = (id: string): Track => ({ id, title: id, artist: 'X' });
const ids = (list: Array<{ id: string }>) => list.map((t) => t.id);

describe('lectura de tus listas', () => {
  beforeEach(() => {
    accounts.youtube.connected = accounts.spotify.connected = true;
    ytm.likedSongs.mockReset().mockResolvedValue([song('yt:like')]);
    ytm.myPlaylists.mockReset().mockResolvedValue([{ id: 'p1' }]);
    ytm.playlistTracks.mockReset().mockResolvedValue([song('yt:lista')]);
    spotify.myPlaylists.mockReset().mockResolvedValue([{ id: 's1' }]);
    spotify.playlistTracks.mockReset().mockResolvedValue([song('sp:lista')]);
  });

  it('una lectura fallida conserva lo anterior y la fecha solo cambia si algo se leyó', async () => {
    const { useExternal } = await import('@/stores/external');
    await useExternal.getState().importLibrary();
    const first = useExternal.getState().fetchedAt;
    expect(ids(useExternal.getState().playlists)).toEqual(['yt:lista', 'sp:lista']);

    const fail = () => Promise.reject(new Error('caído'));
    for (const mock of [ytm.likedSongs, ytm.myPlaylists, spotify.myPlaylists]) mock.mockImplementation(fail);
    await useExternal.getState().importLibrary();
    const state = useExternal.getState();
    expect(state.status).toBe('error');
    expect(state.fetchedAt).toBe(first);
    expect(ids(state.liked)).toEqual(['yt:like']);
    expect(ids(state.playlists).sort()).toEqual(['sp:lista', 'yt:lista']);
  });

  it('desconectar un servicio borra solo lo suyo', async () => {
    const { useExternal } = await import('@/stores/external');
    await useExternal.getState().importLibrary();
    logout.forEach((l) => l('youtube'));
    expect(useExternal.getState().liked).toEqual([]);
    expect(ids(useExternal.getState().playlists)).toEqual(['sp:lista']);
  });
});

describe('volumen con flechas', () => {
  it('silenciado: ↑ recupera el volumen anterior y ↓ no hace sonar', () => {
    expect(arrowVolume('ArrowUp', 60, true)).toBe(60);
    expect(arrowVolume('ArrowDown', 60, true)).toBeNull();
    expect(arrowVolume('ArrowUp', 0, true)).toBe(5);
    expect(arrowVolume('ArrowDown', 3, false)).toBe(0);
  });
});

describe('avisos', () => {
  it('otro «cargando» no se come el resultado del que ya corría', async () => {
    const { useUi } = await import('@/stores/ui');
    const ui = useUi.getState();
    const first = ui.toast('Creando…', 'loading');
    ui.toast('Radio…', 'loading');
    for (let i = 0; i < 4; i++) ui.toast(`aviso ${i}`, 'info', { duration: 0 });
    ui.updateToast(first, 'Lista creada', 'success', 0);
    expect(useUi.getState().toasts.map((t) => t.message)).toContain('Lista creada');
    ui.dismissToast(first);
    ui.updateToast(first, 'avance', 'loading');
    expect(useUi.getState().toasts.some((t) => t.id === first)).toBe(false);
  });
});

describe('copia que se sincroniza', () => {
  const entry = (i: number) => ({ track: song(`t${i}`), playedAt: i });

  it('sube las escuchas recientes, sin artistas sin país', () => {
    const data = { ...EMPTY_LIBRARY, history: Array.from({ length: 900 }, (_, i) => entry(i)), artistCountry: { a: 'CL', b: '' } };
    const out = trimForSync(data);
    expect(out.history).toHaveLength(500);
    expect(out.history[0]).toBe(data.history[0]);
    expect(out.artistCountry).toEqual({ a: 'CL' });
    expect(data.history).toHaveLength(900);
  });

  it('avisa claro si ni así cabe', () => {
    expect(() => trimForSync({ ...EMPTY_LIBRARY, favorites: [song('x'.repeat(500))] }, 200)).toThrow('que admite la sincronización');
  });
});
