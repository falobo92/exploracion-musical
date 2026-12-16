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

/* ───────────── Estado guardado (con caché corta en memoria) ───────────── */

let cache: { at: number; credential: Credential | null; generation: number; secret: string } | null = null;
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

async function state() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  const store = kv();
  const [credential, generation, secret] = await Promise.all([
    store.persistent ? store.get<Credential>(KEYS.credential) : Promise.resolve(null),
    store.persistent ? store.get<number>(KEYS.generation) : Promise.resolve(0),
    loadSecret(),
  ]);
  cache = { at: Date.now(), credential, generation: generation ?? 0, secret };
  return cache;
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

export async function createSessionToken(user: string): Promise<{ token: string; maxAge: number }> {
  const { secret, generation } = await state();
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const payload = Buffer.from(JSON.stringify({ u: normalizeUser(user), g: generation, e: Date.now() + maxAge * 1000 })).toString('base64url');
  return { token: `${payload}.${sign(secret, payload)}`, maxAge };
}

export async function readSession(token: string | undefined): Promise<Session | null> {
  if (!token || token.length > 1024) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const { secret, generation } = await state();
  if (!safeEqual(sign(secret, payload), signature)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: string; g?: number; e?: number };
    if (!data.u || typeof data.e !== 'number' || data.e < Date.now()) return null;
    if ((data.g ?? 0) !== generation) return null;
    return { user: data.u, generation: data.g ?? 0, expires: data.e };
  } catch {
    return null;
  }
}

/* ───────────────────────── Inicio de sesión ───────────────────────── */

export type LoginResult =
  | { ok: true; user: string }
  | { ok: false; reason: 'invalid' | 'locked'; retryAfterSec?: number };

/** ¿Siguen siendo válidos el usuario y la contraseña iniciales? */
export async function usingInitialPassword(): Promise<boolean> {
  return !(await state()).credential;
}

async function verify(user: string, password: string): Promise<boolean> {
  const { credential } = await state();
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
  const [ipFails, allFails] = await Promise.all([
    store.get<number>(KEYS.failIp(ip)).then((n) => Number(n ?? 0)),
    store.get<number>(KEYS.failAll).then((n) => Number(n ?? 0)),
  ]);
  if (ipFails >= LIMITS.perIp) return { ok: false, reason: 'locked', retryAfterSec: LIMITS.perIpWindowSec };
  if (allFails >= LIMITS.global) return { ok: false, reason: 'locked', retryAfterSec: LIMITS.globalWindowSec };

  if (user.length > 80 || password.length > 200 || !(await verify(user, password))) {
    await Promise.all([store.hit(KEYS.failIp(ip), LIMITS.perIpWindowSec), store.hit(KEYS.failAll, LIMITS.globalWindowSec)]);
    // Frena los intentos en serie.
    await new Promise((r) => setTimeout(r, 700));
    return { ok: false, reason: 'invalid' };
  }
  await store.del(KEYS.failIp(ip)).catch(() => undefined);
  return { ok: true, user: normalizeUser(user) };
}

export type ChangeResult = { ok: true } | { ok: false; reason: 'no-storage' | 'invalid' | 'weak' | 'locked' };

export const MIN_PASSWORD = 8;

export async function changePassword(session: Session, current: string, next: string, ip: string): Promise<ChangeResult> {
  const store = kv();
  if (!store.persistent) return { ok: false, reason: 'no-storage' };
  if (next.length < MIN_PASSWORD || next.length > 200 || next === current) return { ok: false, reason: 'weak' };
  const check = await login(session.user, current, ip);
  if (!check.ok) return { ok: false, reason: check.reason === 'locked' ? 'locked' : 'invalid' };
  const salt = randomBytes(16).toString('base64url');
  const iterations = 210_000;
  const credential: Credential = {
    user: session.user,
    salt,
    iterations,
    hash: await derive(session.user, next, salt, iterations),
    changedAt: Date.now(),
  };
  await store.set(KEYS.credential, credential);
  await bumpGeneration();
  return { ok: true };
}

/** Invalida todas las sesiones abiertas (en todos tus dispositivos). */
export async function bumpGeneration(): Promise<boolean> {
  const store = kv();
  if (!store.persistent) return false;
  const current = (await store.get<number>(KEYS.generation)) ?? 0;
  await store.set(KEYS.generation, current + 1);
  resetAuthCache();
  return true;
}
