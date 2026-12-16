import { encodeBridgeError, type BridgeErrorCode } from '@shared/bridge';

/**
 * Llamadas al servidor de la versión web (`/api/*`, la función de Vercel).
 * Si la sesión caducó, avisa para mostrar la pantalla de acceso.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
  /** No disparar la pantalla de acceso en 401 (p. ej. al comprobar la sesión). */
  quiet?: boolean;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) if (value !== undefined && value !== '') params.set(key, String(value));
  const url = `/api/${path}${params.size ? `?${params}` : ''}`;
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      signal: options.signal,
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json', 'x-atlas': '1' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Sin conexión. Revisa tu internet.', 0, 'NETWORK');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const info = (data ?? {}) as Record<string, unknown>;
    const code = String(info.code ?? (res.status >= 500 ? 'UPSTREAM' : 'UNKNOWN'));
    if (res.status === 401 && code === 'NOT_LOGGED_IN' && !options.quiet) onUnauthorized?.();
    throw new ApiError(String(info.error ?? `El servidor respondió ${res.status}.`), res.status, code, info);
  }
  return data as T;
}

const BRIDGE_CODES = new Set<BridgeErrorCode>(['NOT_LOGGED_IN', 'NETWORK', 'NOT_FOUND', 'UNSUPPORTED', 'UPSTREAM', 'UNKNOWN']);

/** Convierte un error del servidor al formato de errores del puente (mismos mensajes que en escritorio). */
export function asBridgeError(error: unknown): Error {
  if (error instanceof ApiError) {
    const code = BRIDGE_CODES.has(error.code as BridgeErrorCode) ? (error.code as BridgeErrorCode) : 'UNKNOWN';
    return new Error(encodeBridgeError(code, error.message));
  }
  return error instanceof Error ? error : new Error(String(error));
}

export async function call<T>(path: string, options?: ApiOptions): Promise<T> {
  try {
    return await api<T>(path, options);
  } catch (error) {
    throw asBridgeError(error);
  }
}
