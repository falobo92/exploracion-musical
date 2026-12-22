/**
 * Lo que el puente guarda en Redis, siempre con caducidad: quién es el computador, los pedidos que esperan y las
 * respuestas a medio leer. Las listas son la verdad; el aviso (`ring`) solo evita estar preguntando.
 */
export interface RelayStore {
  adopt(desk: string): Promise<void>;
  drop(): Promise<void>;
  /** Recoge los pedidos y deja dicho que el computador está. `null`: ese computador ya no es el de esta cuenta. */
  take(hash: string, seenSec: number): Promise<{ wanted: boolean; jobs: string[] } | null>;
  /** Guarda trozos de una respuesta desde la posición `from`; los repetidos se saltan. */
  push(hash: string, id: string, from: number, items: string[]): Promise<boolean>;
  look(wantedSec: number): Promise<{ desk: string | null; online: boolean }>;
  /** `false`: el computador no está. Con `wantedSec` 0 no lo mantiene despierto. */
  ask(job: string, wantedSec: number): Promise<boolean>;
  read(id: string, from: number): Promise<string[]>;
  clear(id: string): Promise<void>;
  ring(bell: string): Promise<void>;
  /** Avisa cada vez que suena, hasta que se corte `signal`. Vuelve cuando ya está escuchando. */
  listen(bell: string, onRing: () => void, signal: AbortSignal): Promise<void>;
}

const PREFIX = 'atlas:relay:';
const DESK = `${PREFIX}desk`;
const SEEN = `${PREFIX}seen`;
const WANTED = `${PREFIX}wanted`;
const JOBS = `${PREFIX}jobs`;
const out = (id: string) => `${PREFIX}out:${id}`;
export const JOBS_BELL = 'jobs';

const JOBS_TTL = 60;
const OUT_TTL = 300;
const HASH = 43;

/** El computador se guarda como «huella|nombre»: la huella SHA-256 en base64url mide siempre 43. */
export const OWN = `string.sub(redis.call('GET', KEYS[1]) or '', 1, ${HASH}) == ARGV[1]`;
export const TAKE = `
  if not (${OWN}) then return false end
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
  local jobs = redis.call('LRANGE', KEYS[4], 0, -1)
  if #jobs > 0 then redis.call('DEL', KEYS[4]) end
  return {redis.call('EXISTS', KEYS[3]), jobs}
`;
export const PUSH = `
  if not (${OWN}) then return 0 end
  local have = redis.call('LLEN', KEYS[2])
  local from = tonumber(ARGV[2])
  for i = 4, #ARGV do
    if from + i - 4 >= have then redis.call('RPUSH', KEYS[2], ARGV[i]) end
  end
  redis.call('EXPIRE', KEYS[2], ARGV[3])
  return 1
`;
export const LOOK = `
  redis.call('SET', KEYS[3], '1', 'EX', ARGV[1])
  return {redis.call('GET', KEYS[1]) or '', redis.call('EXISTS', KEYS[2])}
`;
export const ASK = `
  if redis.call('EXISTS', KEYS[1]) == 0 or redis.call('EXISTS', KEYS[2]) == 0 then return 0 end
  if tonumber(ARGV[2]) > 0 then redis.call('SET', KEYS[3], '1', 'EX', ARGV[2]) end
  redis.call('RPUSH', KEYS[4], ARGV[1])
  redis.call('EXPIRE', KEYS[4], ARGV[3])
  return 1
`;

type Command = <T>(...args: Array<string | number>) => Promise<T>;

export class UpstashRelay implements RelayStore {
  constructor(private readonly url: string, private readonly token: string, private readonly command: Command) {}

  async adopt(desk: string) {
    await this.command('SET', DESK, desk);
    await this.command('DEL', JOBS);
  }

  async drop() {
    await this.command('DEL', DESK, SEEN, JOBS);
  }

  async take(hash: string, seenSec: number) {
    const result = await this.command<[number, string[]] | null>('EVAL', TAKE, 4, DESK, SEEN, WANTED, JOBS, hash, seenSec);
    if (!result) return null;
    if (!Array.isArray(result) || !Array.isArray(result[1])) throw new Error('Respuesta inválida de Redis');
    return { wanted: result[0] === 1, jobs: result[1] };
  }

  async push(hash: string, id: string, from: number, items: string[]) {
    return (await this.command<number>('EVAL', PUSH, 2, DESK, out(id), hash, from, OUT_TTL, ...items)) === 1;
  }

