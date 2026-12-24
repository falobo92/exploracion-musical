import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLinkChannel, lineReader, type LinkLine } from '@shared/link';
import { LINK_COOKIE, LinkServer, type LinkOptions } from '../../src/main/link';
import { checkLogin, newLogin, readLogin } from '../../src/main/linkLogin';
import { serve, serveProblem, tailnet, type Exec } from '../../src/main/tailscale';

const HOST = 'mi-equipo.red.ts.net';
const open: LinkServer[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.stop()));
  vi.useRealTimers();
});

type Stored = ReturnType<LinkOptions['store']['load']>;
async function start(call: LinkOptions['call'] = async () => null, login?: LinkOptions['login']) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-link-'));
  const uiDir = join(root, 'ui');
  mkdirSync(join(uiDir, 'assets'), { recursive: true });
  writeFileSync(join(uiDir, 'index.html'), '<html><head><title>Atlas</title></head></html>');
  writeFileSync(join(uiDir, 'assets', 'a.js'), 'ok');
  writeFileSync(join(root, 'secreto.txt'), 'no');
  let saved: Stored = [];
  const server = new LinkServer({ store: { load: () => saved, save: (d) => (saved = structuredClone(d)) }, uiDir, hosts: () => [HOST], call, login, port: 0 });
  open.push(server);
  const port = await server.start();
  const ask = (path: string, options: { method?: string; headers?: Record<string, string>; body?: unknown; onChunk?: (text: string, abort: () => void) => void } = {}) =>
    new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', path, method: options.method ?? (options.body === undefined ? 'GET' : 'POST'), headers: { host: HOST, 'x-atlas': '1', ...options.headers } }, (res) => {
        let text = '';
        res.on('data', (c: Buffer) => {
          text += c.toString();
          options.onChunk?.(c.toString(), () => req.destroy());
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
        res.on('error', () => resolve({ status: -1, headers: {}, text }));
      });
      req.on('error', (e) => (options.onChunk ? resolve({ status: -1, headers: {}, text: '' }) : reject(e)));
      if (options.body !== undefined) req.write(JSON.stringify(options.body));
      req.end();
    });
  const pair = async () => {
    const { code } = server.pair(`https://${HOST}`);
    const res = await ask('/link/pair', { headers: { 'x-atlas-app': '1' }, body: { code, name: 'iPhone' } });
    return (JSON.parse(res.text) as { token: string }).token;
  };
  return { server, ask, pair, uiDir, saved: () => saved };
}
const lines = (text: string) => {
  const out: LinkLine[] = [];
  const reader = lineReader((l) => out.push(l));
  reader.push(text);
  reader.end();
  return out;
};
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe('enlace con el teléfono: usuario y contraseña', () => {
  const enter = (password: string, user = 'ana') => ({ body: { user, password, name: 'iPhone (Safari)' } });
  const cookieOf = (res: { headers: Record<string, unknown> }) => String((res.headers['set-cookie'] as string[])[0]).split(';')[0];

  it('entra con los suyos, sin importar mayúsculas del usuario, y recibe una cookie como con el código', async () => {
    const mine = await newLogin(' Ana ', 'clave-de-prueba');
    expect(JSON.stringify(mine)).not.toContain('clave-de-prueba');
    const { ask, server } = await start(undefined, (u, p) => checkLogin(mine, u, p));
    expect((await ask('/link/login', enter('otra-clave'))).status).toBe(401);
    expect((await ask('/link/login', enter('clave-de-prueba', 'eva'))).status).toBe(401);
    const ok = await ask('/link/login', enter('clave-de-prueba', 'ANA'));
    expect(ok.text).toBe('{"ok":true}');
    expect((await ask('/link/hello', { headers: { cookie: cookieOf(ok) } })).status).toBe(200);
    // Al cambiar la contraseña, nadie sigue dentro.
    server.revokeAll();
    expect((await ask('/link/hello', { headers: { cookie: cookieOf(ok) } })).status).toBe(401);
  });

  it('seis intentos malos, aunque lleguen juntos, cierran esa puerta 15 minutos y no echan a los emparejados', async () => {
    const login = vi.fn(async (_u: string, p: string) => p === 'buena');
    const { ask, pair } = await start(undefined, login);
    const token = await pair();
    const tries = await Promise.all(Array.from({ length: 12 }, () => ask('/link/login', enter('mala'))));
    expect(tries.map((r) => r.status).sort()).toEqual([...Array(6).fill(401), ...Array(6).fill(429)]);
    expect(login).toHaveBeenCalledTimes(6);
    expect((await ask('/link/login', enter('buena'))).status).toBe(429);
    expect((await ask('/link/hello', { headers: auth(token) })).status).toBe(200);
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000, toFake: ['Date'] });
    expect((await ask('/link/login', enter('buena'))).status).toBe(200);
  });

  it('el teléfono no puede cambiar la contraseña, y un archivo dañado vuelve a la inicial', async () => {
    expect(isLinkChannel('link.setLogin')).toBe(false);
    expect(readLogin({ user: 'ana', salt: 'x' })).toBeUndefined();
    expect(readLogin(undefined)).toBeUndefined();
    expect(await checkLogin(undefined, 'ana', 'clave-de-prueba')).toBe(false);
  });
});

