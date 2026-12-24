import { cleanYears } from '../src/shared/searchIntent';
import { GATEWAY_MODELS } from '../src/shared/types';
import { sanitizeJob } from '../src/shared/aiTasks';
import {
  HINT_COOKIE,
  MIN_PASSWORD,
  SESSION_COOKIE,
  bumpGeneration,
  changePassword,
  createSessionToken,
  login,
  readSession,
  usingInitialPassword,
  type Session,
} from './auth';
import { AiError, aiAvailable, aiRun, aiStream } from './ai';
import { geminiRun, geminiStatus, geminiStream, removeGeminiKey, saveGeminiKey } from './gemini';
import { compatJob, compatStatus, compatStatuses, removeCompatKey, saveCompatKey } from './compat';
import { isCompatId } from '../src/shared/aiApi';
import { kv } from './store';
import { MAX_LIBRARY_BYTES, readLibrary, writeLibrary } from './state';
import * as yt from './youtube';
import { ALBUM_ID } from '../src/shared/ytCore';
import { indieReleases } from './indie';
import { ArchiveOrgClient, cleanArchiveQuery } from '../src/shared/archiveOrg';
import { RadioBrowserClient, cleanRadioQuery } from '../src/shared/radioBrowser';
import { MAX_TEMPO_SONGS, deezerTempos } from '../src/shared/deezer';
import { deskRoute, dropDesk, relayBodyLimit, relayRoute } from './relay';

/**
 * Única función de la versión web: `/api/*`. Todo pide sesión salvo entrar.
 * Las respuestas de búsqueda se pueden guardar en el navegador (privadas, 1 h).
 */

export interface RequestContext {
  ip: string;
  oidcToken?: string;
}

type ErrorCode = 'NOT_LOGGED_IN' | 'NETWORK' | 'NOT_FOUND' | 'UNSUPPORTED' | 'UPSTREAM' | 'UNKNOWN' | 'AUTH' | 'LOCKED' | 'CONFLICT' | 'BAD_REQUEST';

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });

const fail = (status: number, code: ErrorCode, error: string, extra: Record<string, unknown> = {}) => json({ error, code, ...extra }, status);

function cookies(request: Request): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // Una cookie vieja o malformada no invalida el resto de la petición.
    }
  }
  return out;
}

function isSecure(request: Request): boolean {
  const url = new URL(request.url);
  return url.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname);
}

function sessionCookies(request: Request, token: string | null, maxAge: number): string[] {
  const secure = isSecure(request) ? '; Secure' : '';
  const age = token ? maxAge : 0;
  return [
    `${SESSION_COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`,
    `${HINT_COOKIE}=${token ? '1' : ''}; Path=/; SameSite=Lax; Max-Age=${age}${secure}`,
  ];
}

function withCookies(response: Response, values: string[]): Response {
  for (const value of values) response.headers.append('Set-Cookie', value);
  return response;
}

/** Defensa contra peticiones de otros sitios: cabecera propia + mismo origen. */
function sameOrigin(request: Request): boolean {
  if (request.headers.get('x-atlas') !== '1') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function body<T>(request: Request, maxBytes = 64 * 1024): Promise<T | null> {
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as T;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.hasOwn(v, '__proto__');

/** Valida los tipos de cada campo presente de `LibraryData` antes de escribir en Redis. */
function isValidLibraryPayload(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  const arrayKeys = ['favorites', 'history', 'saved'] as const;
  const recordKeys = ['artistCountry', 'stamps', 'removed'] as const;
  const known = new Set<string>([...arrayKeys, ...recordKeys, 'historyClearedAt', 'notes', 'stations']);
  const keys = Object.keys(raw);
  if (!keys.length || keys.some((k) => !known.has(k))) return false;
  for (const key of arrayKeys) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) return false;
  }
  for (const key of recordKeys) {
    const rec = raw[key];
    if (rec === undefined) continue;
    if (!isPlainObject(rec)) return false;
    if (key === 'artistCountry') {
      if (Object.values(rec).some((v) => typeof v !== 'string')) return false;
    } else if (Object.values(rec).some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      return false;
    }
  }
  if (raw.notes !== undefined) {
    if (!isPlainObject(raw.notes)) return false;
    if (Object.values(raw.notes).some((n) => !isPlainObject(n) || typeof n.text !== 'string' || typeof n.updatedAt !== 'number' || !Number.isFinite(n.updatedAt))) return false;
  }
  if (raw.stations !== undefined) {
    if (!isPlainObject(raw.stations)) return false;
    const stations = Object.values(raw.stations);
    if (stations.length > 200) return false;
    if (stations.some((s) => !isPlainObject(s) || typeof s.id !== 'string' || typeof s.name !== 'string' || typeof s.url !== 'string' || !s.url.startsWith('https://') || typeof s.savedAt !== 'number' || !Number.isFinite(s.savedAt))) return false;
  }
  if (raw.historyClearedAt !== undefined && (typeof raw.historyClearedAt !== 'number' || !Number.isFinite(raw.historyClearedAt) || raw.historyClearedAt < 0)) {
    return false;
  }
  return true;
}

