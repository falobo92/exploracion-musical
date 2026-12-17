import type { IncomingMessage, ServerResponse } from 'node:http';
import { handle } from './handler';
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

async function readBody(req: IncomingMessage, limit = 5 * 1024 * 1024): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('Cuerpo demasiado grande');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

warmUp();

export default async function nodeHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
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
    const payload = await readBody(req);
    const request = new Request(url, { method: req.method, headers, body: payload && payload.length ? new Uint8Array(payload) : undefined });
    const response = await handle(request, { ip: clientIp(req), oidcToken: header(req, 'x-vercel-oidc-token') });

    res.statusCode = response.status;
    response.headers.forEach((value, name) => {
      if (name.toLowerCase() !== 'set-cookie') res.setHeader(name, value);
    });
    const setCookies = response.headers.getSetCookie();
    if (setCookies.length) res.setHeader('Set-Cookie', setCookies);
    if (response.headers.get('content-type')?.includes('text/event-stream') && response.body) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
      } finally {
        res.end();
      }
      return;
    }
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('[api]', error);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Algo falló en el servidor.', code: 'UNKNOWN' }));
  }
}
