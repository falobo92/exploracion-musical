import { encodeBridgeError } from '@shared/bridge';
import { lineReader, type LinkChannel, type LinkLine } from '@shared/link';

/** Habla con el computador: cada llamada del puente es una petición, y la respuesta llega en líneas. */

export type LinkSend = (path: string, init: { method: 'GET' | 'POST'; body?: string; signal?: AbortSignal }) => Promise<Response>;

const offline = () => new Error(encodeBridgeError('NETWORK', 'Tu computador no contesta. Revisa que Atlas Sónico esté abierto en él.'));
/** El computador late cada 15 s: con este silencio, la conexión murió. */
const SILENCE = 40_000;
const RETRIES = 4;

export class LinkRejected extends Error {}

export class LinkClient {
  constructor(private readonly send: LinkSend, private readonly onOnline: (online: boolean) => void = () => undefined) {}

  async hello(): Promise<'ok' | 'rejected' | 'offline'> {
    try {
      const res = await this.send('/link/hello', { method: 'GET', signal: AbortSignal.timeout(6000) });
      return res.ok ? 'ok' : res.status === 401 ? 'rejected' : 'offline';
    } catch {
      return 'offline';
    }
  }

  async call<T>(channel: LinkChannel, args: unknown[], signal?: AbortSignal): Promise<T> {
    return (await this.#once(channel, args, signal)) as T;
  }

  /**
   * Una respuesta de la IA. Si se corta (cambiaste de red, se apagó la pantalla), se retoma con el mismo
   * identificador: el computador manda lo escrito desde el principio y aquí se salta lo que ya se vio.
   */
  async run<T>(args: [unknown, unknown, unknown, string], onDelta: (text: string) => void, signal?: AbortSignal): Promise<T> {
    let seen = 0;
    for (let attempt = 0; ; attempt++) {
      let skip = seen;
      try {
        return (await this.#once('ai.run', args, signal, (text) => {
          const fresh = text.slice(Math.min(skip, text.length));
          skip = Math.max(0, skip - text.length);
          if (!fresh) return;
          seen += fresh.length;
          onDelta(fresh);
        })) as T;
      } catch (error) {
        if (signal?.aborted || !(error instanceof Cut) || attempt >= RETRIES) throw error instanceof Cut ? offline() : error;
        await new Promise((r) => setTimeout(r, 700 * 2 ** attempt));
      }
    }
  }

  async #once(channel: LinkChannel, args: unknown[], signal?: AbortSignal, onDelta?: (text: string) => void): Promise<unknown> {
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), SILENCE);
    const stop = signal ? AbortSignal.any([signal, quiet.signal]) : quiet.signal;
    try {
      const res = await this.send(`/link/call?c=${channel}`, { method: 'POST', body: JSON.stringify({ channel, args: trimArgs(args) }), signal: stop }).catch((error: unknown) => {
        if (signal?.aborted) throw error;
        this.onOnline(false);
        throw new Cut();
      });
      if (!res.ok) {
        const { message } = (await res.json().catch(() => ({}))) as { message?: string };
        if (res.status === 401) throw new LinkRejected(encodeBridgeError('NOT_LOGGED_IN', message ?? 'Este teléfono no está emparejado.'));
        // Tailscale contesta 502 cuando Atlas está cerrado en el computador.
        if (res.status >= 502 && res.status <= 504) {
          this.onOnline(false);
          throw offline();
        }
        throw new Error(encodeBridgeError('UPSTREAM', message ?? `El computador respondió ${res.status}.`));
      }
      this.onOnline(true);
      let last: LinkLine | null = null;
      const lines = lineReader((line) => {
        if ('delta' in line) onDelta?.(line.delta);
        else if ('ok' in line) last = line;
      });
      const reader = res.body!.getReader();
      const text = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          clearTimeout(timer);
          timer = setTimeout(() => quiet.abort(), SILENCE);
          lines.push(text.decode(value, { stream: true }));
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      lines.end();
      const end = last as LinkLine | null;
      if (!end || !('ok' in end)) throw new Cut();
      if (!end.ok) throw new Error(end.message);
      return end.value;
    } catch (error) {
      if (signal?.aborted) throw new Error(encodeBridgeError('UNKNOWN', 'cancelado'));
      if (error instanceof Cut && !onDelta) throw offline();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** La conexión se cortó antes del resultado. */
class Cut extends Error {}

/** JSON convierte `undefined` en `null`: los argumentos vacíos del final se quitan para que valgan los de fábrica. */
function trimArgs(args: unknown[]): unknown[] {
  let end = args.length;
  while (end && args[end - 1] === undefined) end--;
  return args.slice(0, end);
}
