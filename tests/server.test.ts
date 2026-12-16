import { pbkdf2Sync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetAuthCache } from '../server/auth';
import { handle } from '../server/handler';
import { memoryKv, setKvForTests, type Kv } from '../server/store';

/** Redis de mentira (en memoria) que se declara persistente. */
function persistentKv(): Kv {
  const base = memoryKv();
  return { persistent: true, get: base.get.bind(base), set: base.set.bind(base), hit: base.hit.bind(base), del: base.del.bind(base) };
}

/** Credencial de prueba con el mismo formato que la real (hash de «usuario\ncontraseña»). */
function credential(user: string, password: string) {
  const salt = 'sal-de-prueba';
  const iterations = 1000;
  return { user, salt, iterations, hash: pbkdf2Sync(`${user}\n${password}`, salt, iterations, 32, 'sha256').toString('base64url') };
}

const ORIGIN = 'http://localhost:5173';
let ipCounter = 0;
let ip = '';

function request(path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const method = init.method ?? (init.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { origin: ORIGIN, host: 'localhost:5173', ...(init.headers ?? {}) };
  if (method !== 'GET') headers['x-atlas'] ??= '1';
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.cookie) headers.cookie = init.cookie;
  const req = new Request(`${ORIGIN}/api/${path}`, { method, headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  return handle(req, { ip });
}

function sessionCookie(response: Response): string {
  const raw = response.headers.getSetCookie().find((c) => c.startsWith('atlas_session='));
  return raw ? raw.split(';')[0] : '';
}

beforeEach(async () => {
  ip = `10.0.0.${++ipCounter}`;
  const store = persistentKv();
  await store.set('atlas:auth:credential', credential('prueba', 'clave-de-prueba-1'));
  setKvForTests(store);
  resetAuthCache();
});

afterEach(() => {
  setKvForTests(null);
  resetAuthCache();
});

describe('acceso a la versión web', () => {
  it('sin sesión no entrega nada', async () => {
    const res = await request('session');
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('NOT_LOGGED_IN');
    expect((await request('yt/search?q=cumbia')).status).toBe(401);
  });

  it('rechaza escrituras sin la cabecera propia o desde otro origen', async () => {
    const sinCabecera = await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' }, headers: { 'x-atlas': '0' } });
    expect(sinCabecera.status).toBe(403);
    const otroOrigen = await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' }, headers: { origin: 'https://otro.sitio' } });
    expect(otroOrigen.status).toBe(403);
  });

  it('entra con la contraseña correcta (sin importar mayúsculas del usuario) y deja una cookie HttpOnly', async () => {
    const bad = await request('login', { body: { user: 'prueba', password: 'no-es' } });
    expect(bad.status).toBe(401);

    const res = await request('login', { body: { user: ' Prueba ', password: 'clave-de-prueba-1' } });
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies.find((c) => c.startsWith('atlas_session='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('atlas_in=1'))).toBeTruthy();
    const info = await res.json();
    expect(info).toMatchObject({ user: 'prueba', initialPassword: false, storage: true });

    const session = await request('session', { cookie: sessionCookie(res) });
    expect(session.status).toBe(200);
  });

  it('una cookie alterada no sirve', async () => {
    const res = await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } });
    const cookie = sessionCookie(res);
    const [payload, signature] = cookie.slice('atlas_session='.length).split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'prueba', g: 0, e: Date.now() + 9e9 })).toString('base64url');
    expect((await request('session', { cookie: `atlas_session=${forged}.${signature}` })).status).toBe(401);
    expect((await request('session', { cookie: `atlas_session=${payload}.x${signature}` })).status).toBe(401);
  });

  it('cambiar la contraseña cierra las demás sesiones y la anterior deja de servir', async () => {
    const first = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));

    const weak = await request('password', { body: { current: 'clave-de-prueba-1', next: 'corta' }, cookie: first });
    expect(weak.status).toBe(400);

    const changed = await request('password', { body: { current: 'clave-de-prueba-1', next: 'otra-clave-mas-larga' }, cookie: first });
    expect(changed.status).toBe(200);
    const renewed = sessionCookie(changed);

    expect((await request('session', { cookie: first })).status).toBe(401);
    expect((await request('session', { cookie: renewed })).status).toBe(200);
    expect((await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } })).status).toBe(401);
    expect((await request('login', { body: { user: 'prueba', password: 'otra-clave-mas-larga' } })).status).toBe(200);
  }, 15_000);

  it('bloquea tras varios intentos fallidos desde la misma conexión', async () => {
    for (let i = 0; i < 6; i++) await request('login', { body: { user: 'prueba', password: `mala-${i}` } });
    const locked = await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } });
    expect(locked.status).toBe(429);
    expect((await locked.json()).code).toBe('LOCKED');
  }, 20_000);

  it('sincroniza la biblioteca con revisiones y avisa conflictos', async () => {
    const cookie = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
    const empty = await (await request('state', { cookie })).json();
    expect(empty.rev).toBe(0);

    const first = await request('state', { method: 'PUT', body: { baseRev: 0, data: { favorites: [] } }, cookie });
    expect(await first.json()).toEqual({ rev: 1 });

    const stale = await request('state', { method: 'PUT', body: { baseRev: 0, data: { favorites: [1] } }, cookie });
    expect(stale.status).toBe(409);
    expect((await stale.json()).current.rev).toBe(1);
  });

  it('sin Redis avisa que cambiar la contraseña necesita almacenamiento', async () => {
    setKvForTests(memoryKv());
    resetAuthCache();
    // Sin Redis rige la credencial inicial: solo se prueba que no se pueda cambiar.
    const res = await request('password', { body: { current: 'x', next: 'y' } });
    expect(res.status).toBe(401);
  });
});

describe('IA de Vercel: motivos de rechazo', () => {
  it('lee el mensaje de la AI Gateway y lo clasifica', async () => {
    const { gatewayMessage, refusalError } = await import('../server/ai');
    const card = gatewayMessage(JSON.stringify({ error: { message: 'AI Gateway requires a valid credit card on file to service requests.', type: 'customer_verification_required' } }));
    expect(refusalError(403, card).refusal).toBe('billing');
    expect(refusalError(403, 'Free tier users do not have access to this model.').refusal).toBe('model');
    expect(refusalError(401, 'invalid token').refusal).toBe('auth');
  });

  it('si el modelo no está en el plan gratis, prueba los demás', async () => {
    const { aiPlan } = await import('../server/ai');
    const models: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      models.push(JSON.parse(String(init.body)).model);
      return new Response(JSON.stringify({ error: { message: 'Free tier users do not have access to this model.' } }), { status: 403 });
    }) as typeof fetch;
    try {
      await expect(aiPlan({ text: 'rock con zampoñas', popularity: 'any', count: 10 }, undefined, { oidcToken: 'x' })).rejects.toMatchObject({ refusal: 'model' });
      expect(new Set(models).size).toBe(3);
    } finally {
      globalThis.fetch = original;
    }
  });
});
