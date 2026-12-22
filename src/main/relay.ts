import { isLinkChannel, type LinkLine } from '@shared/link';
import { IDLE_WAIT, RELAY_BEAT, RELAY_CHUNK, RELAY_CHUNKS, type RelayJob, type RelayReply, type RelayStatus, type RelayWait } from '@shared/relay';
import type { LinkCalls } from './linkCalls';

/**
 * Este computador, unido a la web. No abre ninguna puerta: es él quien pregunta si hay algo que hacer, y solo
 * atiende lo de `LINK_CHANNELS`, igual que con la red privada.
 */

/** El texto de la IA se junta un momento antes de mandarlo: cada envío cuenta para el límite gratis. */
const GATHER = 600;
const RETRY = [2000, 5000, 15_000, 30_000, 60_000];
/** La web contesta antes de 25 s; más que esto es una conexión muerta. */
const PATIENCE = 40_000;

export class RelayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface RelayAgentOptions {
  url: string;
  token: string;
  calls: LinkCalls;
  onState: (state: RelayStatus['state']) => void;
  fetch?: typeof fetch;
  idle?: number;
}

/** Solo https: por aquí viajan la contraseña y el token. */
export function relayUrl(input: string): string {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new RelayError('Esa dirección no es válida.', 0);
  }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new RelayError('La dirección tiene que empezar con https://.', 0);
  return url.origin;
}

async function post<T>(web: typeof fetch, url: string, body: unknown, options: { token?: string; signal?: AbortSignal } = {}): Promise<T> {
  const patience = AbortSignal.timeout(PATIENCE);
  let res: Response;
  try {
    res = await web(url, {
      method: 'POST',
      // Una redirección podría llevarse el token a otra parte.
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Atlas': '1', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
      body: JSON.stringify(body),
      signal: options.signal ? AbortSignal.any([options.signal, patience]) : patience,
    });
  } catch {
    throw new RelayError('No pude llegar a la web. Revisa tu conexión y la dirección.', 0);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new RelayError(data?.error ?? 'Esa dirección no contesta como Atlas Sónico. Revísala.', res.status);
  return data;
}

export const relayLogin = (url: string, user: string, password: string, name: string, web: typeof fetch = fetch) =>
  post<{ token: string; user: string }>(web, `${url}/api/relay/desk/login`, { user, password, name });

export const relayLeave = (url: string, token: string, web: typeof fetch = fetch) => post(web, `${url}/api/relay/desk/leave`, {}, { token });

export class RelayAgent {
  #stop = new AbortController();
  #web: typeof fetch;

  constructor(private readonly options: RelayAgentOptions) {
    this.#web = options.fetch ?? fetch;
  }

  start(): void {
    void this.#loop();
  }

  stop(): void {
    this.#stop.abort();
    this.options.calls.drop();
  }

  async #loop(): Promise<void> {
    const { signal } = this.#stop;
    let failures = 0;
    // La primera vez, y tras un corte, se contesta al instante: así se sabe enseguida si hay conexión.
    let hold = false;
    while (!signal.aborted) {
      let pause = 0;
      try {
        const { wanted, jobs } = await this.#post<RelayWait>('wait', { hold });
        failures = 0;
        const settled = hold;
        hold = true;
        this.options.onState('online');
        for (const job of jobs) void this.#work(job);
        if (!wanted && settled) pause = this.options.idle ?? IDLE_WAIT;
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RelayError && error.status === 401) return this.options.onState('rejected');
        hold = false;
        // Un tropiezo suelto no es estar sin conexión.
        if (failures > 0) this.options.onState('offline');
        pause = RETRY[Math.min(failures++, RETRY.length - 1)];
      }
      if (pause) await sleep(pause, signal);
    }
  }

  async #work(job: RelayJob): Promise<void> {
    const { signal } = this.#stop;
    const reply = new Reply((body) => this.#post('reply', body), job.id, signal);
    const write = (line: LinkLine) => reply.write(`${JSON.stringify(line)}\n`, !('delta' in line));
    // Lo primero es decir que se recibió: hacerlo puede tardar.
    write({ beat: 1 });
    if (!isLinkChannel(job.channel) || !Array.isArray(job.args)) write({ ok: false, message: 'Petición desconocida.' });
    else await this.options.calls.run('web', job.channel, job.args, write, signal, RELAY_BEAT).catch(() => undefined);
    await reply.end();
  }

  #post<T>(path: 'wait' | 'reply', body: unknown): Promise<T> {
    return post<T>(this.#web, `${this.options.url}/api/relay/desk/${path}`, body, { token: this.options.token, signal: this.#stop.signal });
  }
}

/** Manda una respuesta por trozos, en orden y sin duplicar si hay que repetir un envío. */
class Reply {
  #text = '';
  #sent = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #turn: Promise<void> = Promise.resolve();
  #lost = false;

  constructor(private readonly send: (reply: RelayReply) => Promise<unknown>, private readonly id: string, private readonly signal: AbortSignal) {}

  write(text: string, now: boolean): void {
    this.#text += text;
    if (now || this.#text.length >= RELAY_CHUNK) void this.#flush();
    else this.#timer ??= setTimeout(() => void this.#flush(), GATHER);
  }

  end(): Promise<void> {
    return this.#flush(true);
  }

  #flush(end = false): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#turn = this.#turn.then(async () => {
      const chunks: string[] = [];
      for (let i = 0; i < this.#text.length; i += RELAY_CHUNK) chunks.push(this.#text.slice(i, i + RELAY_CHUNK));
      this.#text = '';
      for (let i = 0; i < chunks.length || (end && i === 0); i += RELAY_CHUNKS) {
        const items = chunks.slice(i, i + RELAY_CHUNKS);
        await this.#deliver({ id: this.id, from: this.#sent, items, end: end && i + RELAY_CHUNKS >= chunks.length });
        this.#sent += items.length;
      }
    });
    return this.#turn;
  }

  async #deliver(reply: RelayReply): Promise<void> {
    for (let attempt = 0; attempt < 3 && !this.#lost && !this.signal.aborted; attempt++) {
      try {
        await this.send(reply);
        return;
      } catch (error) {
        const status = error instanceof RelayError ? error.status : 0;
        if (status >= 400 && status < 500) break;
        await sleep(700 * 2 ** attempt, this.signal);
      }
    }
    // Con un trozo perdido el resto no se entiende: el teléfono lo nota por el silencio.
    this.#lost = true;
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}
