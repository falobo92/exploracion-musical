import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LIBRARY } from '@/lib/librarySync';

const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const session = { user: 'atlas', initialPassword: false, storage: true, minPassword: 8, ai: { available: false, models: [] } };
const unauthorized = () => response({ code: 'NOT_LOGGED_IN' }, 401);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetModules();
  const localStorage = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() };
  vi.stubGlobal('window', { localStorage });
  vi.stubGlobal('document', Object.assign(new EventTarget(), { cookie: 'atlas_in=1', visibilityState: 'visible' }));
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('sesión web', () => {
  it('ignora una comprobación antigua después de cerrar la sesión', async () => {
    const stale = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(response({ ok: true }));
    const { useAuth } = await import('@/stores/auth');
    const auth = useAuth.getState();
    const refresh = auth.refresh();
    await auth.logout();
    stale.resolve(response(session));
    await refresh;
    expect(useAuth.getState()).toMatchObject({ status: 'out', session: null });
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('espera a que termine el cierre antes de cambiar de nuevo la cookie al entrar', async () => {
    const logout = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(logout.promise).mockResolvedValueOnce(response(session));
    const { useAuth } = await import('@/stores/auth');
    const closing = useAuth.getState().logout();
    const entering = useAuth.getState().login('atlas', 'test');
    await Promise.resolve();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/api/logout']);
    logout.resolve(response({ ok: true }));
    await Promise.all([closing, entering]);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/api/logout', '/api/login']);
    expect(useAuth.getState()).toMatchObject({ status: 'in', session });
  });

  it('conserva la sesión al comprobarla sin conexión', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response(session)).mockRejectedValueOnce(new TypeError('offline'));
    const { useAuth } = await import('@/stores/auth');
    await useAuth.getState().refresh();
    await useAuth.getState().refresh();
    expect(useAuth.getState()).toMatchObject({ status: 'in', session });
  });

  it('ignora un 401 de una solicitud iniciada antes del nuevo login', async () => {
    const stale = deferred<Response>();
    vi.mocked(fetch).mockResolvedValueOnce(response(session)).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(response(session));
    const { useAuth } = await import('@/stores/auth');
    const { api } = await import('@/platform/api');
    useAuth.getState().init(false);
    await vi.waitFor(() => expect(useAuth.getState().session).toEqual(session));
    const request = api('state').catch((error) => error);
    await useAuth.getState().login('atlas', 'test');
    stale.resolve(unauthorized());
    await request;
    expect(useAuth.getState()).toMatchObject({ status: 'in', session });
    vi.mocked(fetch).mockResolvedValueOnce(unauthorized());
    await expect(api('state')).rejects.toMatchObject({ status: 401 });
    expect(useAuth.getState().status).toBe('out');
  });

  it('permite reintentar el cierre global y no anuncia éxito si falla', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response(session)).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(unauthorized());
    const { useAuth } = await import('@/stores/auth');
    await useAuth.getState().refresh();
    await expect(useAuth.getState().logout(true)).rejects.toMatchObject({ code: 'NETWORK' });
    expect(useAuth.getState()).toMatchObject({ status: 'in', session, notice: null });
    await useAuth.getState().logout(true);
    expect(useAuth.getState()).toMatchObject({ status: 'out', session: null, notice: 'Tu sesión terminó. Vuelve a entrar.' });
  });
});

describe('ciclo de sincronización web', () => {
  it('ignora respuestas antiguas, desuscribe cambios y reinicia la revisión', async () => {
    vi.useFakeTimers();
    const old = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(old.promise).mockResolvedValue(response({ rev: 0, data: null }));
    const { startSync, syncNow, useSync } = await import('@/lib/syncEngine');
    const { useLibrary } = await import('@/stores/library');
    const stop = startSync();
    await Promise.resolve();
    stop();
    old.resolve(response({ rev: 99, data: { ...EMPTY_LIBRARY, artistCountry: { old: 'AR' } } }));
    useLibrary.getState().setArtistCountry('new', 'CL');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
    expect(useLibrary.getState().artistCountry).toEqual({ new: 'CL' });
    expect(useSync.getState()).toMatchObject({ status: 'off', lastAt: 0 });
    const stopAgain = startSync();
    await syncNow();
    const puts = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PUT');
    expect(JSON.parse(String(puts[0][1]?.body)).baseRev).toBe(0);
    stopAgain();
  });

  it('recibe una corrección remota cuando los dos dispositivos tienen el mismo número de países', async () => {
    const { startSync, syncNow, useSync } = await import('@/lib/syncEngine');
    const { useLibrary } = await import('@/stores/library');
    useLibrary.getState().setArtistCountry('test', '');
    vi.mocked(fetch).mockImplementation(async () => response({ rev: 1, data: { ...EMPTY_LIBRARY, artistCountry: { test: 'ES' } } }));
    const stop = startSync();
    await syncNow();
    expect(useLibrary.getState().artistCountry).toEqual({ test: 'ES' });
    expect(useSync.getState().status).toBe('ok');
    expect(vi.mocked(fetch).mock.calls.some(([, options]) => options?.method === 'PUT')).toBe(false);
    stop();
  });

  it('publica error cuando se agotan las escrituras por conflictos', async () => {
    const { startSync, syncNow, useSync } = await import('@/lib/syncEngine');
    const { useLibrary } = await import('@/stores/library');
    useLibrary.getState().setArtistCountry('test', 'ES');
    vi.mocked(fetch).mockImplementation(async (_url, options) => options?.method === 'PUT'
      ? response({ code: 'CONFLICT', error: 'Conflicto de prueba', current: { rev: 1, data: EMPTY_LIBRARY } }, 409)
      : response({ rev: 0, data: null }));
    const stop = startSync();
    await syncNow();
    expect(useSync.getState()).toMatchObject({ status: 'error', lastAt: 0, error: 'Conflicto de prueba' });
    stop();
  });
});
