import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { kv } from './store';

/**
 * Acceso privado a la versión web: un solo usuario, contraseña guardada solo como hash
 * (PBKDF2-SHA256) y sesión en una cookie HttpOnly firmada (HMAC-SHA256).
 *
 * El repositorio es público: aquí no hay ni usuario ni contraseña en claro, solo el hash
 * de la combinación inicial. Cámbiala desde Ajustes (necesita Redis conectado).
 */

const pbkdf2Async = promisify(pbkdf2);

export interface Credential {
  /** Usuario en minúsculas (solo se guarda en Redis, nunca en el código). */
  user?: string;
  salt: string;
  hash: string;
  iterations: number;
  changedAt?: number;
}

/** Credencial inicial: hash de «usuario\ncontraseña» con la sal de abajo. */
const INITIAL: Credential = {
  salt: 'tlkxyssViF27ll5QXbwY5g',
  hash: 'uTZJlVi5-Zwh9vmm-tRhlKxlGjgQOPbl7VGt-NbNyQs',
  iterations: 120_000,
};

const KEYS = {
  credential: 'atlas:auth:credential',
  secret: 'atlas:auth:secret',
  generation: 'atlas:auth:generation',
  failIp: (ip: string) => `atlas:auth:fail:${ip}`,
  failAll: 'atlas:auth:fail:all',
} as const;

export const SESSION_COOKIE = 'atlas_session';
/** Cookie visible para la interfaz (sin secretos): solo dice «hay sesión» para pintar al instante. */
export const HINT_COOKIE = 'atlas_in';
const SESSION_DAYS = 30;
const LIMITS = { perIp: 6, perIpWindowSec: 15 * 60, global: 40, globalWindowSec: 60 * 60 };

export const normalizeUser = (user: string) => user.trim().toLowerCase();

async function derive(user: string, password: string, salt: string, iterations: number): Promise<string> {
  const key = await pbkdf2Async(`${normalizeUser(user)}\n${password}`, salt, iterations, 32, 'sha256');
  return key.toString('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/* ───────────── Estado guardado ───────────── */

let cache: { at: number; secret: string } | null = null;
const CACHE_MS = 30_000;

async function loadSecret(): Promise<string> {
  if (process.env.ATLAS_SECRET) return process.env.ATLAS_SECRET;
  const store = kv();
  if (store.persistent) {
    const existing = await store.get<string>(KEYS.secret);
    if (existing) return existing;
    const fresh = randomBytes(32).toString('base64url');
    await store.set(KEYS.secret, fresh, { onlyIfMissing: true });
    return (await store.get<string>(KEYS.secret)) ?? fresh;
  }
  // Sin Redis: clave aleatoria generada al construir cada despliegue (las sesiones duran hasta el siguiente).
  return process.env.ATLAS_BUILD_SECRET || processSecret;
}

const processSecret = randomBytes(32).toString('base64url');

async function sessionSecret(): Promise<string> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.secret;
  const secret = await loadSecret();
  cache = { at: Date.now(), secret };
  return secret;
}

async function currentGeneration(): Promise<number> {
  // La revocación de sesiones no puede esperar a que venza una caché en otra instancia.
  const store = kv();
  return store.persistent ? (await store.get<number>(KEYS.generation)) ?? 0 : 0;
}

function currentCredential(): Promise<Credential | null> {
  const store = kv();
  return store.persistent ? store.get<Credential>(KEYS.credential) : Promise.resolve(null);
}

export function resetAuthCache(): void {
  cache = null;
}

/* ───────────────────────── Sesiones ───────────────────────── */

export interface Session {
  user: string;
  generation: number;
  expires: number;
}

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export async function createSessionToken(user: string, authenticatedGeneration?: number): Promise<{ token: string; maxAge: number }> {
  const [secret, generation] = await Promise.all([sessionSecret(), authenticatedGeneration ?? currentGeneration()]);
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const payload = Buffer.from(JSON.stringify({ u: normalizeUser(user), g: generation, e: Date.now() + maxAge * 1000 })).toString('base64url');
  return { token: `${payload}.${sign(secret, payload)}`, maxAge };
}

export async function readSession(token: string | undefined): Promise<Session | null> {
  if (!token || token.length > 1024) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const secret = await sessionSecret();
  if (!safeEqual(sign(secret, payload), signature)) return null;
  let data: { u?: string; g?: number; e?: number };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as typeof data;
  } catch {
    return null;
  }
  if (typeof data?.u !== 'string' || !data.u || typeof data.e !== 'number' || !Number.isFinite(data.e) || data.e <= Date.now()) return null;
  const generation = await currentGeneration();
  if ((data.g ?? 0) !== generation) return null;
  return { user: data.u, generation: data.g ?? 0, expires: data.e };
}

