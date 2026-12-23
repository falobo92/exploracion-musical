import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isLinkChannel } from '../src/shared/link';
import { RELAY_ASK_MAX, RELAY_BEAT, RELAY_CHUNK, RELAY_CHUNKS, RELAY_SILENCE, type RelayHello, type RelayJob, type RelayLine, type RelayWait } from '../src/shared/relay';
import { login, usingInitialPassword } from './auth';
import { kv } from './store';
import { JOBS_BELL, type RelayStore } from './relayStore';

/**
 * El puente entre la web y tu computador. El computador entra con tu usuario y recibe un token propio, que solo
 * sirve para recoger pedidos y contestarlos. La web solo puede pedir lo de `LINK_CHANNELS`: nunca una orden suelta.
 */

/** Vercel corta a los 60 s: la espera y la respuesta se parten antes, y el otro lado sigue. */
const HOLD = 25_000;
const STREAM = 45_000;
/** Cada cuánto se mira igual, por si un aviso se perdió. */
const GLANCE = 8000;
/** Lo que sigue atento el computador desde el último uso de la web. */
const WANTED = 120;
const SEEN = 45;
/** Un pedido viejo ya dio error en el teléfono: hacerlo ahora crearía, por ejemplo, una lista de más. */
const STALE = 30_000;
const END = '\u0000';
const ID = /^[0-9a-f-]{36}$/;

export const RELAY_BODY_MAX = 4 * 1024 * 1024;
export const relayBodyLimit = (route: string): number | null => (route === '/api/relay/call' || route === '/api/relay/desk/reply' ? RELAY_BODY_MAX : null);

type Fail = (status: number, code: 'NOT_LOGGED_IN' | 'NETWORK' | 'UNSUPPORTED' | 'BAD_REQUEST' | 'AUTH' | 'LOCKED' | 'NOT_FOUND', error: string) => Response;
interface Tools {
  body: <T>(request: Request, max?: number) => Promise<T | null>;
  json: (data: unknown, status?: number) => Response;
  fail: Fail;
  ip: string;
}

const sha = (text: string) => createHash('sha256').update(text).digest('base64url');
const store = (): RelayStore | null => (kv().persistent ? kv().relay ?? null : null);
const NO_STORAGE = 'Falta conectar la base de datos gratuita al proyecto en Vercel › Storage › Upstash (Redis).';

/** Lo que vuelve de la cola se comprueba antes de entregarlo: un pedido dañado se descarta sin tumbar a los demás. */
function readJob(raw: string): (RelayJob & { at: number }) | null {
  let job: Partial<RelayJob & { at: number }> | null;
  try {
    job = JSON.parse(raw) as typeof job;
  } catch {
    return null;
  }
  const ok = typeof job?.id === 'string' && ID.test(job.id) && isLinkChannel(job.channel) && Array.isArray(job.args) && Number.isFinite(job.at);
  return ok ? (job as RelayJob & { at: number }) : null;
}

/** Cambiaste la contraseña o cerraste todas las sesiones: el computador también tiene que volver a entrar. */
export async function dropDesk(): Promise<void> {
  const relay = store();
  await relay?.drop();
  await wake(relay);
}

/** Un computador que estaba esperando se entera ya de que no es el de la cuenta. */
const wake = (relay: RelayStore | null) => relay?.ring(JOBS_BELL).catch(() => undefined);

/** Espera a que suene el aviso, con un vistazo cada tanto por si se pierde. */
function bell(relay: RelayStore, name: string, outer: AbortSignal) {
  const off = new AbortController();
  const signal = AbortSignal.any([outer, off.signal]);
  let rang = false;
  let wake: (() => void) | null = null;
  const ring = () => {
    rang = true;
    wake?.();
  };
  signal.addEventListener('abort', ring, { once: true });
  const ready = Promise.race([relay.listen(name, ring, signal).catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);
  return {
    ready,
    close: () => off.abort(),
    async next(ms: number): Promise<void> {
      if (!rang) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, ms);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
      }
      rang = signal.aborted;
    },
  };
}

