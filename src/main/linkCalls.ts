import { createHash } from 'node:crypto';
import type { LinkChannel, LinkLine } from '@shared/link';

/** Hace en este equipo lo que pide un teléfono, venga por la red privada o por la web. */

/** Una respuesta de la IA sigue viva este rato si el teléfono se apaga a la mitad: al volver, la recoge. */
const ORPHAN = 3 * 60_000;
const KEEP_DONE = 5 * 60_000;

export interface LinkCallsOptions {
  call: (channel: LinkChannel, args: unknown[], onDelta: (text: string) => void) => Promise<unknown>;
  /** Hay (o ya no hay) una petición en curso: el equipo no debe dormirse a la mitad. */
  onBusy?: (busy: boolean) => void;
}

/** Una respuesta de la IA en marcha: la puede leer más de una conexión, una tras otra. */
interface Job {
  text: string;
  done?: LinkLine;
  readers: Set<(line: LinkLine) => void>;
  timer?: ReturnType<typeof setTimeout>;
}

export class LinkCalls {
  #jobs = new Map<string, Job>();
  #busy = 0;

  constructor(private readonly options: LinkCallsOptions) {}

  get busy(): boolean {
    return this.#busy > 0;
  }

  /** `write` recibe las líneas de la respuesta; late cada `beat` ms para que nadie la dé por muerta. */
  async run(device: string, channel: LinkChannel, args: unknown[], write: (line: LinkLine) => void, gone: AbortSignal, beat: number): Promise<void> {
    const timer = setInterval(() => write({ beat: 1 }), beat);
    if (this.#busy++ === 0) this.options.onBusy?.(true);
    try {
      const streamId = channel === 'ai.run' && typeof args[3] === 'string' && /^[\w-]{4,60}$/.test(args[3]) ? args[3] : null;
      if (streamId) await this.#follow(`${device}:${streamId}`, args, write, gone);
      else {
        // Los identificadores de tareas son de cada teléfono: no puede detener las de la ventana.
        const key = `${device}:${String(args[0])}`;
        if (channel === 'ai.cancel') {
          const job = this.#jobs.get(key);
          if (job) this.#drop(key, job);
        }
        const safeArgs = channel === 'ai.run' ? [args[0], args[1], args[2], undefined] : channel === 'ai.cancel' ? [ownId(key)] : args;
        write(await settle(this.options.call(channel, safeArgs, () => undefined)));
      }
    } finally {
      clearInterval(timer);
      if (--this.#busy === 0) this.options.onBusy?.(false);
    }
  }

  /** Detiene lo que estaba haciendo un teléfono, o todos. */
  drop(device?: string): void {
    for (const [key, job] of this.#jobs) if (device === undefined || key.startsWith(`${device}:`)) this.#drop(key, job);
  }

  /** Empieza una respuesta de la IA, o se suma a la que ya estaba en marcha con ese identificador. */
  async #follow(key: string, args: unknown[], write: (line: LinkLine) => void, gone: AbortSignal): Promise<void> {
    let job = this.#jobs.get(key);
    if (!job) {
      const started: Job = { text: '', readers: new Set() };
      job = started;
      this.#jobs.set(key, started);
      const run = this.options.call('ai.run', [args[0], args[1], args[2], ownId(key)], (text) => {
        started.text += text;
        for (const read of started.readers) read({ delta: text });
      });
      void settle(run).then((line) => {
        started.done = line;
        for (const read of started.readers) read(line);
        if (started.timer) clearTimeout(started.timer);
        started.timer = setTimeout(() => this.#jobs.delete(key), KEEP_DONE);
      });
    }
    // Lo que ya haya escrito, también si contestó antes de que alguien escuchara.
    if (job.text) write({ delta: job.text });
    if (job.timer && !job.done) {
      clearTimeout(job.timer);
      job.timer = undefined;
    }
    if (job.done) return write(job.done);
    const current = job;
    await new Promise<void>((resolve) => {
      const read = (line: LinkLine) => {
        write(line);
        if ('ok' in line) finish();
      };
      const finish = () => {
        current.readers.delete(read);
        gone.removeEventListener('abort', leave);
        resolve();
      };
      const leave = () => {
        finish();
        // Nadie escucha: si no vuelve pronto, no se sigue gastando.
        if (!current.done && !current.readers.size) current.timer = setTimeout(() => this.#drop(key, current), ORPHAN);
      };
      current.readers.add(read);
      if (gone.aborted) leave();
      else gone.addEventListener('abort', leave, { once: true });
    });
  }

  #drop(key: string, job: Job): void {
    if (job.timer) clearTimeout(job.timer);
    this.#jobs.delete(key);
    if (!job.done) void Promise.resolve(this.options.call('ai.cancel', [ownId(key)], () => undefined)).catch(() => undefined);
  }
}

/** `aiRun` acepta identificadores cortos y sin signos: la huella de «teléfono + tarea» no choca con otra. */
const ownId = (key: string) => `link-${createHash('sha256').update(key).digest('base64url').slice(0, 24)}`;

const settle = (job: Promise<unknown>): Promise<LinkLine> =>
  job.then((value): LinkLine => ({ ok: true, value: value ?? null }), (error: unknown): LinkLine => ({ ok: false, message: error instanceof Error ? error.message : String(error) }));
