/**
 * Almacén clave-valor del servidor web.
 *
 * Si conectas una base Redis de Upstash al proyecto en Vercel (Storage → Upstash → Redis),
 * Vercel añade solo sus variables y aquí se usan: guarda tu contraseña, la clave que firma
 * las sesiones, tu biblioteca sincronizada y una caché compartida de búsquedas.
 * Sin Redis todo vive en la memoria de la función (se pierde al reiniciarse).
 */

export interface Kv {
  /** true si los datos sobreviven a reinicios (Redis conectado). */
  readonly persistent: boolean;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, options?: { ttlSec?: number; onlyIfMissing?: boolean }): Promise<boolean>;
  /** Incrementa un contador que caduca a los `ttlSec` segundos de su primer uso. */
  hit(key: string, ttlSec: number): Promise<number>;
  del(key: string): Promise<void>;
}

class MemoryKv implements Kv {
  readonly persistent = false;
  #data = new Map<string, { value: string; expires: number }>();

  #alive(key: string) {
    const entry = this.#data.get(key);
    if (!entry) return null;
    if (entry.expires && entry.expires < Date.now()) {
      this.#data.delete(key);
      return null;
    }
    return entry;
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.#alive(key);
    return entry ? (JSON.parse(entry.value) as T) : null;
  }

  async set(key: string, value: unknown, options: { ttlSec?: number; onlyIfMissing?: boolean } = {}): Promise<boolean> {
    if (options.onlyIfMissing && this.#alive(key)) return false;
    if (this.#data.size > 2000) this.#data.delete(this.#data.keys().next().value!);
    this.#data.set(key, { value: JSON.stringify(value), expires: options.ttlSec ? Date.now() + options.ttlSec * 1000 : 0 });
    return true;
  }

  async hit(key: string, ttlSec: number): Promise<number> {
    const entry = this.#alive(key);
    const next = (entry ? Number(JSON.parse(entry.value)) : 0) + 1;
    this.#data.set(key, { value: String(next), expires: entry?.expires || Date.now() + ttlSec * 1000 });
    return next;
  }

  async del(key: string): Promise<void> {
    this.#data.delete(key);
  }
}

/** Cliente mínimo de la API REST de Upstash (sin dependencias). */
class UpstashKv implements Kv {
  readonly persistent = true;
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  async #call<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.url}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`Redis respondió ${res.status}`);
    return (await res.json()) as T;
  }

  async #command<T>(...args: Array<string | number>): Promise<T> {
    const data = await this.#call<{ result?: T; error?: string }>('', args);
    if (data.error) throw new Error(`Redis: ${data.error}`);
    return data.result as T;
  }

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.#command<string | null>('GET', key);
    return raw == null ? null : (JSON.parse(raw) as T);
  }

  async set(key: string, value: unknown, options: { ttlSec?: number; onlyIfMissing?: boolean } = {}): Promise<boolean> {
    const args: Array<string | number> = ['SET', key, JSON.stringify(value)];
    if (options.ttlSec) args.push('EX', Math.max(1, Math.round(options.ttlSec)));
    if (options.onlyIfMissing) args.push('NX');
    return (await this.#command<string | null>(...args)) === 'OK';
  }

  async hit(key: string, ttlSec: number): Promise<number> {
    const results = await this.#call<Array<{ result?: unknown; error?: string }>>('/pipeline', [
      ['SET', key, '0', 'EX', ttlSec, 'NX'],
      ['INCR', key],
    ]);
    return Number(results[1]?.result ?? 1);
  }

  async del(key: string): Promise<void> {
    await this.#command('DEL', key);
  }
}

let instance: Kv | null = null;

export function kv(): Kv {
  if (instance) return instance;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  instance = url && token ? new UpstashKv(url.replace(/\/$/, ''), token) : new MemoryKv();
  return instance;
}

/** Solo para pruebas. */
export function setKvForTests(value: Kv | null): void {
  instance = value;
}

export function memoryKv(): Kv {
  return new MemoryKv();
}