/* ───────────────────────── Inicio de sesión ───────────────────────── */

export type LoginResult =
  | { ok: true; user: string; generation: number }
  | { ok: false; reason: 'invalid' | 'locked'; retryAfterSec?: number };

/** ¿Siguen siendo válidos el usuario y la contraseña iniciales? */
export async function usingInitialPassword(): Promise<boolean> {
  return !(await currentCredential());
}

async function verify(user: string, password: string): Promise<boolean> {
  const credential = await currentCredential();
  const current = credential ?? INITIAL;
  if (credential?.user && credential.user !== normalizeUser(user)) {
    // Igual se calcula el hash para no delatar por tiempo si el usuario existe.
    await derive(user, password, current.salt, current.iterations);
    return false;
  }
  const hash = await derive(user, password, current.salt, current.iterations);
  return safeEqual(hash, current.hash);
}

export async function login(user: string, password: string, ip: string): Promise<LoginResult> {
  const store = kv();
  // Reserva antes de calcular el hash: las peticiones concurrentes también respetan el límite.
  const ipKey = KEYS.failIp(ip);
  const retryAfterSec = await store.reserveLogin(
    { key: ipKey, max: LIMITS.perIp, ttlSec: LIMITS.perIpWindowSec },
    { key: KEYS.failAll, max: LIMITS.global, ttlSec: LIMITS.globalWindowSec },
  );
  if (retryAfterSec > 0) return { ok: false, reason: 'locked', retryAfterSec };

  // Generación anterior a la comprobación: un cambio concurrente invalida este intento.
  const generation = await currentGeneration();
  if (user.length > 80 || password.length > 200 || !(await verify(user, password))) {
    // Frena los intentos en serie.
    await new Promise((r) => setTimeout(r, 700));
    return { ok: false, reason: 'invalid' };
  }
  await store.completeLogin(ipKey, KEYS.failAll).catch(() => undefined);
  return { ok: true, user: normalizeUser(user), generation };
}

export type ChangeResult = { ok: true; generation: number } | { ok: false; reason: 'no-storage' | 'invalid' | 'weak' | 'locked' };

export const MIN_PASSWORD = 8;

export async function changePassword(session: Session, current: string, next: string, ip: string): Promise<ChangeResult> {
  const store = kv();
  if (!store.persistent) return { ok: false, reason: 'no-storage' };
  if (next.length < MIN_PASSWORD || next.length > 200 || next === current) return { ok: false, reason: 'weak' };
  const check = await login(session.user, current, ip);
  if (!check.ok) return { ok: false, reason: check.reason === 'locked' ? 'locked' : 'invalid' };
  if (check.generation !== session.generation) return { ok: false, reason: 'invalid' };
  const salt = randomBytes(16).toString('base64url');
  const iterations = 210_000;
  const credential: Credential = {
    user: session.user,
    salt,
    iterations,
    hash: await derive(session.user, next, salt, iterations),
    changedAt: Date.now(),
  };
  if (!(await store.rotateCredential(KEYS.credential, credential, KEYS.generation, session.generation))) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, generation: session.generation + 1 };
}

/** Invalida todas las sesiones abiertas (en todos tus dispositivos). */
export async function bumpGeneration(): Promise<boolean> {
  const store = kv();
  if (!store.persistent) return false;
  await store.hit(KEYS.generation);
  resetAuthCache();
  return true;
}
