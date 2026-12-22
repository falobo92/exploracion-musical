import { encodeBridgeError } from '@shared/bridge';
import type { RelayHello, RelayLine } from '@shared/relay';
import { api } from './api';
import type { LinkSend } from './linkClient';

/**
 * Habla con tu computador a través de la web. Vercel corta cada respuesta antes de un minuto: aquí se vuelve a pedir
 * desde donde iba, y quien llama la ve entera, igual que por la red privada.
 */

const RESUMES = 5;
/** La web late cada 12 s mientras espera. */
const SILENCE = 30_000;
const headers = { 'Content-Type': 'application/json', 'x-atlas': '1' };

export const relayHello = () => api<RelayHello>('relay/hello');

const lost = () => new Error(encodeBridgeError('NETWORK', 'Tu computador dejó de contestar.'));

export const relaySend: LinkSend = async (_path, { body, signal }) => {
  const first = await fetch('/api/relay/call', { method: 'POST', credentials: 'same-origin', headers, body, signal });
  if (!first.ok || !first.body) {
    // La sesión terminó: que la app muestre la pantalla de acceso.
    if (first.status === 401) void api('session').catch(() => undefined);
    const { error } = (await first.json().catch(() => ({}))) as { error?: string };
    return Response.json({ message: error }, { status: first.status });
  }
  const text = new TextEncoder();
  const stop = new AbortController();
  const gone = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  let id = '';
  let next = 0;

  /** Lee una respuesta. `true`: llegó el final. */
  const read = async (res: Response, write: (chunk: Uint8Array) => void): Promise<boolean> => {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const quiet = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reader.cancel().catch(() => undefined), SILENCE);
    };
    try {
      for (;;) {
        quiet();
        const { done, value } = await reader.read();
        if (done) return false;
        const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
        rest = lines.pop() ?? '';
        for (const raw of lines) {
          if (!raw) continue;
          const line = JSON.parse(raw) as RelayLine;
          if ('id' in line) id = line.id;
          else if ('t' in line) {
            // Un trozo repetido al retomar no se escribe dos veces.
            if (line.n !== next) continue;
            next++;
            write(text.encode(line.t));
          } else if ('end' in line) return true;
          else if ('lost' in line) throw lost();
        }
      }
    } finally {
      clearTimeout(timer);
      void reader.cancel().catch(() => undefined);
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    cancel: () => stop.abort(),
    async start(controller) {
      const write = (chunk: Uint8Array) => {
        if (!gone.aborted) controller.enqueue(chunk);
      };
      try {
        let res: Response | null = first;
        for (let failures = 0; ; ) {
          const before = next;
          const from = res;
          res = null;
          if (from && (await read(from, write).catch((error: unknown) => {
            if (gone.aborted || (error as Error).message === lost().message) throw error;
            return false;
          }))) break;
          if (gone.aborted) throw lost();
          // Avanzar es buena señal: solo cuentan los cortes seguidos.
          if (next > before) failures = 0;
          if (!id || failures++ >= RESUMES) throw lost();
          if (failures > 1) await new Promise((r) => setTimeout(r, 500 * 2 ** failures));
          const again = await fetch('/api/relay/more', { method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify({ id, from: next }), signal: gone }).catch(() => null);
          if (again?.ok && again.body) res = again;
          else if (again && again.status < 500) throw lost();
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
};
