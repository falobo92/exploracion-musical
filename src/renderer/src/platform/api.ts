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
  const unauthorized = onUnauthorized;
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
  const text = await readResponseText(res);
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new ApiError('Respuesta inválida del servidor.', 502, 'UPSTREAM');
  }
  if (!res.ok) {
    const info = (data ?? {}) as Record<string, unknown>;
    const code = String(info.code ?? (res.status >= 500 ? 'UPSTREAM' : 'UNKNOWN'));
    if (res.status === 401 && code === 'NOT_LOGGED_IN' && !options.quiet && !options.signal?.aborted && onUnauthorized === unauthorized) unauthorized?.();
    throw new ApiError(String(info.error ?? `El servidor respondió ${res.status}.`), res.status, code, info);
  }
  return data as T;
}

async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('La respuesta del servidor se interrumpió.', 0, 'NETWORK');
  }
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

/** Llama a un endpoint SSE (`data: {"delta":...}` y `data: {"result":...}`) devolviendo el resultado final. */
export async function callStream<T>(path: string, options: ApiOptions, onDelta: (delta: string) => void): Promise<T> {
  const unauthorized = onUnauthorized;
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method: options.method ?? 'POST',
      credentials: 'same-origin',
      signal: options.signal,
      headers: { 'Content-Type': 'application/json', 'x-atlas': '1' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw asBridgeError(new ApiError('Sin conexión. Revisa tu internet.', 0, 'NETWORK'));
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('text/event-stream') || !res.body) {
    const text = await readResponseText(res).catch((error) => { throw asBridgeError(error); });
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      if (res.ok) throw asBridgeError(new ApiError('Respuesta inválida del servidor.', 502, 'UPSTREAM'));
    }
    if (!res.ok) {
      const info = (data ?? {}) as Record<string, unknown>;
      const code = String(info.code ?? (res.status >= 500 ? 'UPSTREAM' : 'UNKNOWN'));
      if (res.status === 401 && code === 'NOT_LOGGED_IN' && !options.quiet && !options.signal?.aborted && onUnauthorized === unauthorized) unauthorized?.();
      throw asBridgeError(new ApiError(String(info.error ?? `El servidor respondió ${res.status}.`), res.status, code, info));
    }
    return data as T;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let result: T | undefined;
  const takeLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const raw = trimmed.slice(5).trim();
    if (!raw || raw === '[DONE]') return;
    let payload: { delta?: unknown; result?: T; error?: unknown; code?: unknown } | null = null;
    try {
      payload = JSON.parse(raw) as { delta?: unknown; result?: T; error?: unknown; code?: unknown };
    } catch {
      return;
    }
    if (typeof payload.delta === 'string' && payload.delta) onDelta(payload.delta);
    if (payload.result !== undefined) result = payload.result;
    if (typeof payload.error === 'string') {
      throw asBridgeError(new ApiError(payload.error, 502, typeof payload.code === 'string' ? payload.code : 'UPSTREAM'));
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) takeLine(l);
    }
    if (buf.trim()) takeLine(buf);
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (result !== undefined) return result;
  throw asBridgeError(new ApiError('La respuesta del servidor terminó incompleta.', 502, 'UPSTREAM'));
}
