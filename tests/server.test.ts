import { pbkdf2Sync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAuthCache } from '../server/auth';
import { handle } from '../server/handler';
import { memoryKv, setKvForTests, type Kv } from '../server/store';
import { INITIAL_CREDENTIAL, INITIAL_SINCE } from '../src/shared/access';
import { parsePicks } from '../src/shared/aiTasks';

/** Redis de mentira (en memoria) que se declara persistente. */
function persistentKv(): Kv {
  const base = memoryKv();
  return { persistent: true, get: base.get.bind(base), set: base.set.bind(base), hit: base.hit.bind(base), del: base.del.bind(base), writeRevision: base.writeRevision.bind(base), rotateCredential: base.rotateCredential.bind(base), reserveLogin: base.reserveLogin.bind(base), completeLogin: base.completeLogin.bind(base) };
}

/** Credencial de prueba con el mismo formato que la real (hash de «usuario\ncontraseña»). */
function credential(user: string, password: string) {
  const salt = 'sal-de-prueba';
  const iterations = 1000;
  return { user, salt, iterations, changedAt: Date.now(), hash: pbkdf2Sync(`${user}\n${password}`, salt, iterations, 32, 'sha256').toString('base64url') };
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
  it('la contraseña inicial reemplaza a una guardada antes de pedirla, y cede ante la que elijas después', async () => {
    const before = { ...INITIAL_CREDENTIAL };
    Object.assign(INITIAL_CREDENTIAL, credential('prueba', 'inicial-inventada'));
    try {
      const enter = async (password: string) => (await request('login', { body: { user: 'Prueba ', password } })).status;
      const store = persistentKv();
      setKvForTests(store);
      await store.set('atlas:auth:credential', { ...credential('otra', 'clave-antigua'), changedAt: INITIAL_SINCE - 1 });
      expect(await enter('inicial-inventada')).toBe(200);
      expect(await enter('clave-antigua')).toBe(401);
      await store.set('atlas:auth:credential', credential('prueba', 'clave-de-prueba-1'));
      expect(await enter('inicial-inventada')).toBe(401);
      expect(await enter('clave-de-prueba-1')).toBe(200);
    } finally {
      Object.assign(INITIAL_CREDENTIAL, before);
    }
  });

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
    const otroProtocolo = await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' }, headers: { origin: 'https://localhost:5173' } });
    expect(otroProtocolo.status).toBe(403);
  });

  it('limita el JSON por bytes y valida tipos de las credenciales antes de comprobar la contraseña', async () => {
    const demasiadoGrande = await request('login', { body: { user: 'prueba', password: 'á'.repeat(3000) } });
    expect(demasiadoGrande.status).toBe(400);
    expect((await demasiadoGrande.json()).code).toBe('BAD_REQUEST');
    expect((await request('login', { body: { user: ['prueba'], password: 'clave-de-prueba-1' } })).status).toBe(400);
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
    expect((await request('session', { cookie: `${cookie}; antigua=%ZZ` })).status).toBe(200);
    expect((await request('session', { cookie: 'atlas_session=%ZZ; atlas_in=1' })).status).toBe(401);
    expect((await request('session', { cookie: `${cookie}.extra` })).status).toBe(401);
  });

  it('comprueba la generación de sesión aunque otra instancia la haya cambiado recientemente', async () => {
    const cookie = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
    expect((await request('session', { cookie })).status).toBe(200);
    const { kv } = await import('../server/store');
    await kv().hit('atlas:auth:generation');
    expect((await request('session', { cookie })).status).toBe(401);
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

  it('reserva el límite antes de verificar cuando coinciden intentos de acceso', async () => {
    const attempts = await Promise.all(Array.from({ length: 7 }, (_, i) => request('login', { body: { user: 'prueba', password: `incorrecta-${i}` } })));
    expect(attempts.filter((response) => response.status === 401)).toHaveLength(6);
    expect(attempts.filter((response) => response.status === 429)).toHaveLength(1);
  });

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

  it('conserva el documento ganador ante dos escrituras simultáneas de la misma revisión', async () => {
    const cookie = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
    const writes = await Promise.all([1, 2].map((id) => request('state', { method: 'PUT', body: { baseRev: 0, data: { favorites: [id] } }, cookie })));
    expect(writes.map((response) => response.status).sort()).toEqual([200, 409]);
    const conflict = await writes.find((response) => response.status === 409)!.json();
    const current = await (await request('state', { cookie })).json();
    expect(current).toEqual(conflict.current);
    expect(current.rev).toBe(1);
    for (const baseRev of [-1, 1.5, Number.MAX_SAFE_INTEGER]) {
      expect((await request('state', { method: 'PUT', body: { baseRev, data: {} }, cookie })).status).toBe(400);
    }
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
    const { aiRun } = await import('../server/ai');
    const models: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      models.push(JSON.parse(String(init.body)).model);
      return new Response(JSON.stringify({ error: { message: 'Free tier users do not have access to this model.' } }), { status: 403 });
    }) as typeof fetch;
    try {
      const job = { task: 'picks' as const, input: { text: 'rock con zampoñas', popularity: 'any' as const, count: 10 } };
      await expect(aiRun(job, undefined, { oidcToken: 'x' })).rejects.toMatchObject({ refusal: 'model' });
      expect(new Set(models).size).toBe(3);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('Gemini con tu clave', () => {
  const MODELS = {
    models: [
      { name: 'models/gemini-9.5-pro', displayName: 'Gemini 9.5 Pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9.5-flash', displayName: 'Gemini 9.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/gemini-9.5-flash-001', displayName: 'Gemini 9.5 Flash 001', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9.5-flash-lite', displayName: 'Gemini 9.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9.0-flash', displayName: 'Gemini 9.0 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9.6-flash-preview-11-2026', displayName: 'Gemini 9.6 Flash Preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9.5-flash-image', displayName: 'Imagen', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-9', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-flash-latest', displayName: 'Alias', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemma-9', displayName: 'Gemma', supportedGenerationMethods: ['generateContent'] },
    ],
  };
  // Respuesta de la tarea «picks»: líneas JSON (datos y luego cada canción).
  const PICKS = [
    { t: 'meta', title: 'Rock andino', interpretation: 'Rock con zampoñas', queries: ['rock andino zampoña'], tags: ['andean rock'], countries: ['BO'], avoid: [] },
    { t: 'pick', artist: 'Banda', title: 'Tema', country: 'BO', year: '1985', why: 'Zampoñas.' },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n');
  const answer = (text: string) => ({
    candidates: [{ content: { parts: [{ text: 'pensando…', thought: true }, { text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 120, thoughtsTokenCount: 30 },
  });
  const picksJob = (text: string) => ({ task: 'picks', input: { text, popularity: 'any', count: 10 } });
  const googleError = (status: number, message: string, reason?: string) =>
    new Response(JSON.stringify({ error: { code: status, message, status: 'X', details: reason ? [{ reason }] : [] } }), { status });

  let original: typeof fetch;
  let calls: Array<{ url: string; body?: Record<string, unknown>; key: string | null }>;
  let respond: (url: string, body?: Record<string, unknown>) => Response;

  beforeEach(async () => {
    original = globalThis.fetch;
    calls = [];
    globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url: String(input), body, key: new Headers(init.headers).get('x-goog-api-key') });
      return respond(String(input), body);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = original;
  });

  async function signedIn(): Promise<string> {
    return sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
  }

  it('ordena los modelos: estable antes que vista previa, Flash, Flash-Lite y luego Pro', async () => {
    const { rankModels, modelChain } = await import('../server/gemini');
    const ranked = rankModels(MODELS.models);
    expect(ranked.map((m) => m.id)).toEqual(['gemini-9.5-flash', 'gemini-9.0-flash', 'gemini-9.5-flash-lite', 'gemini-9.5-pro', 'gemini-9.6-flash-preview-11-2026']);
    expect(modelChain(ranked, 'gemini-9.5-pro')).toEqual(['gemini-9.5-pro', 'gemini-9.5-flash', 'gemini-9.0-flash']);
    // Sin elegir (o si ya no existe), Flash-Lite: es el que más consultas gratis permite.
    expect(modelChain(ranked, 'no-existe')).toEqual(['gemini-9.5-flash-lite', 'gemini-9.5-flash', 'gemini-9.0-flash']);
  });

  it('clasifica los errores de Google', async () => {
    const { classifyGemini } = await import('../server/gemini');
    expect(classifyGemini({ status: 400, message: 'API key not valid. Please pass a valid API key.', reason: 'API_KEY_INVALID' }).kind).toBe('badkey');
    expect(classifyGemini({ status: 429, message: 'Quota exceeded', state: 'RESOURCE_EXHAUSTED' }).kind).toBe('quota');
    expect(classifyGemini({ status: 404, message: 'models/x is not found' }).kind).toBe('gone');
    expect(classifyGemini({ status: 400, message: 'Unknown name "thinkingLevel"' }).kind).toBe('invalid');
    expect(classifyGemini({ status: 503, message: 'The model is overloaded.' }).kind).toBe('busy');
  });

  it('rechaza una clave que Google no acepta y no la guarda', async () => {
    respond = () => googleError(400, 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID');
    const cookie = await signedIn();
    const res = await request('ai/gemini', { cookie, body: { action: 'save', key: 'AIzaClaveFalsaDePrueba0000000000000000' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/no aceptó esa clave/);
    expect((await (await request('ai/gemini', { cookie })).json()).configured).toBe(false);
  });

  it('guarda la clave, nunca la devuelve y explora con respaldo de modelos', async () => {
    const key = 'AIzaClaveBuenaDePrueba1111111111111111';
    let generate = 0;
    respond = (url, body) => {
      if (url.includes('/models?')) return new Response(JSON.stringify(MODELS));
      generate++;
      const config = body?.generationConfig as Record<string, unknown>;
      // Flash-Lite, el predeterminado, se queda sin cuota; el siguiente además rechaza «thinkingConfig».
      if (url.includes('gemini-9.5-flash-lite:')) return googleError(429, 'Quota exceeded');
      if (url.includes('gemini-9.5-flash:')) return config.thinkingConfig ? googleError(400, 'Unknown name "thinkingConfig"') : googleError(429, 'Quota exceeded');
      return new Response(JSON.stringify(answer(PICKS)));
    };
    const cookie = await signedIn();

    const saved = await request('ai/gemini', { cookie, body: { action: 'save', key } });
    const savedText = await saved.text();
    expect(saved.status).toBe(200);
    expect(savedText).not.toContain(key);
    expect(JSON.parse(savedText)).toMatchObject({ configured: true, source: 'settings', hint: key.slice(-4) });

    const status = await (await request('ai/status', { cookie })).json();
    expect(status.gemini.configured).toBe(true);
    expect(status.gemini.models[0].id).toBe('gemini-9.5-flash');

    const res = await request('ai/run', { cookie, body: { provider: 'gemini', job: picksJob('rock con zampoñas'), choice: { effort: 'low' } } });
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(result.model).toBe('gemini-9.0-flash');
    expect(result.usage).toEqual({ input: 900, output: 150 });
    const plan = parsePicks(result.text);
    expect(plan.title).toBe('Rock andino');
    expect(plan.picks[0]).toMatchObject({ artist: 'Banda', countryCode: 'BO' });
    expect(generate).toBe(4);
    expect(calls.filter((c) => c.url.includes(':generateContent')).map((c) => c.url.split('/models/')[1].split(':')[0])).toEqual([
      'gemini-9.5-flash-lite',
      'gemini-9.5-flash',
      'gemini-9.5-flash',
      'gemini-9.0-flash',
    ]);
    expect(calls.every((c) => c.key === key && !c.url.includes(key))).toBe(true);
    const first = calls.find((c) => c.url.includes(':generateContent'))!.body!;
    expect(first.systemInstruction).toBeTruthy();
    expect((first.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({ thinkingLevel: 'low' });

    const removed = await (await request('ai/gemini', { cookie, body: { action: 'remove' } })).json();
    expect(removed.configured).toBe(false);
    const after = await request('ai/run', { cookie, body: { provider: 'gemini', job: picksJob('otra cosa') } });
    expect(after.status).toBe(501);
  });

  it('si se acaba la cuota en todos los modelos lo dice claro', async () => {
    respond = (url) => (url.includes('/models?') ? new Response(JSON.stringify(MODELS)) : googleError(429, 'Quota exceeded'));
    const cookie = await signedIn();
    await request('ai/gemini', { cookie, body: { action: 'save', key: 'AIzaClaveSinCuota22222222222222222222' } });
    const res = await request('ai/run', { cookie, body: { provider: 'gemini', job: picksJob('cumbia sin cuota') } });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/cuota gratis/);
  });

  it('usa thinkingBudget en Gemini 2.5, responseJsonSchema en JSON y soporta streaming SSE en /api/ai/run', async () => {
    const key = 'AIzaClaveStreamDePrueba11111111111111';
    const models25 = { models: [{ name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }] };
    respond = (url) => {
      if (url.includes('/models?')) return new Response(JSON.stringify(models25));
      if (url.includes(':streamGenerateContent')) {
        const sse = [
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"title":"Chicha"' }] } }] })}\n\n`,
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: ',"queries":["chicha peruana"]}' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40 } })}\n\n`,
        ].join('');
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return googleError(500, 'unexpected');
    };
    const cookie = await signedIn();
    await request('ai/gemini', { cookie, body: { action: 'save', key } });
    const res = await request('ai/run', {
      cookie,
      body: { provider: 'gemini', job: picksJob('chicha'), choice: { effort: 'low' }, stream: true },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const bodyText = await res.text();
    expect(bodyText).toContain('"delta":"{\\"title\\":\\"Chicha\\""');
    expect(bodyText).toContain('"result":');
    const streamCall = calls.find((c) => c.url.includes(':streamGenerateContent'))!.body!;
    const genConfig = streamCall.generationConfig as Record<string, unknown>;
    expect(genConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(genConfig.responseMimeType).toBe('application/json');
    expect(genConfig.responseJsonSchema).toBeTruthy();
  });
});

describe('Gemini con clave: modelos para elegir', () => {
  it('Gemini con clave: siempre queda el mejor de cada familia para elegir', async () => {
    const { rankModels } = await import('../server/gemini');
    const { geminiFamily } = await import('../src/shared/aiModels');
    const raw = [
      ...['3.8', '3.5', '3.0', '2.5', '2.0'].flatMap((v) => [`gemini-${v}-flash`, `gemini-${v}-flash-001`]),
      'gemini-3.8-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-pro',
      'gemini-4.0-pro-preview',
    ].map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] }));
    const ids = rankModels(raw).map((m) => m.id);
    expect(ids[0]).toBe('gemini-3.8-flash');
    expect(ids.find((id) => geminiFamily(id) === 'fast')).toBe('gemini-3.8-flash-lite');
    expect(ids.find((id) => geminiFamily(id) === 'best')).toBe('gemini-3.8-pro');
    expect(ids.length).toBeLessThanOrEqual(8);
  });
});

const askJob = { task: 'ask' as const, input: { artist: 'A', title: 'B', question: '¿Cuándo?' } };
const aiCtx = { oidcToken: 'x' };
const aiReply = (content: string, finish = 'stop') => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }));

/** Un proveedor que no responde hasta que se cancela la petición. */
const hang = (init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));

describe('IA web: cancelación, cortes y reintentos', () => {
  afterEach(() => vi.unstubAllGlobals());
  let aiRun: typeof import('../server/ai').aiRun;
  beforeEach(async () => {
    ({ aiRun } = await import('../server/ai'));
  });

  it('cancelar corta la llamada, y quien esperaba la misma respuesta la vuelve a pedir', async () => {
    let calls = 0;
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      signals.push(init.signal!);
      return calls++ ? Promise.resolve(aiReply('ok')) : hang(init);
    });
    const gone = new AbortController();
    const first = aiRun({ ...askJob, input: { ...askJob.input, title: 'cancelada' } }, undefined, aiCtx, false, gone.signal);
    const second = aiRun({ ...askJob, input: { ...askJob.input, title: 'cancelada' } }, undefined, aiCtx);
    await vi.waitFor(() => expect(calls).toBe(1));
    gone.abort();
    await expect(first).rejects.toThrow('cancelada');
    expect(signals[0].aborted).toBe(true);
    expect((await second).text).toBe('ok');
    expect(calls).toBe(2);
  });

  it('un consumidor cancelado deja de esperar una respuesta compartida sin interrumpir al primero', async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetch);
    const job = { ...askJob, input: { ...askJob.input, title: 'cancelar solo la espera' } };
    const first = aiRun(job, undefined, aiCtx);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const gone = new AbortController();
    const second = aiRun(job, undefined, aiCtx, false, gone.signal);
    gone.abort();
    await expect(second).rejects.toThrow('cancelada');
    finish(aiReply('respuesta compartida'));
    expect((await first).text).toBe('respuesta compartida');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('una generación antigua no reemplaza un resultado de caché renovado después', async () => {
    const { cacheKey, cached } = await import('../server/cache');
    const key = cacheKey('race', 'newer-result');
    let finish!: (value: string) => void;
    const old = cached(key, 60, () => new Promise<string>((resolve) => { finish = resolve; }));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(await cached(key, 60, async () => 'nuevo', { fresh: true })).toBe('nuevo');
    finish('antiguo');
    expect(await old).toBe('antiguo');
    expect(await cached(key, 60, async () => 'innecesario')).toBe('nuevo');
  });

  it('oculta la credencial de los mensajes devueltos por el proveedor', async () => {
    const token = 'credencial-de-prueba-que-no-debe-salir';
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message: `Error de autenticación: ${token}` } }), { status: 401 }));
    const job = { ...askJob, input: { ...askJob.input, title: 'mensaje privado' } };
    await expect(aiRun(job, undefined, { oidcToken: token })).rejects.toThrow('[credencial oculta]');
  });

  it('no guarda una respuesta cortada por tope de tokens', async () => {
    const fetch = vi.fn(async () => aiReply('a med', 'length'));
    vi.stubGlobal('fetch', fetch);
    const cut = { ...askJob, input: { ...askJob.input, title: 'cortada' } };
    expect((await aiRun(cut, undefined, aiCtx)).truncated).toBe(true);
    await aiRun(cut, undefined, aiCtx);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('marca y no guarda un flujo SSE sin señal de finalización', async () => {
    const { aiStream } = await import('../server/ai');
    const fetch = vi.fn(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'texto a medias' } }] })}\n\n`));
    vi.stubGlobal('fetch', fetch);
    const job = { ...askJob, input: { ...askJob.input, title: 'flujo incompleto' } };
    expect((await aiStream(job, undefined, aiCtx, () => undefined)).truncated).toBe(true);
    await aiStream(job, undefined, aiCtx, () => undefined);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('no reenvía la petición ante cuota o 5xx; sí si el modelo no admite una opción', async () => {
    const song = { ...askJob, input: { ...askJob.input, title: 'errores' } };
    for (const status of [429, 503]) {
      const fetch = vi.fn(async () => new Response('{"error":"reasoning busy"}', { status }));
      vi.stubGlobal('fetch', fetch);
      await expect(aiRun(song, { effort: 'low' }, aiCtx)).rejects.toThrow(String(status));
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{"error":"reasoning_effort is not supported"}', { status: 400 })).mockResolvedValueOnce(aiReply('ok'));
    vi.stubGlobal('fetch', fetch);
    expect((await aiRun(song, { effort: 'low' }, aiCtx)).text).toBe('ok');
  });
});

describe('claves de Groq, OpenRouter, Mistral y DeepSeek', () => {
  let original: typeof fetch;
  let calls: Array<{ url: string; auth: string | null; body?: Record<string, unknown> }>;
  let respond: (url: string, body?: Record<string, unknown>) => Response;
  const key = 'gsk_clave_de_prueba_000000000000';
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const models = { data: [{ id: 'whisper-large-v3' }, { id: 'openai/gpt-oss-20b' }, { id: 'openai/gpt-oss-120b' }] };
  const answer = '{"title":"Chicha","picks":[{"artist":"Los Mirlos","title":"Sonido amazónico"}]}';
  const job = { task: 'picks', input: { text: 'chicha', popularity: 'any', count: 10 } };

  beforeEach(() => {
    original = globalThis.fetch;
    calls = [];
    globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url: String(input), body, auth: new Headers(init.headers).get('authorization') });
      return respond(String(input), body);
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = original;
  });
  const signedIn = async () => sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));

  it('rechaza un proveedor desconocido sin redirigir la petición a la IA de Vercel', async () => {
    const cookie = await signedIn();
    const result = await request('ai/run', { cookie, body: { provider: 'desconocido', job, stream: true } });
    expect(result.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('comprueba la clave al guardarla y nunca la devuelve', async () => {
    const cookie = await signedIn();
    respond = () => json({ error: { message: `Invalid API Key ${key}` } }, 401);
    const bad = await request('ai/keys/groq', { cookie, body: { action: 'save', key } });
    expect(bad.status).toBe(400);
    const message = (await bad.json()).error as string;
    expect(message).toMatch(/no aceptó tu clave/);
    expect(message).not.toContain(key);
    respond = () => json(models);
    const saved = await (await request('ai/keys/groq', { cookie, body: { action: 'save', key } })).text();
    expect(saved).not.toContain(key);
    expect(JSON.parse(saved)).toMatchObject({ configured: true, hint: key.slice(-4), models: [{ id: 'openai/gpt-oss-120b', label: 'gpt-oss-120b' }, { id: 'openai/gpt-oss-20b' }] });
    const status = await (await request('ai/status', { cookie })).json();
    expect(status.keys.groq.configured).toBe(true);
    expect(status.keys.deepseek.configured).toBe(false);
    expect((await (await request('ai/keys/groq', { cookie, body: { action: 'remove' } })).json()).configured).toBe(false);
  });

  it('pide canciones por partes y pasa al modelo de reserva si se acaba el cupo', async () => {
    const cookie = await signedIn();
    respond = (url, body) => {
      if (url.endsWith('/models')) return json(models);
      if (body?.model === 'openai/gpt-oss-120b') return json({ error: { message: 'Rate limit' } }, 429);
      // El de reserva no admite las opciones extra: se repite sin ellas.
      if (body?.response_format) return json({ error: { message: 'response_format not supported' } }, 400);
      const sse = [answer.slice(0, 20), answer.slice(20)].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('');
      return new Response(`${sse}data: [DONE]\n\n`);
    };
    await request('ai/keys/groq', { cookie, body: { action: 'save', key } });
    const res = await request('ai/run', { cookie, body: { provider: 'groq', job, stream: true } });
    const text = await res.text();
    expect(text).toContain('"delta":');
    const result = JSON.parse(text.split('data: ').at(-1)!).result;
    expect(result.model).toBe('openai/gpt-oss-20b');
    expect(result.truncated).toBeUndefined();
    expect(parsePicks(result.text).picks[0]).toMatchObject({ artist: 'Los Mirlos' });
    const chats = calls.filter((c) => c.url.endsWith('/chat/completions'));
    expect(chats.map((c) => c.body!.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openai/gpt-oss-20b']);
    expect(chats.every((c) => c.url.startsWith('https://api.groq.com/') && c.auth === `Bearer ${key}`)).toBe(true);
  });

  it('termina el flujo cuando el proveedor envía DONE aunque deje abierta la conexión', async () => {
    const cookie = await signedIn();
    const cancel = vi.fn();
    respond = (url) => {
      if (url.endsWith('/models')) return json(models);
      return new Response(new ReadableStream({
        start(controller) {
          const chunk = JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] });
          controller.enqueue(new TextEncoder().encode(`data: ${chunk}\n\ndata: [DONE]\n\n`));
        },
        cancel,
      }));
    };
    await request('ai/keys/groq', { cookie, body: { action: 'save', key } });
    const res = await request('ai/run', { cookie, body: { provider: 'groq', job, stream: true } });
    const payload = JSON.parse((await res.text()).split('data: ').at(-1)!);
    expect(payload.result.text).toBe(answer);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('de OpenRouter solo usa modelos gratuitos, aunque se pida otro', async () => {
    const cookie = await signedIn();
    respond = (url) => {
      if (url.endsWith('/key')) return json({ data: {} });
      if (url.endsWith('/models')) return json({ data: [{ id: 'anthropic/claude-caro' }, { id: 'google/gemma-4-31b-it:free' }] });
      return json({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
    };
    await request('ai/keys/openrouter', { cookie, body: { action: 'save', key: 'sk-or-v1-clave-de-prueba-000000' } });
    const res = await request('ai/run', { cookie, body: { provider: 'openrouter', job, choice: { model: 'anthropic/claude-caro' } } });
    expect((await res.json()).model).toBe('google/gemma-4-31b-it:free');
    expect(calls.filter((c) => c.url.endsWith('/chat/completions')).every((c) => String(c.body!.model).endsWith(':free'))).toBe(true);
  });
});

describe('tempo de las canciones, por el servidor', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('pide sesión, rechaza lo que no es una lista y no le cuenta a Deezer de quién es la app', async () => {
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      seen.push(init);
      const song = { id: 7, title: 'De Música Ligera', artist: { name: 'Soda Stereo' }, bpm: 124.2, duration: 213 };
      return new Response(JSON.stringify(String(url).includes('/search') ? { data: [song] } : song));
    }));
    const songs = [{ artist: 'Soda Stereo', title: 'De música ligera' }];
    expect((await request('tempos', { body: { songs } })).status).toBe(401);
    expect(seen).toHaveLength(0);

    const cookie = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
    expect((await request('tempos', { cookie, body: { songs: 'malo' } })).status).toBe(400);
    const res = await request('tempos', { cookie, body: { songs } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 7, url: 'https://www.deezer.com/track/7', bpm: 124.2, seconds: 213 }]);
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen)).not.toMatch(/github|atlas/i);
  });
});

describe('esquema de la biblioteca en /api/state', () => {
  it('rechaza cargas que no cumplen la forma de LibraryData', async () => {
    const cookie = sessionCookie(await request('login', { body: { user: 'prueba', password: 'clave-de-prueba-1' } }));
    const bad = await request('state', { method: 'PUT', cookie, body: { baseRev: 0, data: { favorites: 'no', history: [], saved: [], artistCountry: {}, stamps: {}, removed: {}, historyClearedAt: 0 } } });
    expect(bad.status).toBe(400);
    const ok = await request('state', { method: 'PUT', cookie, body: { baseRev: 0, data: { favorites: [], history: [], saved: [], artistCountry: {}, stamps: {}, removed: {}, historyClearedAt: 0 } } });
    expect(ok.status).toBe(200);
  });
});