export function requestBodyLimit(path: string): number {
  const route = path.replace(/\/+$/, '');
  if (route === '/api/state') return MAX_LIBRARY_BYTES;
  const relay = relayBodyLimit(route);
  if (relay) return relay;
  // Hasta 60 canciones con nombres largos.
  if (route === '/api/tempos') return 32 * 1024;
  return route === '/api/ai/run' ? 16 * 1024 : 4096;
}

const num = (value: string | null, fallback: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), max) : fallback;
};

const GATEWAY_BLOCKED = 'atlas:ai:gateway:blocked';

function upstreamError(error: unknown): Response {
  if (error instanceof yt.BlockedError) return fail(503, 'UPSTREAM', error.message);
  if (error instanceof AiError) return fail(error.code === 'UNSUPPORTED' ? 501 : 502, error.code, error.message);
  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|timeout|aborted/i.test(message)) return fail(502, 'NETWORK', 'Sin conexión con el servicio. Intenta de nuevo.');
  return fail(502, 'UPSTREAM', 'El servicio no pudo responder. Intenta de nuevo.');
}

async function sessionInfo(session: Session, ctx: RequestContext) {
  return {
    user: session.user,
    initialPassword: await usingInitialPassword(),
    storage: kv().persistent,
    ai: { available: aiAvailable(ctx), models: GATEWAY_MODELS },
    minPassword: MIN_PASSWORD,
  };
}

