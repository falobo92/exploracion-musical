import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** La página web con y sin computador, contra un servidor de mentira. */
const env = { online: false, blocked: false, asked: [] as string[], values: {} as Record<string, unknown> };
const BLOCKED = 'YouTube está frenando las búsquedas desde el servidor. Prueba de nuevo en unos minutos.';
const { createWebBridge } = (await import('@/platform/webBridge')) as unknown as { createWebBridge: () => import('@shared/bridge').AtlasBridge };

beforeEach(() => {
  Object.assign(env, { online: false, blocked: false, asked: [], values: {} });
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    if (input.startsWith('/api/relay/hello')) return Response.json({ paired: true, online: env.online, name: 'equipo' });
    if (input === '/api/relay/call') {
      const { channel } = JSON.parse(String(init.body)) as { channel: string };
      env.asked.push(channel);
      const line = `${JSON.stringify({ ok: true, value: env.values[channel] ?? null })}\n`;
      return new Response([{ id: 'x' }, { n: 0, t: line }, { end: 1 }].map((l) => `${JSON.stringify(l)}\n`).join(''));
    }
    if (input.startsWith('/api/yt/search')) return env.blocked ? Response.json({ error: BLOCKED, code: 'UPSTREAM' }, { status: 503 }) : Response.json([{ id: 'servidor' }]);
    if (input.startsWith('/api/ai')) return Response.json({ providers: [] });
    throw new TypeError('sin red');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('la web con tu computador', () => {
  it('sin él, lo suyo se explica y no se le pide nada', async () => {
    const bridge = createWebBridge();
    await bridge.desk!.check();
    await expect(bridge.ytm.myPlaylists()).rejects.toThrow(/computador encendido/);
    expect((await bridge.accounts.get()).youtube.connected).toBe(false);
    env.blocked = true;
    await expect(bridge.ytm.search('x')).rejects.toThrow(/frenando/);
    expect(env.asked).toEqual([]);
  });

  it('con él, suma sus cuentas y sus IA', async () => {
    env.online = true;
    env.values = {
      'ytm.myPlaylists': [{ id: 'lista' }],
      'ai.status': { providers: [{ id: 'claude', label: 'Claude', installed: true, signedIn: true }] },
      'ai.run': { text: 'hola' },
    };
    const bridge = createWebBridge();
    await bridge.desk!.check();
    expect(await bridge.ytm.myPlaylists()).toEqual([{ id: 'lista' }]);
    expect((await bridge.ai.status()).providers.map((p) => p.id)).toContain('claude');
    expect(await bridge.ai.run({ task: 'info' } as never, 'claude' as never)).toEqual({ text: 'hola' });
    expect(env.asked).toEqual(['ytm.myPlaylists', 'ai.status', 'ai.run']);
  });

  it('si YouTube frena al servidor, busca el computador', async () => {
    env.online = true;
    env.values = { 'ytm.search': [{ id: 'computador' }] };
    const bridge = createWebBridge();
    await bridge.desk!.check();
    expect(await bridge.ytm.search('x')).toEqual([{ id: 'servidor' }]);
    env.blocked = true;
    expect(await bridge.ytm.search('x')).toEqual([{ id: 'computador' }]);
    expect(env.asked).toEqual(['ytm.search']);
  });
});
