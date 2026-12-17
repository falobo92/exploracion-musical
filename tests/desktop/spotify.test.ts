import { describe, expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import { SpotifyService } from '../../src/main/spotify';
import { bestRecording } from '@shared/trackMatch';
import type { Track } from '@shared/types';

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      id: 2,
      setAudioMuted() {},
      debugger: { attach() { throw new Error('no debugger'); }, isAttached: () => false },
    };
    loadURL = async () => {};
    isDestroyed = () => false;
    destroy() {}
  },
}));

const track = (artist: string, title: string, id = '1'): Track => ({ id, artist, title, spotifyUri: 'spotify:track:' + id });

function service(respond: (url: string, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => respond(url, init));
  const sessions = vi.fn((listener: ((info: unknown, cb: () => void) => void) | null) => {
    // Sesión simulada. Ninguna petición sale de la prueba.
    if (listener) queueMicrotask(() => listener({
      webContentsId: 2, url: 'https://open.spotify.com/', requestHeaders: { Authorization: 'Bearer ' + 'x'.repeat(45) },
    }, () => {}));
  });
  const ses = {
    cookies: { get: async () => [{ name: 'sp_dc', value: 'dummy' }] },
    webRequest: { onBeforeSendHeaders: (filter: unknown, listener: Parameters<typeof sessions>[0]) => sessions(listener) },
    fetch,
  };
  return { client: new SpotifyService(ses as unknown as Session), fetch };
}

describe('selección de grabaciones en Spotify y YouTube Music', () => {
  it('exige artista y título incluso con nombres cortos, tildes y otros alfabetos', () => {
    expect(bestRecording([track('Otra banda', 'Fe')], 'Lucybell', 'Fe')).toBeNull();
    expect(bestRecording([track('Lucybell', 'Fe en ti')], 'Lucybell', 'Fe')).toBeNull();
    expect(bestRecording([track('Los Tres Covers', 'El Aval')], 'Los Tres', 'El Aval')).toBeNull();
    expect(bestRecording([track('Candelabro, Otro', 'Angel (Official Audio)')], 'Candelabro', 'Ángel')).toBeTruthy();
    expect(bestRecording([track('空', '月')], '空', '月')).toBeTruthy();
    expect(bestRecording([track('A', 'Tema (en vivo)'), track('A', 'Tema', '2')], 'A', 'Tema')?.id).toBe('2');
  });

  it('reintenta con texto libre si la búsqueda estructurada devuelve un homónimo', async () => {
    const { client, fetch } = service((url) => {
      const params = new URL(url).searchParams;
      const strict = params.get('q')?.startsWith('track:');
      return Response.json({ tracks: { items: [null, { id: 'x', name: 'Bruma', uri: 'spotify:track:x', artists: [{ name: strict ? 'Otra' : 'Norte' }] }] } });
    });
    expect(await client.match({ id: 'yt:x', title: 'Bruma', artist: 'Norte' })).toBe('spotify:track:x');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('no confunde un permiso denegado con una sesión validada ni revela la respuesta interna', async () => {
    const { client, fetch } = service(() => new Response('registro privado', { status: 403 }));
    const status = await client.account();
    expect(status.connected).toBe(false);
    expect(status.error).toContain('no autorizó');
    expect(status.error).not.toContain('registro privado');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('solo renueva una vez cuando el servicio rechaza el acceso', async () => {
    const { client, fetch } = service(() => new Response(null, { status: 401 }));
    await expect(client.account()).resolves.toMatchObject({ connected: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('respeta Retry-After, sin repetir la creación de una lista con otra ruta', async () => {
    const { client, fetch } = service((url) => url.endsWith('/me')
      ? Response.json({ id: 'user' })
      : new Response(null, { status: 429, headers: { 'Retry-After': '25' } }));
    await expect(client.createPlaylist('Lista', '', [track('Norte', 'Bruma')])).rejects.toThrow('25 segundos');
    await expect(client.search('norte')).rejects.toThrow('esperar');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('una pausa de horas se acota a 15 minutos', async () => {
    const { client } = service(() => new Response(null, { status: 429, headers: { 'Retry-After': '86400' } }));
    await expect(client.search('norte')).rejects.toThrow('15 minutos');
  });

  it('un tropiezo pasajero no desconecta la cuenta', async () => {
    const { client } = service(() => new Response(null, { status: 502 }));
    expect(await client.account()).toMatchObject({ connected: true });
    expect((await client.account()).error).toBeUndefined();
  });

  it('crea una única lista privada con coincidencias paralelas en el orden original', async () => {
    const { client, fetch } = service((url) => {
      if (url.endsWith('/me')) return Response.json({ id: 'user' });
      if (url.endsWith('/me/playlists')) return Response.json({ id: 'playlist' });
      return new Response(null, { status: 204 });
    });
    let active = 0;
    let max = 0;
    vi.spyOn(client, 'match').mockImplementation(async (t) => {
      max = Math.max(max, ++active);
      await Promise.resolve();
      active--;
      return t.spotifyUri!;
    });
    const result = await client.createPlaylist('Lista', '', ['a', 'b', 'c', 'c', 'd'].map((id) => track(id, id, id)));
    expect(result.added).toBe(4);
    expect(max).toBe(3);
    expect(JSON.parse(String(fetch.mock.calls[1][1].body)).public).toBe(false);
    expect(JSON.parse(String(fetch.mock.calls[2][1].body)).uris).toEqual(['a', 'b', 'c', 'd'].map((id) => 'spotify:track:' + id));
  });
});
