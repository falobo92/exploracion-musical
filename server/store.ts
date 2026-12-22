import { MemoryRelay, UpstashRelay, type RelayStore } from './relayStore';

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
  /** Equipo propio (escritorio): solo valen las claves pegadas en Ajustes, no las variables de entorno ajenas. */
  readonly ownKeysOnly?: boolean;
  /** Mensajes entre la web y tu computador. */
  readonly relay?: RelayStore;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, options?: { ttlSec?: number; onlyIfMissing?: boolean }): Promise<boolean>;
  /** Incrementa un contador que caduca a los `ttlSec` segundos de su primer uso. */
  hit(key: string, ttlSec?: number): Promise<number>;
  /** Guarda un documento versionado solo si su revisión sigue siendo la esperada. */
  writeRevision<T extends { rev: number }>(key: string, baseRev: number, value: T): Promise<{ ok: true } | { ok: false; current: T | null }>;
  /** Actualiza la credencial e invalida las sesiones en la misma operación. */
  rotateCredential(key: string, value: unknown, generationKey: string, generation: number): Promise<boolean>;
  /** Reserva un intento en dos ventanas de límite, o devuelve los segundos de espera. */
  reserveLogin(ip: LoginLimit, global: LoginLimit): Promise<number>;
  completeLogin(ipKey: string, globalKey: string): Promise<void>;
  del(key: string): Promise<void>;
}

interface LoginLimit { key: string; max: number; ttlSec: number }

class MemoryKv implements Kv {
  readonly persistent = false;
  readonly relay = new MemoryRelay();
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

  #makeRoom(key: string): void {
    if (this.#data.has(key) || this.#data.size < 2000) return;
    for (const existing of this.#data.keys()) this.#alive(existing);
    if (this.#data.size >= 2000) this.#data.delete(this.#data.keys().next().value!);
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.#alive(key);
    return entry ? (JSON.parse(entry.value) as T) : null;
  }

  async set(key: string, value: unknown, options: { ttlSec?: number; onlyIfMissing?: boolean } = {}): Promise<boolean> {
    if (options.onlyIfMissing && this.#alive(key)) return false;
    this.#makeRoom(key);
    this.#data.set(key, { value: JSON.stringify(value), expires: options.ttlSec ? Date.now() + options.ttlSec * 1000 : 0 });
    return true;
  }

  async hit(key: string, ttlSec?: number): Promise<number> {
    const entry = this.#alive(key);
    const next = (entry ? Number(JSON.parse(entry.value)) : 0) + 1;
    this.#makeRoom(key);
    this.#data.set(key, { value: String(next), expires: entry?.expires || (ttlSec ? Date.now() + ttlSec * 1000 : 0) });
    return next;
  }

  async writeRevision<T extends { rev: number }>(key: string, baseRev: number, value: T): Promise<{ ok: true } | { ok: false; current: T | null }> {
    const entry = this.#alive(key);
    const current = entry ? JSON.parse(entry.value) as T : null;
    if ((current?.rev ?? 0) !== baseRev) return { ok: false, current };
    await this.set(key, value);
    return { ok: true };
  }

  async rotateCredential(key: string, value: unknown, generationKey: string, generation: number): Promise<boolean> {
    const current = this.#alive(generationKey);
    if (Number(current?.value ?? 0) !== generation) return false;
    // Ambos cambios son síncronos en memoria y no ceden el turno a otras peticiones.
    const saved = this.set(key, value);
    const incremented = this.hit(generationKey);
    await Promise.all([saved, incremented]);
    return true;
  }

  async reserveLogin(ip: LoginLimit, global: LoginLimit): Promise<number> {
    for (const limit of [ip, global]) {
      if (Number(this.#alive(limit.key)?.value ?? 0) >= limit.max) return limit.ttlSec;
    }
    await Promise.all([this.hit(ip.key, ip.ttlSec), this.hit(global.key, global.ttlSec)]);
    return 0;
  }

  async completeLogin(ipKey: string, globalKey: string): Promise<void> {
    this.#data.delete(ipKey);
    const global = this.#alive(globalKey);
    if (global && Number(global.value) > 0) global.value = String(Number(global.value) - 1);
  }

  async del(key: string): Promise<void> {
    this.#data.delete(key);
  }
}

/** Cliente mínimo de la API REST de Upstash (sin dependencias). */
class UpstashKv implements Kv {
  readonly persistent = true;
  readonly relay: RelayStore;
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {
    this.relay = new UpstashRelay(url, token, (...args) => this.#command(...args));
  }

  async #call<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.url}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    }).catch((error: unknown) => {
      throw new Error(`Redis no contesta: ${(error as Error)?.message}`);
    });
    if (!res.ok) throw new Error(`Redis respondió ${res.status}`);
    return (await res.json()) as T;
  }

  async #command<T>(...args: Array<string | number>): Promise<T> {
    const data = await this.#call<{ result?: T; error?: string }>('', args);
    if (!data || typeof data !== 'object') throw new Error('Respuesta inválida de Redis');
    if (data.error) throw new Error(`Redis: ${data.error}`);
    if (!Object.hasOwn(data, 'result')) throw new Error('Respuesta inválida de Redis');
    return data.result as T;
  }

  async #integer(...args: Array<string | number>): Promise<number> {
    const result = await this.#command<number>(...args);
    if (!Number.isSafeInteger(result)) throw new Error('Respuesta inválida de Redis');
    return result;
  }

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.#command<string | null>('GET', key);
    if (raw === null) return null;
    if (typeof raw !== 'string') throw new Error('Respuesta inválida de Redis');
    return JSON.parse(raw) as T;
  }