  async look(wantedSec: number) {
    const [desk, seen] = await this.command<[string, number]>('EVAL', LOOK, 3, DESK, SEEN, WANTED, wantedSec);
    return { desk: desk || null, online: Boolean(desk) && seen === 1 };
  }

  async ask(job: string, wantedSec: number) {
    return (await this.command<number>('EVAL', ASK, 4, DESK, SEEN, WANTED, JOBS, job, wantedSec, JOBS_TTL)) === 1;
  }

  read(id: string, from: number) {
    return this.command<string[]>('LRANGE', out(id), from, -1);
  }

  async clear(id: string) {
    await this.command('DEL', out(id));
  }

  async ring(bell: string) {
    await this.command('PUBLISH', PREFIX + bell, '1');
  }

  async listen(bell: string, onRing: () => void, signal: AbortSignal) {
    const res = await fetch(`${this.url}/subscribe/${encodeURIComponent(PREFIX + bell)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'text/event-stream' },
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Redis respondió ${res.status}`);
    const reader = res.body.getReader();
    const text = new TextDecoder();
    let rest = '';
    // La primera línea («subscribe,…») confirma que ya se escucha.
    await new Promise<void>((ready, fail) => {
      void (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = (rest + text.decode(value, { stream: true })).split('\n');
          rest = lines.pop() ?? '';
          for (const line of lines) {
            if (/^data:\s*subscribe,/.test(line)) ready();
            else if (/^data:\s*message,/.test(line)) onRing();
          }
        }
        fail(new Error('Redis cerró el aviso'));
      })().catch(fail);
    });
  }
}

/** Para el servidor de desarrollo y las pruebas: lo mismo, en este proceso. */
export class MemoryRelay implements RelayStore {
  #values = new Map<string, { value: string; expires: number }>();
  #lists = new Map<string, { items: string[]; expires: number }>();
  #bells = new Map<string, Set<() => void>>();

  #get(key: string) {
    const entry = this.#values.get(key);
    return entry && entry.expires > Date.now() ? entry.value : null;
  }
  #set(key: string, value: string, seconds = Infinity) {
    this.#values.set(key, { value, expires: Date.now() + seconds * 1000 });
  }
  #list(key: string) {
    const entry = this.#lists.get(key);
    return entry && entry.expires > Date.now() ? entry.items : [];
  }
  #owns = (hash: string) => (this.#get(DESK) ?? '').slice(0, HASH) === hash;

  async adopt(desk: string) {
    this.#set(DESK, desk);
    this.#lists.delete(JOBS);
  }
  async drop() {
    this.#values.delete(DESK);
    this.#values.delete(SEEN);
    this.#lists.delete(JOBS);
  }
  async take(hash: string, seenSec: number) {
    if (!this.#owns(hash)) return null;
    this.#set(SEEN, '1', seenSec);
    const jobs = this.#list(JOBS);
    this.#lists.delete(JOBS);
    return { wanted: this.#get(WANTED) !== null, jobs };
  }
  async push(hash: string, id: string, from: number, items: string[]) {
    if (!this.#owns(hash)) return false;
    const have = this.#list(out(id));
    this.#lists.set(out(id), { items: [...have, ...items.filter((_, i) => from + i >= have.length)], expires: Date.now() + OUT_TTL * 1000 });
    return true;
  }
  async look(wantedSec: number) {
    this.#set(WANTED, '1', wantedSec);
    const desk = this.#get(DESK);
    return { desk, online: desk !== null && this.#get(SEEN) !== null };
  }
  async ask(job: string, wantedSec: number) {
    if (this.#get(DESK) === null || this.#get(SEEN) === null) return false;
    if (wantedSec > 0) this.#set(WANTED, '1', wantedSec);
    this.#lists.set(JOBS, { items: [...this.#list(JOBS), job], expires: Date.now() + JOBS_TTL * 1000 });
    return true;
  }
  async read(id: string, from: number) {
    return this.#list(out(id)).slice(from);
  }
  async clear(id: string) {
    this.#lists.delete(out(id));
  }
  async ring(bell: string) {
    for (const ring of this.#bells.get(bell) ?? []) ring();
  }
  async listen(bell: string, onRing: () => void, signal: AbortSignal) {
    const all = this.#bells.get(bell) ?? new Set();
    this.#bells.set(bell, all.add(onRing));
    signal.addEventListener('abort', () => all.delete(onRing), { once: true });
  }
}