describe('enlace con el teléfono: quién entra', () => {
  it('sin emparejar no se puede llamar a nada', async () => {
    const call = vi.fn(async () => 'x');
    const { ask } = await start(call);
    expect((await ask('/link/hello')).status).toBe(401);
    expect((await ask('/link/call', { body: { channel: 'ytm.search', args: ['cueca'] } })).status).toBe(401);
    expect((await ask('/link/call', { headers: auth('x'.repeat(43)), body: { channel: 'ytm.search', args: [] } })).status).toBe(401);
    expect(call).not.toHaveBeenCalled();
  });

  it('el código sirve una sola vez y del token solo se guarda la huella', async () => {
    const { server, ask, saved } = await start(async () => 7);
    const { code, url } = server.pair(`https://${HOST}`);
    expect(url).toBe(`https://${HOST}/#emparejar=${code.replace('-', '')}`);
    const first = await ask('/link/pair', { headers: { 'x-atlas-app': '1' }, body: { code: code.toLowerCase(), name: 'iPhone\n de prueba' } });
    const { token } = JSON.parse(first.text) as { token: string };
    expect(token.length).toBeGreaterThan(40);
    expect(JSON.stringify(saved())).not.toContain(token);
    expect(saved()[0].name).toBe('iPhone de prueba');
    expect(JSON.stringify(server.devices)).not.toContain(saved()[0].hash);
    expect((await ask('/link/pair', { body: { code } })).status).toBe(410);
    const res = await ask('/link/call', { headers: auth(token), body: { channel: 'ytm.search', args: ['cueca'] } });
    expect(lines(res.text)).toEqual([{ ok: true, value: 7 }]);
  });

  it('el navegador recibe una cookie que ningún script lee, y nunca el token', async () => {
    const { server, ask } = await start();
    const res = await ask('/link/pair', { body: { code: server.pair(`https://${HOST}`).code } });
    expect(res.text).toBe('{"ok":true}');
    const cookie = String((res.headers['set-cookie'] as string[])[0]);
    expect(cookie).toMatch(/Secure; HttpOnly; SameSite=Strict/);
    const hello = await ask('/link/hello', { headers: { cookie: cookie.split(';')[0] } });
    expect(hello.status).toBe(200);
    expect(cookie.startsWith(`${LINK_COOKIE}=`)).toBe(true);
  });

  it('cinco códigos malos lo anulan, y caduca a los tres minutos', async () => {
    const { server, ask } = await start();
    const { code } = server.pair(`https://${HOST}`);
    for (let i = 0; i < 5; i++) expect((await ask('/link/pair', { body: { code: 'AAAAAAAA' } })).status).toBe(401);
    expect((await ask('/link/pair', { body: { code } })).status).toBe(410);
    const late = server.pair(`https://${HOST}`);
    vi.useFakeTimers({ now: Date.now() + 4 * 60_000, toFake: ['Date'] });
    expect((await ask('/link/pair', { body: { code: late.code } })).status).toBe(410);
  });

  it('rechaza otra dirección, otro origen y peticiones que podría mandar una página ajena', async () => {
    const { ask, pair } = await start();
    const token = await pair();
    expect((await ask('/link/hello', { headers: { ...auth(token), host: 'malo.example' } })).status).toBe(421);
    expect((await ask('/', { headers: { host: '127.0.0.1' } })).status).toBe(421);
    for (const origin of ['https://malo.example', 'null']) {
      expect((await ask('/link/call', { headers: { ...auth(token), origin }, body: { channel: 'ytm.search', args: [] } })).status).toBe(403);
    }
    expect((await ask('/link/call', { headers: { ...auth(token), 'x-atlas': '' }, body: { channel: 'ytm.search', args: [] } })).status).toBe(403);
    expect((await ask('/link/call', { headers: { ...auth(token), origin: `https://${HOST}:8443` }, body: { channel: 'ytm.search', args: [] } })).status).toBe(200);
  });

  it('quitar el teléfono lo deja fuera al momento', async () => {
    const { server, ask, pair } = await start();
    const token = await pair();
    server.revoke(server.devices[0].id);
    expect((await ask('/link/hello', { headers: auth(token) })).status).toBe(401);
  });

  it('muchos intentos seguidos cierran la puerta un minuto sin echar a los teléfonos ya emparejados', async () => {
    const { ask, pair } = await start();
    const token = await pair();
    for (let i = 0; i < 20; i++) await ask('/link/hello', { headers: auth(`${'y'.repeat(41)}${i}`) });
    expect((await ask('/link/hello', { headers: auth('z'.repeat(43)) })).status).toBe(429);
    // Un teléfono ya emparejado sigue funcionando durante el bloqueo.
    expect((await ask('/link/hello', { headers: auth(token) })).status).toBe(200);
  });

  it('rechaza origen HTTP plano en /link/call', async () => {
    const { ask, pair } = await start();
    const token = await pair();
    expect((await ask('/link/call', { headers: { ...auth(token), origin: `http://${HOST}` }, body: { channel: 'ytm.search', args: [] } })).status).toBe(403);
  });
});