/* ───────────── El computador ───────────── */

export async function deskRoute(request: Request, path: string, { body, json, fail, ip }: Tools): Promise<Response> {
  if (request.method !== 'POST') return fail(404, 'NOT_FOUND', 'No existe.');
  const relay = store();
  if (!relay) return fail(409, 'UNSUPPORTED', NO_STORAGE);

  if (path === '/api/relay/desk/login') {
    const data = await body<{ user?: string; password?: string; name?: string }>(request, 4096);
    if (typeof data?.user !== 'string' || !data.user.trim() || typeof data.password !== 'string' || !data.password) return fail(400, 'BAD_REQUEST', 'Escribe tu usuario y tu contraseña.');
    const result = await login(data.user, data.password, ip);
    if (!result.ok) return result.reason === 'locked' ? fail(429, 'LOCKED', 'Demasiados intentos. Espera unos minutos y vuelve a probar.') : fail(401, 'AUTH', 'Usuario o contraseña incorrectos.');
    // La inicial es corta y su huella es pública: con ella, cualquiera llegaría a tu computador.
    if (await usingInitialPassword()) return fail(403, 'UNSUPPORTED', 'Primero cambia la contraseña inicial: abre la web, entra y ve a Ajustes › Acceso.');
    const token = randomBytes(32).toString('base64url');
    // eslint-disable-next-line no-control-regex
    const name = (typeof data.name === 'string' ? data.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '') || 'Tu computador';
    await relay.adopt(`${sha(token)}|${name}`);
    await wake(relay);
    return json({ token, user: result.user });
  }

  const token = /^Bearer ([\w-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const gone = () => fail(401, 'NOT_LOGGED_IN', 'Este computador ya no está unido a la web. Vuelve a entrar.');
  if (!token) return gone();
  const hash = sha(token);

  if (path === '/api/relay/desk/wait') {
    const take = async (): Promise<RelayWait | null> => {
      const taken = await relay.take(hash, SEEN);
      if (!taken) return null;
      const jobs = taken.jobs.flatMap((raw) => {
        const job = readJob(raw);
        return job && Date.now() - job.at < STALE ? [{ id: job.id, channel: job.channel, args: job.args }] : [];
      });
      return { wanted: taken.wanted, jobs };
    };
    const hold = (await body<{ hold?: boolean }>(request, 1024))?.hold !== false;
    let state = await take();
    if (!state) return gone();
    if (!hold || state.jobs.length || !state.wanted) return json(state);
    // Hay alguien en la web: se espera aquí para contestarle al instante.
    const waiting = bell(relay, JOBS_BELL, request.signal);
    const until = Date.now() + HOLD;
    try {
      await waiting.ready;
      while (!request.signal.aborted) {
        state = await take();
        if (!state) return gone();
        const left = until - Date.now();
        if (state.jobs.length || left <= 0) break;
        await waiting.next(Math.min(left, GLANCE));
      }
    } finally {
      waiting.close();
    }
    return json(state);
  }

  if (path === '/api/relay/desk/reply') {
    const data = await body<{ id?: string; from?: number; items?: unknown[]; end?: boolean }>(request, RELAY_BODY_MAX);
    const items = Array.isArray(data?.items) ? data.items : null;
    if (!data || !ID.test(data.id ?? '') || !Number.isSafeInteger(data.from) || data.from! < 0 || !items || items.length > RELAY_CHUNKS || items.some((t) => typeof t !== 'string' || !t || t.length > RELAY_CHUNK)) {
      return fail(400, 'BAD_REQUEST', 'Respuesta inválida.');
    }
    if (!(await relay.push(hash, data.id!, data.from!, [...(items as string[]), ...(data.end ? [END] : [])]))) return gone();
    await relay.ring(data.id!).catch(() => undefined);
    return json({ ok: true });
  }

  if (path === '/api/relay/desk/leave') {
    if (await relay.take(hash, 1)) await relay.drop();
    return json({ ok: true });
  }
  return fail(404, 'NOT_FOUND', 'No existe.');
}

/* ───────────── La web, con tu sesión ───────────── */

export async function relayRoute(request: Request, path: string, { body, json, fail }: Tools): Promise<Response> {
  const relay = store();
  if (path === '/api/relay/hello' && request.method === 'GET') {
    if (!relay) return json({ paired: false, online: false } satisfies RelayHello);
    const { desk, online } = await relay.look(WANTED);
    return json({ paired: desk !== null, online, name: desk?.slice(desk.indexOf('|') + 1) } satisfies RelayHello);
  }
  if (request.method !== 'POST') return fail(404, 'NOT_FOUND', 'No existe.');
  if (!relay) return fail(409, 'UNSUPPORTED', NO_STORAGE);

  if (path === '/api/relay/forget') {
    await relay.drop();
    return json({ ok: true });
  }
  if (path === '/api/relay/call') {
    const data = await body<{ channel?: unknown; args?: unknown }>(request, RELAY_BODY_MAX);
    if (!data || !isLinkChannel(data.channel) || !Array.isArray(data.args)) return fail(400, 'BAD_REQUEST', 'Petición desconocida.');
    const id = randomUUID();
    const job = JSON.stringify({ id, channel: data.channel, args: data.args, at: Date.now() });
    if (job.length > RELAY_ASK_MAX + 1000) return fail(400, 'BAD_REQUEST', 'Petición demasiado grande.');
    // La biblioteca se junta sola cada tanto: no es motivo para tener al computador atento.
    if (!(await relay.ask(job, data.channel === 'library.sync' ? 0 : WANTED))) return fail(503, 'NETWORK', 'Tu computador no contesta. Revisa que Atlas Sónico esté abierto en él.');
    await relay.ring(JOBS_BELL).catch(() => undefined);
    return follow(relay, id, 0, request.signal);
  }
  if (path === '/api/relay/more') {
    const data = await body<{ id?: string; from?: number }>(request, 1024);
    if (!data || !ID.test(data.id ?? '') || !Number.isSafeInteger(data.from) || data.from! < 0) return fail(400, 'BAD_REQUEST', 'Petición inválida.');
    return follow(relay, data.id!, data.from!, request.signal);
  }
  return fail(404, 'NOT_FOUND', 'No existe.');
}

/** Lee la respuesta a medida que el computador la escribe. */
function follow(relay: RelayStore, id: string, from: number, signal: AbortSignal): Response {
  const gone = new AbortController();
  const stop = AbortSignal.any([signal, gone.signal]);
  const text = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    cancel: () => gone.abort(),
    async start(controller) {
      const send = (line: RelayLine) => {
        if (!stop.aborted) controller.enqueue(text.encode(`${JSON.stringify(line)}\n`));
      };
      const waiting = bell(relay, id, stop);
      const until = Date.now() + STREAM;
      let next = from;
      let last = Date.now();
      let sent = Date.now();
      try {
        send({ id });
        await waiting.ready;
        while (!stop.aborted) {
          const items = await relay.read(id, next);
          for (const item of items) {
            if (item === END) {
              send({ end: 1 });
              void relay.clear(id).catch(() => undefined);
              return;
            }
            send({ n: next++, t: item });
          }
          const now = Date.now();
          if (items.length) last = sent = now;
          else if (now - last > RELAY_SILENCE) return send({ lost: 1 });
          if (now >= until) return send({ more: 1 });
          if (now - sent >= RELAY_BEAT) {
            send({ beat: 1 });
            sent = now;
          }
          await waiting.next(Math.min(GLANCE, until - now));
        }
      } catch (error) {
        // Se corta sin final: la web vuelve a pedir desde donde iba.
        console.error('[puente]', error instanceof Error ? error.name : 'UnknownError');
      } finally {
        waiting.close();
        try {
          controller.close();
        } catch {
          // ya cerrado por el navegador
        }
      }
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform' } });
}
