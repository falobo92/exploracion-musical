import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../../server/handler';
import { resetAuthCache, createSessionToken, SESSION_COOKIE } from '../../server/auth';
import { memoryKv, setKvForTests, type Kv } from '../../server/store';
import { LinkCalls } from '../../src/main/linkCalls';
import { RelayAgent, relayLogin, relayUrl } from '../../src/main/relay';
import { INITIAL_CREDENTIAL } from '@shared/access';
import { pbkdf2Sync } from 'node:crypto';

const { LinkClient } = await import('@/platform/linkClient');
const { relaySend, relayHello } = await import('@/platform/relaySend');

const WEB = 'http://localhost:4000';
const USER = 'prueba';
const PASSWORD = 'una-clave-inventada';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** El servidor web de verdad, con un almacén en memoria que se presenta como persistente. */
function storage(own = true): Kv {
  const base = memoryKv();
  const store = new Proxy(base, { get: (target, key) => (key === 'persistent' ? true : typeof Reflect.get(target, key) === 'function' ? (Reflect.get(target, key) as () => unknown).bind(target) : Reflect.get(target, key)) }) as Kv;
  if (own) {
    const hash = pbkdf2Sync(`${USER}\n${PASSWORD}`, 'sal', 1000, 32, 'sha256').toString('base64url');
    void store.set('atlas:auth:credential', { ...INITIAL_CREDENTIAL, user: USER, salt: 'sal', iterations: 1000, hash, changedAt: Date.now() });
  }
  return store;
}
const server = ((input: string | URL, init?: RequestInit) => handle(new Request(new URL(String(input), WEB), init), { ip: '1.1.1.1' })) as typeof fetch;

let agents: RelayAgent[] = [];
let cookie = '';
beforeEach(async () => {
  resetAuthCache();
  setKvForTests(storage());
  cookie = `${SESSION_COOKIE}=${(await createSessionToken(USER)).token}`;
  // El navegador: misma web, con la cookie de tu sesión.
  vi.stubGlobal('fetch', (input: string, init: RequestInit = {}) => server(input, { ...init, headers: { ...(init.headers as Record<string, string>), cookie } }));
});
afterEach(() => {
  agents.forEach((a) => a.stop());
  agents = [];
  setKvForTests(null);
  vi.unstubAllGlobals();
});

type Call = ConstructorParameters<typeof LinkCalls>[0]['call'];
async function computer(call: Call, web: typeof fetch = server) {
  const { token } = await relayLogin(WEB, USER, PASSWORD, 'equipo', server);
  const states: string[] = [];
  const agent = new RelayAgent({ url: WEB, token, calls: new LinkCalls({ call }), onState: (s) => states.push(s), fetch: web, idle: 30 });
  agents.push(agent);
  agent.start();
  await vi.waitFor(() => expect(states).toContain('online'));
  return { token, states, agent };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => server(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-atlas': '1', ...headers }, body: JSON.stringify(body) });

describe('el computador, a través de la web', () => {
  it('contesta lo que pide el teléfono, errores incluidos', async () => {
    expect(await relayHello()).toEqual({ paired: false, online: false });
    const call = vi.fn<Call>(async (channel, args) => {
      if (channel === 'ytm.radio') throw new Error('[NOT_FOUND] No está');
      return { channel, args };
    });
    await computer(call);
    expect(await relayHello()).toEqual({ paired: true, online: true, name: 'equipo' });
    const client = new LinkClient(relaySend);
    expect(await client.call('ytm.search', ['chicha', undefined])).toEqual({ channel: 'ytm.search', args: ['chicha'] });
    await expect(client.call('ytm.radio', ['x'])).rejects.toThrow('No está');
  });

  it('la IA llega a medida que se escribe, y se puede detener', async () => {
    let stopped: unknown;
    await computer(async (channel, args, onDelta) => {
      if (channel === 'ai.cancel') return void (stopped = args[0]);
      for (const part of ['Los ', 'Jaivas ', '«ñandú»']) {
        onDelta(part);
        await wait(700);
      }
      return { text: 'Los Jaivas «ñandú»' };
    });
    const client = new LinkClient(relaySend);
    const seen: string[] = [];
    expect(await client.run([{ task: 'info' }, 'claude', {}, 'tarea-1'], (t) => seen.push(t))).toEqual({ text: 'Los Jaivas «ñandú»' });
    expect(seen.join('')).toBe('Los Jaivas «ñandú»');
    expect(seen.length).toBeGreaterThan(1);
    await client.call('ai.cancel', ['tarea-2']);
    expect(stopped).toMatch(/^link-/);
  });

  it('una respuesta enorme llega entera aunque un envío se repita y la lectura se corte', async () => {
    const big = Array.from({ length: 60_000 }, (_, i) => `canción ${i}`);
    let repeated = false;
    // El primer trozo grande llega, pero su confirmación se pierde: el computador lo manda otra vez.
    const flaky = (async (input: string, init: RequestInit) => {
      const res = await server(input, init);
      if (!repeated && input.endsWith('/reply') && String(init.body).length > 300_000) {
        repeated = true;
        throw new TypeError('fetch failed');
      }
      return res;
    }) as typeof fetch;
    await computer(async () => big, flaky);
    // Y al navegador se le corta la conexión tras la primera línea de cada lectura.
    const browser = globalThis.fetch;
    let cuts = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const res = await browser(input, init);
      if (!/call|more/.test(input) || cuts >= 2) return res;
      cuts++;
      const reader = res.body!.getReader();
      const { value } = await reader.read();
      void reader.cancel();
      return new Response(new Blob([value!]).stream(), { status: 200 });
    });
    expect(await new LinkClient(relaySend).call('ytm.search', ['x'])).toEqual(big);
    expect(repeated).toBe(true);
    expect(cuts).toBe(2);
  }, 15_000);

  it('con el computador apagado lo dice al instante, sin dejar pedidos pendientes', async () => {
    const { agent } = await computer(async () => 1);
    agent.stop();
    await kvRelayGone();
    await expect(new LinkClient(relaySend).call('ytm.search', ['x'])).rejects.toThrow(/no contesta/);
  });
  // Lo que en la vida real hace el paso del tiempo: deja de constar como presente.
  const kvRelayGone = async () => {
    const later = Date.now() + 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
  };
  afterEach(() => void vi.restoreAllMocks());
});