describe('enlace con el teléfono: qué se puede pedir', () => {
  it('nada que cambie cuentas, claves, programas o el reproductor del computador', async () => {
    const call = vi.fn(async () => null);
    const { ask, pair } = await start(call);
    const token = await pair();
    for (const channel of ['accounts.logout', 'accounts.login', 'accounts.spotifyCookie', 'ai.login', 'ai.saveKey', 'ai.removeKey', 'system.reset', 'system.openExternal', 'system.updateInstall', 'spotify.open', 'player.load', 'link.pair', '__proto__', 'constructor']) {
      expect(isLinkChannel(channel)).toBe(false);
      expect((await ask('/link/call', { headers: auth(token), body: { channel, args: [] } })).status).toBe(400);
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('un fallo llega con su mensaje', async () => {
    const { ask, pair } = await start(async () => Promise.reject(new Error('[NETWORK] Sin conexión')));
    const token = await pair();
    const res = await ask('/link/call', { headers: auth(token), body: { channel: 'ytm.radio', args: ['x'] } });
    expect(lines(res.text)).toEqual([{ ok: false, message: '[NETWORK] Sin conexión' }]);
  });

  it('un cuerpo enorme se rechaza', async () => {
    const { ask, pair } = await start();
    const token = await pair();
    const big = await ask('/link/call', { headers: auth(token), body: { channel: 'ytm.search', args: ['x'.repeat(600_000)] } });
    expect(big.status).toBe(413);
    const sync = await ask('/link/call?c=library.sync', { headers: auth(token), body: { channel: 'library.sync', args: ['x'.repeat(600_000)] } });
    expect(sync.status).toBe(200);
  });

  it('la respuesta de la IA sigue aunque se corte, y al volver llega entera sin pedirla otra vez', async () => {
    let emit!: (text: string) => void;
    let finish!: (value: unknown) => void;
    const call = vi.fn((channel: string, _args: unknown[], onDelta: (t: string) => void) => {
      if (channel !== 'ai.run') return Promise.resolve(null);
      emit = onDelta;
      return new Promise((resolve) => (finish = resolve));
    });
    const { ask, pair } = await start(call as LinkOptions['call']);
    const token = await pair();
    const body = { channel: 'ai.run', args: [{ task: 'picks' }, 'claude', {}, 'tarea-1'] };
    const cut = ask('/link/call', { headers: auth(token), body, onChunk: (_t, abort) => abort() });
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    emit('hola ');
    await cut;
    const again = ask('/link/call', { headers: auth(token), body });
    await new Promise((r) => setTimeout(r, 60));
    emit('mundo');
    finish({ text: 'hola mundo' });
    expect(lines((await again).text)).toEqual([{ delta: 'hola ' }, { delta: 'mundo' }, { ok: true, value: { text: 'hola mundo' } }]);
    expect(call).toHaveBeenCalledTimes(1);
    // El identificador del teléfono no es el que se usa dentro: no puede tocar tareas de la ventana.
    expect(call.mock.calls[0][1][3]).toMatch(/^link-/);
  });

  it('cancelar detiene su tarea', async () => {
    const call = vi.fn((channel: string) => (channel === 'ai.run' ? new Promise(() => undefined) : Promise.resolve(null)));
    const { ask, pair } = await start(call as LinkOptions['call']);
    const token = await pair();
    void ask('/link/call', { headers: auth(token), body: { channel: 'ai.run', args: [{}, 'claude', {}, 'tarea-2'] }, onChunk: () => undefined });
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    await ask('/link/call', { headers: auth(token), body: { channel: 'ai.cancel', args: ['tarea-2'] } });
    const cancels = call.mock.calls.filter(([c]) => c === 'ai.cancel') as unknown as Array<[string, string[]]>;
    expect(new Set(cancels.map(([, a]) => a[0]))).toEqual(new Set([(call.mock.calls[0] as unknown as [string, unknown[]])[1][3]]));
  });
});

describe('enlace con el teléfono: la interfaz', () => {
  it('sirve la app marcada y no deja salir de su carpeta', async () => {
    const { ask } = await start();
    expect((await ask('/')).text).toContain('name="atlas-link"');
    expect((await ask('/assets/a.js')).headers['cache-control']).toContain('immutable');
    for (const path of ['/../secreto.txt', '/%2e%2e/secreto.txt', '/assets/..%2f..%2f..%2fsecreto.txt', '/..%5csecreto.txt']) {
      const res = await ask(path);
      expect(res.text).not.toBe('no');
      expect(res.status).toBe(404);
    }
    expect((await ask('/%zz')).status).toBe(400);
  });

  it('sin la página armada (en desarrollo) lo dice en vez de fallar sin más', async () => {
    const { ask, uiDir } = await start();
    rmSync(join(uiDir, 'index.html'));
    const res = await ask('/');
    expect(res.status).toBe(503);
    expect(res.text).toContain('app instalada');
  });
});

describe('Tailscale', () => {
  const says = (out: Record<string, { code?: number | string; stdout?: string; stderr?: string }>): Exec => async (args) => ({ code: 0, stdout: '', stderr: '', ...out[args[0]] });
  const running = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'Mi-Equipo.red.ts.net.' } });

  it('dice qué falta', async () => {
    expect((await tailnet(says({ status: { code: 'ENOENT' } }))).state).toBe('missing');
    expect((await tailnet(says({ status: { code: 1, stderr: 'failed to connect' } }))).state).toBe('stopped');
    expect((await tailnet(says({ status: { stdout: '{"BackendState":"NeedsLogin"}' } }))).state).toBe('signedOut');
    expect(await tailnet(says({ status: { stdout: running } }))).toEqual({ state: 'ready', host: HOST });
  });

  it('entiende los rechazos al publicar', async () => {
    expect((await serve(1, says({ status: { stdout: running }, serve: { code: 1, stderr: "Access denied: serve config denied\nUse 'sudo tailscale serve'" } }))).state).toBe('needsPermission');
    const enable = await serve(1, says({ status: { stdout: running }, serve: { code: 1, stdout: 'Serve is not enabled on your tailnet.\nTo enable, visit:\n  https://login.tailscale.com/f/serve?node=abc' } }));
    expect(enable).toMatchObject({ state: 'needsHttps', approveUrl: 'https://login.tailscale.com/f/serve?node=abc' });
    expect(serveProblem('algo raro').state).toBe('error');
  });

  it('nunca publica en internet', async () => {
    const run = vi.fn(says({ status: { stdout: running } }));
    await serve(47821, run);
    const used = run.mock.calls.map(([args]) => args.join(' '));
    expect(used).toContain('serve --bg --https=8443 http://127.0.0.1:47821');
    expect(used.join(' ')).not.toContain('funnel');
  });
});
