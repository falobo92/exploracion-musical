import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';
import { handle, requestBodyLimit } from './handler';
import { warmUp } from './youtube';

/**
 * Punto de entrada de la función de Vercel (Node) y del servidor de desarrollo:
 * traduce la petición de Node a `Request`/`Response` estándar.
 */

const header = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

function clientIp(req: IncomingMessage): string {
  const forwarded = header(req, 'x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || header(req, 'x-real-ip') || req.socket.remoteAddress || 'local';
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  if (Number(header(req, 'content-length')) > limit) {
    req.resume();
    throw new BodyTooLarge();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) {
      req.resume();
      throw new BodyTooLarge();
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

warmUp();

export default async function nodeHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const gone = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) gone.abort();
  };
  // Escuchar desde el principio, incluso mientras llega el cuerpo de la petición.
  res.once('close', onClose);
  try {
    const proto = header(req, 'x-forwarded-proto') ?? ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
    const host = header(req, 'x-forwarded-host') ?? header(req, 'host') ?? 'localhost';
    const url = new URL(req.url ?? '/', `${proto}://${host}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) for (const v of value) headers.append(name, v);
      else headers.set(name, value);
    }
    const payload = await readBody(req, requestBodyLimit(url.pathname));
    if (res.destroyed || gone.signal.aborted) return;
    const request = new Request(url, { method: req.method, headers, signal: gone.signal, body: payload && payload.length ? new Uint8Array(payload) : undefined });
    const response = await handle(request, { ip: clientIp(req), oidcToken: header(req, 'x-vercel-oidc-token') });
    if (res.destroyed || gone.signal.aborted) {
      void response.body?.cancel().catch(() => undefined);
      return;
    }

    res.statusCode = response.status;
    response.headers.forEach((value, name) => {
      if (name.toLowerCase() !== 'set-cookie') res.setHeader(name, value);
    });
    const setCookies = response.headers.getSetCookie();
    if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
    if (/text\/event-stream|application\/x-ndjson/.test(response.headers.get('content-type') ?? '') && response.body) {
      const reader = response.body.getReader();
      const cancel = () => void reader.cancel().catch(() => undefined);
      gone.signal.addEventListener('abort', cancel, { once: true });
      try {
        res.flushHeaders();
        while (!gone.signal.aborted) {
          const { done, value } = await reader.read();
          if (done || gone.signal.aborted) break;
          if (!res.write(Buffer.from(value))) await once(res, 'drain', { signal: gone.signal });
        }
      } finally {
        gone.signal.removeEventListener('abort', cancel);
        if (gone.signal.aborted) cancel();
        reader.releaseLock();
      }
      if (!res.destroyed) res.end();
      return;
    }
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (res.destroyed || gone.signal.aborted) return;
    if (res.headersSent) {
      gone.abort();
      res.destroy();
      return;
    }
    if (error instanceof BodyTooLarge) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Petición demasiado grande.', code: 'BAD_REQUEST' }));
      return;
    }
    console.error('[api]', error instanceof Error ? error.name : 'UnknownError');
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'Algo falló en el servidor.', code: 'UNKNOWN' }));
  } finally {
    res.off('close', onClose);
  }
}
