import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import { SpotifyService } from '../../src/main/spotify';
import { bestRecording } from '@shared/trackMatch';
import type { Track } from '@shared/types';

/** El reproductor web simulado: al cargar la página manda una petición con el token. */
const webPlayer = vi.hoisted(() => ({
  onLoad: null as null | (() => void),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  closed: 0,
}));

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      id: 2,
      setAudioMuted() {},
      on(event: string, fn: (...args: unknown[]) => void) {
        webPlayer.listeners.set(event, fn);
      },
      debugger: { attach() { throw new Error('no debugger'); }, isAttached: () => false },
    };
    loadURL = async () => webPlayer.onLoad?.();
    isDestroyed = () => false;
    close() {
      webPlayer.closed++;
    }
    destroy() {
      webPlayer.closed++;
    }
  },
}));

const track = (artist: string, title: string, id = '1'): Track => ({ id, artist, title, spotifyUri: 'spotify:track:' + id });

afterEach(() => vi.useRealTimers());

function service(respond: (url: string, init: RequestInit) => Response, sleep?: (ms: number) => Promise<void>) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => respond(url, init));
  let listener: ((info: unknown, cb: () => void) => void) | null = null;
  webPlayer.onLoad = () =>
    queueMicrotask(() =>
      listener?.({ webContentsId: 2, url: 'https://open.spotify.com/', requestHeaders: { Authorization: 'Bearer ' + 'x'.repeat(45) } }, () => {}),
    );
  const hooks = vi.fn();
  const ses = {
    cookies: { get: async () => [{ name: 'sp_dc', value: 'dummy' }] },
    webRequest: { onBeforeSendHeaders: (filter: unknown, l: typeof listener) => (hooks(filter, l), (listener = l)) },
    fetch,
  };
  return { client: new SpotifyService(ses as unknown as Session, sleep), fetch, hooks };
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

  it('ante un 429 al buscar, respeta Retry-After y no vuelve a consultar durante la pausa', async () => {
    const { client, fetch } = service(() => new Response(null, { status: 429, headers: { 'Retry-After': '25' } }));
    await expect(client.search('norte')).rejects.toThrow('25 segundos');
    await expect(client.search('norte')).rejects.toThrow('esperar');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('busca listas públicas solo con la conexión oficial, y salta las que arma Spotify', async () => {
    const { client, fetch } = service(() => Response.json({ playlists: { items: [
      null,
      { id: 'suya', name: 'Punk Mix', owner: { id: 'spotify' } },
      { id: 'gente', name: 'Punk antisistema', owner: { id: 'alguien', display_name: 'Alguien' }, items: { total: 40 } },
    ] } }));
    expect(await client.searchPlaylists('punk')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    vi.spyOn(client, 'pkceStatus').mockResolvedValue({ configured: true, connected: true, clientId: 'x', redirectUri: 'x' });
    expect(await client.searchPlaylists('punk')).toEqual([expect.objectContaining({ id: 'gente', author: 'Alguien', count: '40 canciones', url: 'https://open.spotify.com/playlist/gente', service: 'spotify' })]);
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('type')).toBe('playlist');
  });

  it('una pausa de horas se acota a 15 minutos', async () => {
    const { client } = service(() => new Response(null, { status: 429, headers: { 'Retry-After': '86400' } }));
    await expect(client.search('norte')).rejects.toThrow('15 minutos');
  });

  it('un tropiezo pasajero no desconecta la cuenta', async () => {
    const { client } = service(() => new Response(null, { status: 502 }));
    expect(await client.account()).toMatchObject({ connected: true, issue: 'unavailable' });
    expect((await client.account()).error).toBeUndefined();
  });

  it('un 429 deja la cuenta «limitada» con retryAt, no «conectada» a secas', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { client } = service(() => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
    const status = await client.account();
    expect(status).toMatchObject({ connected: true, issue: 'limited', retryAt: 1_000_000 + 120_000 });
    expect(status.error).toBeUndefined();
    // El estado rápido (sin red) sigue diciendo lo mismo mientras dura la pausa, y la pausa termina sola.
    expect(await client.quickAccount()).toMatchObject({ connected: true, issue: 'limited' });
    vi.setSystemTime(1_000_000 + 121_000);
    expect((await client.quickAccount()).issue).toBeUndefined();
  });

  it('distingue sesión caducada (401), permiso negado (403), pausa (429) y red caída', async () => {
    const expired = await service(() => new Response(null, { status: 401 })).client.account();
    expect(expired).toMatchObject({ connected: false });
    expect(expired.issue).toBeUndefined();
    const denied = await service(() => new Response(null, { status: 403 })).client.account();
    expect(denied).toMatchObject({ connected: false });
    const offline = service(() => {
      throw new Error('ENOTFOUND');
    });
    expect(await offline.client.account()).toMatchObject({ connected: true, issue: 'offline' });
  });

  it('si el reproductor oculto cae o falla al cargar, cierra la ventana y responde sin colgar la app', async () => {
    webPlayer.listeners.clear();
    webPlayer.closed = 0;
    const { client } = service(() => Response.json({}));
    webPlayer.onLoad = () => queueMicrotask(() => webPlayer.listeners.get('render-process-gone')?.({}, { reason: 'crashed' }));
    await expect(client.search('bruma')).rejects.toThrow('cerró inesperadamente');
    expect(webPlayer.closed).toBeGreaterThanOrEqual(1);

    webPlayer.listeners.clear();
    const { client: client2 } = service(() => Response.json({}));
    webPlayer.onLoad = () => queueMicrotask(() => webPlayer.listeners.get('did-fail-load')?.({}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://open.spotify.com/', true));
    await expect(client2.search('bruma')).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });

  it('al conectar con cookie sp_dc, un 429 en /me no anula la conexión si el token fue aceptado', async () => {
    const ses = {
      cookies: {
        get: async () => [{ name: 'sp_dc', value: 'A'.repeat(60) }],
        set: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
      },
      webRequest: {
        onBeforeSendHeaders: (_filter: unknown, l: ((info: unknown, cb: () => void) => void) | null) => {
          webPlayer.onLoad = () =>
            queueMicrotask(() =>
              l?.({ webContentsId: 2, url: 'https://open.spotify.com/', requestHeaders: { Authorization: 'Bearer ' + 'x'.repeat(45) } }, () => {}),
            );
        },
      },
      fetch: vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '45' } })),
    };
    const client = new SpotifyService(ses as unknown as Session);
    await expect(client.connectWithCookie('A'.repeat(60))).resolves.toBeUndefined();
    expect(ses.cookies.remove).not.toHaveBeenCalled();
    expect(await client.quickAccount()).toMatchObject({ connected: true, issue: 'limited' });
  });

  it('el estado rápido no consulta la API ni abre el reproductor oculto', async () => {
    const { client, fetch, hooks } = service(() => Response.json({}));
    expect(await client.quickAccount()).toEqual({ connected: true, name: undefined });
    expect(fetch).not.toHaveBeenCalled();
    expect(hooks).not.toHaveBeenCalled();
  });

  it('avisa de la pausa por el escuchador de eventos', async () => {
    vi.useFakeTimers({ now: 5_000 });
    const { client } = service(() => new Response(null, { status: 429, headers: { 'Retry-After': '30' } }));
    const events: unknown[] = [];
    client.onEvent = (e) => events.push(e);
    await expect(client.search('norte')).rejects.toThrow();
    expect(events).toEqual([{ type: 'limited', retryAt: 35_000 }]);
  });

  it('no borra escuchadores de la sesión compartida: instala uno solo y nunca pasa null', async () => {
    const { client, hooks } = service((url) => Response.json(url.includes('/search') ? { tracks: { items: [] } } : {}));
    await client.search('uno');
    client.forgetToken();
    await client.search('dos');
    expect(hooks).toHaveBeenCalledTimes(1);
    expect(hooks.mock.calls.every(([filter, l]) => filter !== null && l !== null)).toBe(true);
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

  describe('exportar a Spotify', () => {
    const sleeping = () => {
      const waits: number[] = [];
      return { waits, sleep: async (ms: number) => void (waits.push(ms), vi.advanceTimersByTime(ms)) };
    };
    const many = (n: number) => Array.from({ length: n }, (_, i) => track('a' + i, 't' + i, String(i)));

    it('crea la lista con la primera coincidencia y añade por bloques', async () => {
      const { client, fetch } = service((url) => {
        if (url.endsWith('/me')) return Response.json({ id: 'user' });
        if (url.endsWith('/me/playlists')) return Response.json({ id: 'pl' });
        return new Response(null, { status: 204 });
      });
      vi.spyOn(client, 'match').mockImplementation(async (t) => t.spotifyUri!);
      const progress: Array<{ done: number; total: number } | null> = [];
      client.onEvent = (e) => e.type === 'progress' && progress.push(e.progress);
      const result = await client.createPlaylist('L', '', many(45));
      expect(result).toMatchObject({ added: 45, total: 45 });
      expect(result.partial).toBeUndefined();
      const adds = fetch.mock.calls.filter(([url]) => String(url).endsWith('/items')).map(([, init]) => JSON.parse(String(init.body)).uris.length);
      expect(adds.reduce((a, b) => a + b, 0)).toBe(45);
      expect(adds.every((n) => n <= 100)).toBe(true);
      expect(adds.length).toBeGreaterThan(1);
      // La creación va antes de cualquier añadido.
      const order = fetch.mock.calls.map(([url]) => String(url));
      expect(order.findIndex((u) => u.endsWith('/me/playlists'))).toBeLessThan(order.findIndex((u) => u.endsWith('/items')));
      expect(progress.at(-1)).toBeNull();
      expect(progress.some((p) => p && p.done === 45 && p.total === 45)).toBe(true);
    });

    it('ante un 429 espera Retry-After y sigue sin perder canciones', async () => {
      vi.useFakeTimers({ now: 10_000 });
      const { waits, sleep } = sleeping();
      let limited = false;
      const { client } = service((url, init) => {
        if (url.endsWith('/me')) return Response.json({ id: 'user' });
        if (url.endsWith('/me/playlists')) return Response.json({ id: 'pl' });
        if (url.endsWith('/items') && !limited) {
          limited = true;
          return new Response(null, { status: 429, headers: { 'Retry-After': '25' } });
        }
        return new Response(null, { status: 204, statusText: String(init.method) });
      }, sleep);
      vi.spyOn(client, 'match').mockImplementation(async (t) => t.spotifyUri!);
      const result = await client.createPlaylist('L', '', many(4));
      expect(result).toMatchObject({ added: 4, total: 4 });
      expect(result.partial).toBeUndefined();
      expect(waits).toHaveLength(1);
      expect(waits[0]).toBeGreaterThanOrEqual(24_000);
      expect(waits[0]).toBeLessThanOrEqual(25_000);
    });

    it('si algo falla a la mitad devuelve lo exportado y marca la lista como parcial', async () => {
      const { client } = service((url) => {
        if (url.endsWith('/me')) return Response.json({ id: 'user' });
        if (url.endsWith('/me/playlists')) return Response.json({ id: 'pl', external_urls: { spotify: 'https://open.spotify.com/playlist/pl' } });
        return new Response(null, { status: 204 });
      });
      let calls = 0;
      vi.spyOn(client, 'match').mockImplementation(async (t) => {
        if (++calls > 24) throw new Error('[NETWORK] sin red');
        return t.spotifyUri!;
      });
      const result = await client.createPlaylist('L', '', many(60));
      expect(result.partial).toBe(true);
      expect(result.failure).toContain('sin red');
      expect(result.added).toBeGreaterThan(0);
      expect(result.added).toBeLessThan(60);
      expect(result.url).toContain('playlist/pl');
    });

    it('se rinde si Spotify pide esperar más de lo razonable, pero conserva lo ya añadido', async () => {
      vi.useFakeTimers({ now: 1 });
      const { sleep } = sleeping();
      let first = true;
      const { client } = service((url) => {
        if (url.endsWith('/me')) return Response.json({ id: 'user' });
        if (url.endsWith('/me/playlists')) return Response.json({ id: 'pl' });
        if (url.endsWith('/items') && first) {
          first = false;
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 429, headers: { 'Retry-After': '900' } });
      }, sleep);
      vi.spyOn(client, 'match').mockImplementation(async (t) => t.spotifyUri!);
      const result = await client.createPlaylist('L', '', many(50));
      expect(result.partial).toBe(true);
      expect(result.added).toBeGreaterThanOrEqual(20);
    });

    it('si ninguna canción existe en Spotify, no deja una lista vacía creada', async () => {
      const { client, fetch } = service((url) => (url.endsWith('/me') ? Response.json({ id: 'user' }) : new Response(null, { status: 204 })));
      vi.spyOn(client, 'match').mockResolvedValue(null);
      await expect(client.createPlaylist('L', '', many(4))).rejects.toThrow('Ninguna canción');
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/me/playlists'))).toBe(false);
    });
  });

  describe('paginación', () => {
    const playlist = (i: number) => ({ id: 'p' + i, name: 'Lista ' + i });
    const item = (i: number) => ({ track: { id: 't' + i, uri: 'spotify:track:t' + i, name: 'T' + i, artists: [{ name: 'A', id: 'a' }] } });

    it('lee todas las listas aunque pasen de 50', async () => {
      const { client, fetch } = service((url) => {
        const offset = Number(new URL(url).searchParams.get('offset'));
        const n = Math.max(0, Math.min(50, 120 - offset));
        return Response.json({ items: Array.from({ length: n }, (_, i) => playlist(offset + i)), next: offset + n < 120 ? 'más' : null });
      });
      const lists = await client.myPlaylists();
      expect(lists).toHaveLength(120);
      expect(new Set(lists.map((l) => l.id)).size).toBe(120);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('lee más de 100 pistas, hasta el límite pedido', async () => {
      const { client, fetch } = service((url) => {
        const params = new URL(url).searchParams;
        const offset = Number(params.get('offset'));
        const size = Number(params.get('limit'));
        const n = Math.max(0, Math.min(size, 250 - offset));
        return Response.json({ items: Array.from({ length: n }, (_, i) => item(offset + i)), next: offset + n < 250 ? 'más' : null });
      });
      expect(await client.playlistTracks('pl1234567890', 1000)).toHaveLength(250);
      expect(await client.playlistTracks('pl1234567890', 130)).toHaveLength(130);
      expect(fetch).toHaveBeenCalledTimes(5);
    });

    it('rechaza identificadores de lista con caracteres de ruta o demasiado cortos', async () => {
      const { client, fetch } = service(() => Response.json({ items: [] }));
      for (const bad of ['../../me', 'pl/tracks?x=1', 'pl#hash', 'ab']) {
        await expect(client.playlistTracks(bad)).rejects.toThrow('inválido');
      }
      expect(fetch).not.toHaveBeenCalled();
    });

    it('si falla una página tardía entrega lo leído, y si falla la primera, el error', async () => {
      let call = 0;
      const { client } = service(() => (++call === 1 ? Response.json({ items: Array.from({ length: 100 }, (_, i) => item(i)), next: 'más' }) : new Response(null, { status: 500 })));
      expect(await client.playlistTracks('pl1234567890', 500)).toHaveLength(100);
      const broken = service(() => new Response(null, { status: 500 }));
      await expect(broken.client.playlistTracks('pl1234567890')).rejects.toThrow('error');
    });

    it('usa la ruta antigua de pistas si /items no existe y la mantiene en las demás páginas', async () => {
      const urls: string[] = [];
      const { client } = service((url) => {
        urls.push(url);
        if (url.includes('/items')) return new Response(null, { status: 404 });
        const offset = Number(new URL(url).searchParams.get('offset'));
        const n = Math.max(0, Math.min(100, 150 - offset));
        return Response.json({ items: Array.from({ length: n }, (_, i) => item(offset + i)), next: offset + n < 150 ? 'más' : null });
      });
      expect(await client.playlistTracks('pl1234567890', 500)).toHaveLength(150);
      expect(urls.filter((u) => u.includes('/items'))).toHaveLength(1);
    });
  });
});