describe('quién puede usar el puente', () => {
  it('con la contraseña inicial, o sin base de datos, ningún computador se une', async () => {
    setKvForTests(memoryKv());
    expect((await post('/api/relay/desk/login', { user: USER, password: PASSWORD })).status).toBe(409);
    const store = storage(false);
    setKvForTests(store);
    const hash = pbkdf2Sync(`${USER}\n${PASSWORD}`, INITIAL_CREDENTIAL.salt, INITIAL_CREDENTIAL.iterations, 32, 'sha256').toString('base64url');
    const before = INITIAL_CREDENTIAL.hash;
    INITIAL_CREDENTIAL.hash = hash;
    try {
      const res = await post('/api/relay/desk/login', { user: USER, password: PASSWORD });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toMatch(/cambia la contraseña/);
    } finally {
      INITIAL_CREDENTIAL.hash = before;
    }
  });

  it('sin sesión no se pide nada, y solo se atiende lo de la lista', async () => {
    const call = vi.fn<Call>(async () => 1);
    await computer(call);
    expect((await post('/api/relay/call', { channel: 'ytm.search', args: [] })).status).toBe(401);
    expect((await server('/api/relay/hello')).status).toBe(401);
    for (const channel of ['system.openExternal', 'ai.saveKey', 'accounts.logout', 'link.joinWeb', '__proto__']) {
      expect((await post('/api/relay/call', { channel, args: [] }, { cookie })).status).toBe(400);
    }
    // Ni siquiera si el servidor lo dejara pasar: el computador vuelve a mirar.
    expect(call).not.toHaveBeenCalled();
    // Otra página no puede usar tu sesión.
    expect((await post('/api/relay/call', { channel: 'ytm.search', args: [] }, { cookie, origin: 'https://otra.example' })).status).toBe(403);
  });

  it('el token solo sirve mientras ese computador sea el tuyo', async () => {
    const wrong = await post('/api/relay/desk/wait', {}, { authorization: `Bearer ${'a'.repeat(43)}` });
    expect(wrong.status).toBe(401);
    const first = await computer(async () => 'primero');
    const second = await computer(async () => 'segundo');
    await vi.waitFor(() => expect(first.states.at(-1)).toBe('rejected'));
    expect(await new LinkClient(relaySend).call('ytm.search', ['x'])).toBe('segundo');
    // Al cambiar la contraseña, el computador tiene que volver a entrar.
    const changed = await post('/api/password', { current: PASSWORD, next: 'otra-clave-inventada' }, { cookie });
    expect(changed.status).toBe(200);
    await vi.waitFor(() => expect(second.states.at(-1)).toBe('rejected'), { timeout: 4000 });
  });

  it('la contraseña solo viaja cifrada', () => {
    expect(relayUrl('atlas.example/')).toBe('https://atlas.example');
    expect(relayUrl('http://localhost:3000/x')).toBe('http://localhost:3000');
    expect(() => relayUrl('http://atlas.example')).toThrow(/https/);
    expect(() => relayUrl('ftp://x')).toThrow();
  });
});