export async function handle(request: Request, ctx: RequestContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method.toUpperCase();
  const writes = method !== 'GET' && method !== 'HEAD';

  if (writes && !sameOrigin(request)) return fail(403, 'BAD_REQUEST', 'Petición rechazada.');

  try {
    // ── Entrar / salir ──
    if (path === '/api/login' && method === 'POST') {
      const data = await body<{ user?: string; password?: string }>(request, requestBodyLimit(path));
      if (typeof data?.user !== 'string' || !data.user.trim() || typeof data.password !== 'string' || !data.password) return fail(400, 'BAD_REQUEST', 'Escribe tu usuario y tu contraseña.');
      const result = await login(data.user, data.password, ctx.ip);
      if (!result.ok) {
        if (result.reason === 'locked') {
          return fail(429, 'LOCKED', 'Demasiados intentos. Espera unos minutos y vuelve a probar.', { retryAfter: result.retryAfterSec });
        }
        return fail(401, 'AUTH', 'Usuario o contraseña incorrectos.');
      }
      const { token, maxAge } = await createSessionToken(result.user, result.generation);
      const session = await readSession(token);
      if (!session) return fail(401, 'AUTH', 'Vuelve a entrar con la contraseña actual.');
      return withCookies(json(await sessionInfo(session, ctx)), sessionCookies(request, token, maxAge));
    }
    if (path === '/api/logout' && method === 'POST') {
      return withCookies(json({ ok: true }), sessionCookies(request, null, 0));
    }

    // Tu computador entra con su propio token, sin cookies.
    if (path.startsWith('/api/relay/desk/')) return await deskRoute(request, path, { body, json, fail, ip: ctx.ip });

    const parsedCookies = cookies(request);
    const session = await readSession(parsedCookies[SESSION_COOKIE]);
    if (!session) {
      const response = fail(401, 'NOT_LOGGED_IN', 'Tu sesión terminó. Vuelve a entrar.');
      return parsedCookies[HINT_COOKIE] ? withCookies(response, sessionCookies(request, null, 0)) : response;
    }

    if (path === '/api/session' && method === 'GET') return json(await sessionInfo(session, ctx));

    if (path.startsWith('/api/relay/')) return await relayRoute(request, path, { body, json, fail, ip: ctx.ip });

    if (path === '/api/password' && method === 'POST') {
      const data = await body<{ current?: string; next?: string }>(request, requestBodyLimit(path));
      if (typeof data?.current !== 'string' || !data.current || typeof data.next !== 'string' || !data.next) return fail(400, 'BAD_REQUEST', 'Faltan datos.');
      const result = await changePassword(session, data.current, data.next, ctx.ip);
      if (!result.ok) {
        const messages = {
          'no-storage': 'Para cambiar la contraseña conecta una base Redis (Upstash) al proyecto en Vercel → Storage.',
          invalid: 'La contraseña actual no es correcta.',
          weak: `La nueva contraseña debe tener al menos ${MIN_PASSWORD} caracteres y ser distinta de la actual.`,
          locked: 'Demasiados intentos. Espera unos minutos.',
        } as const;
        const status = result.reason === 'no-storage' ? 409 : result.reason === 'locked' ? 429 : 400;
        return fail(status, result.reason === 'no-storage' ? 'UNSUPPORTED' : 'BAD_REQUEST', messages[result.reason]);
      }
      await dropDesk();
      // Las demás sesiones quedan cerradas; esta sigue abierta con una cookie nueva.
      const { token, maxAge } = await createSessionToken(session.user, result.generation);
      const fresh = await readSession(token);
      if (!fresh) return withCookies(fail(401, 'NOT_LOGGED_IN', 'Tu sesión terminó. Vuelve a entrar.'), sessionCookies(request, null, 0));
      return withCookies(json(await sessionInfo(fresh, ctx)), sessionCookies(request, token, maxAge));
    }

    if (path === '/api/logout-all' && method === 'POST') {
      if (!(await bumpGeneration())) return fail(409, 'UNSUPPORTED', 'Necesita Redis conectado para cerrar las demás sesiones.');
      await dropDesk();
      return withCookies(json({ ok: true }), sessionCookies(request, null, 0));
    }

    // ── YouTube Music (anónimo, con caché) ──
    if (path.startsWith('/api/yt/') && method === 'GET') {
      const q = url.searchParams;
      const browserCache = { 'Cache-Control': 'private, max-age=3600' };
      const fresh = q.get('fresh') === '1';
      try {
        switch (path) {
          case '/api/yt/search': {
            const query = (q.get('q') ?? '').slice(0, 200);
            if (!query.trim()) return json([], 200, browserCache);
            const kinds = (q.get('kinds') ?? 'song,video').split(',').filter((k): k is 'song' | 'video' => k === 'song' || k === 'video');
            if (!kinds.length) return json([], 200, browserCache);
            return json(await yt.search(query, { limit: num(q.get('limit'), 20, 50), kinds }, fresh), 200, fresh ? {} : browserCache);
          }
          case '/api/yt/playlists':
            return json(await yt.searchPlaylists((q.get('q') ?? '').slice(0, 200), num(q.get('limit'), 8, 20)), 200, browserCache);
          case '/api/yt/playlist': {
            const id = q.get('id') ?? '';
            if (!/^[\w-]{2,80}$/.test(id)) return fail(400, 'BAD_REQUEST', 'Lista inválida.');
            return json(await yt.playlistTracks(id, num(q.get('limit'), 100, 200)), 200, browserCache);
          }
          case '/api/yt/radio': {
            const id = q.get('v') ?? '';
            if (!/^[\w-]{6,20}$/.test(id)) return fail(400, 'BAD_REQUEST', 'Vídeo inválido.');
            return json(await yt.radio(id, num(q.get('limit'), 25, 50)), 200, browserCache);
          }
          case '/api/yt/artist-songs': {
            const artist = (q.get('artist') ?? '').slice(0, 200);
            if (!artist.trim()) return json([], 200, browserCache);
            const artistId = q.get('artistId') ?? undefined;
            if (artistId && !/^UC[\w-]{22}$/.test(artistId)) return fail(400, 'BAD_REQUEST', 'Canal de artista inválido.');
            return json(await yt.artistSongs(artist, num(q.get('limit'), 20, 50), artistId, cleanYears({ from: Number(q.get('from') ?? NaN), to: Number(q.get('to') ?? NaN) })), 200, browserCache);
          }
          case '/api/yt/artists':
            return json(await yt.artists((q.get('name') ?? '').slice(0, 160)), 200, browserCache);
          case '/api/yt/artist-page': {
            const artistId = q.get('artistId') ?? undefined;
            if (artistId && !/^UC[\w-]{22}$/.test(artistId)) return fail(400, 'BAD_REQUEST', 'Canal de artista inválido.');
            return json(await yt.artistPage((q.get('name') ?? '').slice(0, 160), artistId), 200, browserCache);
          }
          case '/api/yt/album': {
            const id = q.get('id') ?? '';
            if (!ALBUM_ID.test(id)) return fail(400, 'BAD_REQUEST', 'Disco inválido.');
            return json(await yt.album(id), 200, browserCache);
          }
          case '/api/yt/pass': {
            const ids = (q.get('v') ?? '').split(',');
            if (ids.length > 50 || !ids.every((id) => /^[\w-]{11}$/.test(id))) return fail(400, 'BAD_REQUEST', 'Vídeos inválidos.');
            return json({ list: await yt.passList(ids) });
          }
          case '/api/yt/suggest':
            return json(await yt.suggestions((q.get('q') ?? '').slice(0, 120)), 200, browserCache);
        }
      } catch (error) {
        return upstreamError(error);
      }
    }

    // ── Bandcamp: desde el navegador no se puede consultar directamente ──
    if (path === '/api/indie' && method === 'GET') {
      const q = url.searchParams;
      const list = await indieReleases({ countryCode: q.get('country') ?? undefined, tag: q.get('tag') ?? undefined, order: q.get('order') ?? undefined }).catch((error: unknown) => error as Error);
      return list instanceof Error ? upstreamError(list) : json(list, 200, { 'Cache-Control': 'private, max-age=3600' });
    }

    // ── Deezer: tampoco admite al navegador ──
    if (path === '/api/tempos' && method === 'POST') {
      const data = await body<{ songs?: unknown }>(request, requestBodyLimit(path));
      if (!Array.isArray(data?.songs) || data.songs.length > MAX_TEMPO_SONGS) return fail(400, 'BAD_REQUEST', 'Petición inválida.');
      try {
        return json(await deezerTempos((url, init) => fetch(url, init), data.songs));
      } catch (error) {
        return upstreamError(error);
      }
    }

    // ── IA: Gemini con tu clave gratis, o la AI Gateway de tu cuenta de Vercel ──
    if (path === '/api/ai/status' && method === 'GET') {
      const [gemini, keys, gatewayBlocked] = await Promise.all([geminiStatus(), compatStatuses(), kv().get<string>(GATEWAY_BLOCKED).catch(() => null)]);
      return json({ available: aiAvailable(ctx), models: GATEWAY_MODELS, gatewayBlocked: gatewayBlocked ?? undefined, gemini, keys });
    }
    const keyProvider = path.match(/^\/api\/ai\/keys\/([a-z]+)$/)?.[1];
    if (keyProvider !== undefined && isCompatId(keyProvider)) {
      if (method === 'GET') return json(await compatStatus(keyProvider));
      if (method === 'POST') {
        const data = await body<{ action?: string; key?: string }>(request, requestBodyLimit(path));
        try {
          if (data?.action === 'remove') return json(await removeCompatKey(keyProvider));
          if (data?.action === 'save' && typeof data.key === 'string') return json(await saveCompatKey(keyProvider, data.key));
          return fail(400, 'BAD_REQUEST', 'Petición inválida.');
        } catch (error) {
          if (error instanceof AiError) return fail(400, 'BAD_REQUEST', error.message);
          return upstreamError(error);
        }
      }
    }
    if (path === '/api/ai/gemini') {
      if (method === 'GET') return json(await geminiStatus());
      if (method === 'POST') {
        const data = await body<{ action?: string; key?: string }>(request, requestBodyLimit(path));
        try {
          if (data?.action === 'remove') return json(await removeGeminiKey());
          if (data?.action === 'save' && typeof data.key === 'string') return json(await saveGeminiKey(data.key));
          return fail(400, 'BAD_REQUEST', 'Petición inválida.');
        } catch (error) {
          if (error instanceof AiError) return fail(400, 'BAD_REQUEST', error.message);
          return upstreamError(error);
        }
      }
    }
    if (path === '/api/ai/run' && method === 'POST') {
      const data = await body<{ job?: unknown; provider?: string; choice?: unknown; fresh?: boolean; stream?: boolean }>(request, requestBodyLimit(path));
      const job = sanitizeJob(data?.job);
      if (!job) return fail(400, 'BAD_REQUEST', 'Petición inválida.');
      if (data?.provider !== undefined && data.provider !== 'gateway' && data.provider !== 'gemini' && !isCompatId(data.provider)) {
        return fail(400, 'BAD_REQUEST', 'Proveedor de IA inválido.');
      }
      if (job.task === 'scene') return fail(400, 'UNSUPPORTED', 'La investigación web de escenas solo está disponible en la app de escritorio.');
      const raw = (data?.choice ?? {}) as Record<string, unknown>;
      const choice = {
        model: typeof raw.model === 'string' ? raw.model.slice(0, 80) : undefined,
        effort: typeof raw.effort === 'string' && /^[a-z]{0,10}$/.test(raw.effort) ? raw.effort : undefined,
      };
      if (data?.stream) {
        // Si el navegador cancela la lectura (o la petición), la IA deja de generar.
        const gone = new AbortController();
        const signal = AbortSignal.any([request.signal, gone.signal]);
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          cancel: () => gone.abort(),
          async start(controller) {
            const send = (payload: unknown) => {
              if (signal.aborted) return;
              try {
                controller.enqueue(enc.encode(`data: ${JSON.stringify(payload)}\n\n`));
              } catch {
                // flujo cerrado por el cliente
              }
            };
            const onDelta = (delta: string) => send({ delta });
            try {
              const result = isCompatId(data.provider)
                ? await compatJob(data.provider, job, choice, { fresh: Boolean(data.fresh), signal, onDelta })
                : data.provider === 'gemini'
                  ? await geminiStream(job, choice, onDelta, Boolean(data.fresh), signal)
                  : await aiStream(job, choice, ctx, onDelta, Boolean(data.fresh), signal);
              send({ result });
            } catch (error) {
              if (error instanceof AiError && error.refusal === 'billing') {
                await kv().set(GATEWAY_BLOCKED, error.message, { ttlSec: 3600 }).catch(() => undefined);
              }
              if (!signal.aborted) send(await upstreamError(error).json());
            } finally {
              try {
                controller.close();
              } catch {
                // ya cerrado
              }
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform' },
        });
      }
      try {
        if (isCompatId(data?.provider)) return json(await compatJob(data.provider, job, choice, { fresh: Boolean(data.fresh), signal: request.signal }));
        if (data?.provider === 'gemini') return json(await geminiRun(job, choice, Boolean(data.fresh), request.signal));
        return json(await aiRun(job, choice, ctx, Boolean(data?.fresh), request.signal));
      } catch (error) {
        // Recordar (1 h) que Vercel pide tarjeta, para avisarlo en Ajustes sin gastar otra petición.
        if (error instanceof AiError && error.refusal === 'billing') await kv().set(GATEWAY_BLOCKED, error.message, { ttlSec: 3600 }).catch(() => undefined);
        return upstreamError(error);
      }
    }

    if (path === '/api/archive/search' && method === 'GET') {
      const archive = new ArchiveOrgClient((url, init) => fetch(url, init));
      const collectionsRaw = url.searchParams.get('collections');
      const query = cleanArchiveQuery({
        query: url.searchParams.get('q') ?? undefined,
        country: url.searchParams.get('country') ?? undefined,
        creators: url.searchParams.get('creators')?.split('|'),
        yearFrom: url.searchParams.get('from') ? Number(url.searchParams.get('from')) : undefined,
        yearTo: url.searchParams.get('to') ? Number(url.searchParams.get('to')) : undefined,
        rows: url.searchParams.get('rows') ? Number(url.searchParams.get('rows')) : undefined,
        page: url.searchParams.get('page') ? Number(url.searchParams.get('page')) : undefined,
        collections: collectionsRaw ? collectionsRaw.split(',') : undefined,
      });
      try {
        return json(await archive.search(query, request.signal), 200, { 'Cache-Control': 'private, max-age=3600' });
      } catch (error) {
        return upstreamError(error);
      }
    }

    if (path === '/api/archive/item' && method === 'GET') {
      const id = url.searchParams.get('id') ?? '';
      if (!id) return fail(400, 'BAD_REQUEST', 'Falta el identificador.');
      const archive = new ArchiveOrgClient((url, init) => fetch(url, init));
      try {
        return json(await archive.item(id, request.signal), 200, { 'Cache-Control': 'private, max-age=3600' });
      } catch (error) {
        return upstreamError(error);
      }
    }

    if (path === '/api/radio/stations' && method === 'GET') {
      const radio = new RadioBrowserClient((url, init) => fetch(url, init));
      const query = cleanRadioQuery({
        countryCode: url.searchParams.get('country') ?? undefined,
        tag: url.searchParams.get('tag') ?? undefined,
        name: url.searchParams.get('name') ?? undefined,
        limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
      });
      try {
        return json(await radio.stations(query, request.signal), 200, { 'Cache-Control': 'private, max-age=900' });
      } catch (error) {
        return upstreamError(error);
      }
    }

    // ── Biblioteca sincronizada ──
    if (path === '/api/state') {
      if (!kv().persistent) return fail(501, 'UNSUPPORTED', 'Conecta Redis para sincronizar tu biblioteca entre dispositivos.');
      if (method === 'GET') return json((await readLibrary()) ?? { rev: 0, updatedAt: 0, data: null });
      if (method === 'PUT') {
        const data = await body<{ baseRev?: number; data?: unknown }>(request, requestBodyLimit(path));
        if (!data || typeof data.baseRev !== 'number' || !Number.isSafeInteger(data.baseRev) || data.baseRev < 0 || data.baseRev >= Number.MAX_SAFE_INTEGER || !isValidLibraryPayload(data.data)) return fail(400, 'BAD_REQUEST', 'Biblioteca inválida o demasiado grande.');
        const result = await writeLibrary(data.baseRev, data.data);
        if (!result.ok) return json({ code: 'CONFLICT', error: 'La biblioteca cambió en otro dispositivo.', current: result.conflict }, 409);
        return json({ rev: result.rev });
      }
    }

    return fail(404, 'NOT_FOUND', 'No existe.');
  } catch (error) {
    console.error('[api]', path, error instanceof Error ? error.name : 'UnknownError');
    // Las gratuitas se archivan tras un tiempo sin uso: sin este aviso parecería que la contraseña está mal.
    if (error instanceof Error && error.message.startsWith('Redis')) return fail(503, 'UPSTREAM', 'La base de datos de la web no responde. Ábrela en Vercel › Storage y revisa que esté activa.');
    return fail(500, 'UNKNOWN', 'Algo falló en el servidor.');
  }
}
