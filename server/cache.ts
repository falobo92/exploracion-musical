import { createHash } from 'node:crypto';
import { kv } from './store';

/**
 * Caché de dos niveles para respuestas lentas (YouTube, IA): memoria de la instancia y,
 * si hay Redis, compartida entre instancias y despliegues. También une pedidos idénticos
 * que llegan a la vez.
 */

const memory = new Map<string, { value: unknown; expires: number }>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_MEMORY = 600;

export function cacheKey(...parts: unknown[]): string {
  return `atlas:c:${createHash('sha1').update(JSON.stringify(parts)).digest('base64url')}`;
}

export interface CacheOptions<T> {
  /** Salta la caché y la renueva. */
  fresh?: boolean;
  /** Decide si guardar el resultado (p. ej. no guardar listas vacías). */
  keep?: (value: T) => boolean;
}

export async function cached<T>(key: string, ttlSec: number, produce: () => Promise<T>, options: CacheOptions<T> = {}): Promise<T> {
  if (!options.fresh) {
    const hot = memory.get(key);
    if (hot && hot.expires > Date.now()) {
      memory.delete(key);
      memory.set(key, hot);
      return hot.value as T;
    }
    if (hot) memory.delete(key);
    const running = inflight.get(key);
    if (running) return running as Promise<T>;
  }
  const task: Promise<T> = Promise.resolve().then(async () => {
    const store = kv();
    if (!options.fresh && store.persistent) {
      const stored = await store.get<T>(key).catch(() => null);
      if (stored != null) {
        if (inflight.get(key) === task) remember(key, stored, ttlSec);
        return stored;
      }
    }
    const value = await produce();
    if (inflight.get(key) !== task || (options.keep && !options.keep(value))) return value;
    remember(key, value, ttlSec);
    if (store.persistent) void store.set(key, value, { ttlSec }).catch(() => undefined);
    return value;
  });
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    if (inflight.get(key) === task) inflight.delete(key);
  }
}

function remember(key: string, value: unknown, ttlSec: number) {
  memory.delete(key);
  if (memory.size >= MAX_MEMORY) memory.delete(memory.keys().next().value!);
  memory.set(key, { value, expires: Date.now() + Math.min(ttlSec, 6 * 3600) * 1000 });
}
