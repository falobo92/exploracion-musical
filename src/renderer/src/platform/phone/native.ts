import type { NativeCall, NativeEvent, NativeFetch, NativeHead } from '@shared/native';

/** El otro lado del puente: lo que contesta la capa nativa del iPhone. */

declare global {
  interface Window {
    webkit?: { messageHandlers?: { atlas?: { postMessage(message: unknown): Promise<unknown> } } };
    __atlasNative?: (event: NativeEvent) => void;
  }
}

export const native = <T,>(call: NativeCall): Promise<T> => window.webkit!.messageHandlers!.atlas!.postMessage(call) as Promise<T>;

const listeners = new Set<(event: NativeEvent) => void>();
const bodies = new Map<string, ReadableStreamDefaultController<Uint8Array>>();

export function onNative(listener: (event: NativeEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export function listenNative(): void {
  window.__atlasNative = (event) => {
    if (event.type === 'chunk') return void bodies.get(event.id)?.enqueue(bytes(event.data));
    if (event.type === 'end' || event.type === 'fail') {
      const body = bodies.get(event.id);
      bodies.delete(event.id);
      if (event.type === 'end') body?.close();
      else body?.error(new TypeError(event.message));
      return;
    }
    for (const listener of listeners) listener(event);
  };
}

let counter = 0;

/** `fetch` a través de la red del teléfono: sin límites de origen, y con tu sesión si se pide. */
export async function nativeFetch(input: RequestInfo | URL, init: RequestInit = {}, auth?: NativeFetch['auth']): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = request ? request.url : String(input);
  const signal = init.signal ?? request?.signal;
  signal?.throwIfAborted();
  const id = `f${++counter}`;
  const headers = Object.fromEntries(new Headers(init.headers ?? request?.headers));
  let body: string | undefined;
  if (typeof init.body === 'string') body = init.body;
  else if (init.body) body = await new Response(init.body).text();
  else if (request && !['GET', 'HEAD'].includes(request.method)) body = await request.text();

  // El cuerpo puede llegar antes de que se procese la cabecera: el receptor está puesto desde el principio.
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => void bodies.set(id, controller),
    cancel: () => {
      bodies.delete(id);
      void native({ op: 'abort', id });
    },
  });
  const abort = () => {
    const controller = bodies.get(id);
    // Ya llegó entera: el aviso es de un plazo que venció después.
    if (!controller) return;
    bodies.delete(id);
    controller.error(signal?.reason);
    void native({ op: 'abort', id });
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const head = await native<NativeHead>({ op: 'fetch', id, url, method: init.method ?? request?.method ?? 'GET', headers, ...(body === undefined ? {} : { body }), ...(auth ? { auth } : {}) });
    signal?.throwIfAborted();
    const empty = [204, 205, 304].includes(head.status);
    if (empty) bodies.delete(id);
    const response = new Response(empty ? null : stream, { status: head.status, headers: head.headers });
    // Una `Response` creada a mano no sabe de dónde viene, y hay quien lo pregunta.
    Object.defineProperty(response, 'url', { value: url });
    return response;
  } catch (error) {
    bodies.delete(id);
    if (signal?.aborted) throw signal.reason;
    throw error instanceof Error ? new TypeError(`fetch failed: ${error.message}`) : error;
  }
}
