/**
 * Almacén en memoria para el bundle de iPhone: evita empaquetar clientes REST de Upstash Redis
 * cuando `server/keys`, `server/compat`, `server/gemini` o `server/cache` corren en el teléfono.
 */
import type { Kv } from '../../../../../server/store';

class PhoneMemoryKv implements Kv {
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

  #makeRoom(key: string): void {
    if (this.#data.has(key) || this.#data.size < 1000) return;
    for (const existing of this.#data.keys()) this.#alive(existing);
    if (this.#data.size >= 1000) this.#data.delete(this.#data.keys().next().value!);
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
    const current = entry ? (JSON.parse(entry.value) as T) : null;
    if ((current?.rev ?? 0) !== baseRev) return { ok: false, current };
    await this.set(key, value);
    return { ok: true };
  }

  async rotateCredential(key: string, value: unknown, generationKey: string, generation: number): Promise<boolean> {
    const current = this.#alive(generationKey);
    if (Number(current?.value ?? 0) !== generation) return false;
    await Promise.all([this.set(key, value), this.hit(generationKey)]);
    return true;
  }

  async reserveLogin(): Promise<number> {
    return 0;
  }

  async completeLogin(): Promise<void> {}

  async del(key: string): Promise<void> {
    this.#data.delete(key);
  }
}

let instance: Kv | null = null;
export const kv = (): Kv => (instance ??= new PhoneMemoryKv());
export const setKv = (value: Kv | null): void => { instance = value; };
export const setKvForTests = setKv;
export const memoryKv = (): Kv => new PhoneMemoryKv();