  async set(key: string, value: unknown, options: { ttlSec?: number; onlyIfMissing?: boolean } = {}): Promise<boolean> {
    const args: Array<string | number> = ['SET', key, JSON.stringify(value)];
    if (options.ttlSec) args.push('EX', Math.max(1, Math.round(options.ttlSec)));
    if (options.onlyIfMissing) args.push('NX');
    const result = await this.#command<string | null>(...args);
    if (result !== 'OK' && !(result === null && options.onlyIfMissing)) throw new Error('Respuesta inválida de Redis');
    return result === 'OK';
  }

  async hit(key: string, ttlSec?: number): Promise<number> {
    if (!ttlSec) return this.#integer('INCR', key);
    return this.#integer('EVAL', `
      local next = redis.call('INCR', KEYS[1])
      if next == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
      return next
    `, 1, key, ttlSec);
  }

  async writeRevision<T extends { rev: number }>(key: string, baseRev: number, value: T): Promise<{ ok: true } | { ok: false; current: T | null }> {
    // La lectura, comprobación y escritura ocurren juntas, incluso entre instancias de Vercel.
    const result = await this.#command<[number, string]>('EVAL', `
      local current = redis.call('GET', KEYS[1])
      local rev = current and cjson.decode(current).rev or 0
      if rev ~= tonumber(ARGV[1]) then return {0, current or ''} end
      redis.call('SET', KEYS[1], ARGV[2])
      return {1, ''}
    `, 1, key, baseRev, JSON.stringify(value));
    if (!Array.isArray(result) || result.length !== 2 || ![0, 1].includes(result[0]) || typeof result[1] !== 'string') throw new Error('Respuesta inválida de Redis');
    const [written, current] = result;
    return written === 1 ? { ok: true } : { ok: false, current: current ? JSON.parse(current) as T : null };
  }

  async rotateCredential(key: string, value: unknown, generationKey: string, generation: number): Promise<boolean> {
    const written = await this.#integer('EVAL', `
      local current = tonumber(redis.call('GET', KEYS[2]) or '0')
      if current ~= tonumber(ARGV[1]) then return 0 end
      redis.call('SET', KEYS[1], ARGV[2])
      redis.call('INCR', KEYS[2])
      return 1
    `, 2, key, generationKey, generation, JSON.stringify(value));
    if (written !== 0 && written !== 1) throw new Error('Respuesta inválida de Redis');
    return written === 1;
  }

  async reserveLogin(ip: LoginLimit, global: LoginLimit): Promise<number> {
    const retryAfter = await this.#integer('EVAL', `
      if tonumber(redis.call('GET', KEYS[1]) or '0') >= tonumber(ARGV[1]) then return tonumber(ARGV[2]) end
      if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[3]) then return tonumber(ARGV[4]) end
      redis.call('SET', KEYS[1], '0', 'EX', ARGV[2], 'NX')
      redis.call('SET', KEYS[2], '0', 'EX', ARGV[4], 'NX')
      redis.call('INCR', KEYS[1])
      redis.call('INCR', KEYS[2])
      return 0
    `, 2, ip.key, global.key, ip.max, ip.ttlSec, global.max, global.ttlSec);
    if (retryAfter !== 0 && retryAfter !== ip.ttlSec && retryAfter !== global.ttlSec) throw new Error('Respuesta inválida de Redis');
    return retryAfter;
  }

  async completeLogin(ipKey: string, globalKey: string): Promise<void> {
    await this.#command('EVAL', `
      redis.call('DEL', KEYS[1])
      if tonumber(redis.call('GET', KEYS[2]) or '0') > 0 then redis.call('DECR', KEYS[2]) end
      return 1
    `, 2, ipKey, globalKey);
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

/** El escritorio pone aquí su propio almacén. */
export function setKv(value: Kv | null): void {
  instance = value;
}

export const setKvForTests = setKv;

export function memoryKv(): Kv {
  return new MemoryKv();
}
