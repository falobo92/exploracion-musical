import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize as normalizePath, sep } from 'node:path';
import { LinkCalls, type LinkCallsOptions } from './linkCalls';
import { CODE_ALPHABET, cleanCode, isLinkChannel, type LinkCall, type LinkDevice, type LinkLine, type LinkPairing } from '@shared/link';

/**
 * El servidor que atiende a tu teléfono. Escucha solo en este equipo (127.0.0.1): quien lo saca a tu red
 * privada, cifrado y con certificado, es Tailscale. Sirve la interfaz y contesta las llamadas del puente.
 * Cada teléfono tiene su propio token; aquí solo se guarda su huella.
 */

export const LINK_PORT = 47_821;
const CODE_TTL = 3 * 60_000;
const CODE_TRIES = 5;
/** Fallos de acceso seguidos (de cualquiera) antes de una pausa. */
const MAX_FAILURES = 20;
const LOCKOUT = 60_000;
/** Contraseñas malas seguidas (de cualquiera) antes de cerrar solo esa puerta: los teléfonos ya emparejados siguen. */
const LOGIN_TRIES = 6;
const LOGIN_LOCK = 15 * 60_000;
const IDLE_DAYS = 90;
const BEAT = 15_000;
const BODY_MAX = 512 * 1024;
const SYNC_MAX = 8 * 1024 * 1024;
const DRAIN_MAX = 32 * 1024 * 1024;
export const LINK_COOKIE = '__Host-atlas_link';

interface StoredDevice extends LinkDevice {
  hash: string;
}

export interface LinkStore {
  load(): StoredDevice[];
  save(devices: StoredDevice[]): void;
}

export interface LinkOptions extends LinkCallsOptions {
  store: LinkStore;
  /** Carpeta con la interfaz ya construida. */
  uiDir: string;
  /** Nombres con los que se puede llegar (el de Tailscale). Otro `Host` se rechaza. */
  hosts: () => string[];
  /** Comprueba el usuario y la contraseña de la página. */
  login?: (user: string, password: string) => Promise<boolean>;
  onDevices?: (devices: LinkDevice[]) => void;
  port?: number;
}

const sha = (text: string) => createHash('sha256').update(text).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const publicDevice = ({ hash: _hash, ...device }: StoredDevice): LinkDevice => device;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class LinkServer {
  #server: Server | null = null;
  #devices: StoredDevice[];
  #code: { hash: string; expiresAt: number; tries: number } | null = null;
  #failures = 0;
  #lockedUntil = 0;
  #loginTries = 0;
  #loginLockedUntil = 0;
  readonly #calls: LinkCalls;
  #saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: LinkOptions) {
    this.#calls = new LinkCalls(options);
    const oldest = Date.now() - IDLE_DAYS * 86_400_000;
    this.#devices = options.store.load().filter((d) => d.lastSeen > oldest);
  }

  get devices(): LinkDevice[] {
    return this.#devices.map(publicDevice);
  }

  get busy(): boolean {
    return this.#calls.busy;
  }

  get port(): number | null {
    const address = this.#server?.address();
    return address && typeof address === 'object' ? address.port : null;
  }

  async start(): Promise<number> {
    if (this.#server) return this.port!;
    const server = createServer((req, res) => void this.#handle(req, res));
    // Una nota larga puede pasar minutos escribiéndose; quien vigila es el latido.
    server.requestTimeout = 30_000;
    server.headersTimeout = 10_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port ?? LINK_PORT, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.#server = server;
    return this.port!;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    this.#code = null;
    this.#flush();
    this.#calls.drop();
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  /** Un código nuevo, de un solo uso, para emparejar un teléfono. Anula el anterior. */
  pair(baseUrl: string): LinkPairing {
    const raw = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    const expiresAt = Date.now() + CODE_TTL;
    this.#code = { hash: sha(raw), expiresAt, tries: CODE_TRIES };
    // Tras la almohadilla: el navegador no la manda a nadie ni queda en registros.
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, url: `${baseUrl}/#emparejar=${raw}`, expiresAt };
  }

  cancelPairing(): void {
    this.#code = null;
  }

  revoke(id: string): void {
    this.#devices = this.#devices.filter((d) => d.id !== id);
    this.#calls.drop(id);
    this.#changed();
  }

  #changed(): void {
    this.#flush();
    this.options.onDevices?.(this.devices);
  }

  #flush(): void {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    this.options.store.save(this.#devices);
  }

  #failed(): never {
    if (++this.#failures >= MAX_FAILURES) {
      this.#failures = 0;
      this.#lockedUntil = Date.now() + LOCKOUT;
    }
    throw new HttpError(401, 'Este teléfono no está emparejado.');
  }

  /** Solo desde la dirección propia en HTTPS: ni HTTP plano ni otra página abierta en el navegador. */
  #checkOrigin(req: IncomingMessage): void {
    const host = String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    const hosts = this.options.hosts().map((h) => h.toLowerCase());
    if (!hosts.includes(host)) throw new HttpError(421, 'Dirección desconocida.');
    const origin = req.headers.origin;
    if (origin === undefined) return;
    let parsed: URL | null = null;
    try {
      parsed = new URL(origin);
    } catch {
      // «null» y similares
    }
    if (!parsed || parsed.protocol !== 'https:' || parsed.hostname !== host) {
      throw new HttpError(403, 'Origen no permitido.');
    }
  }

  #device(req: IncomingMessage): StoredDevice {
    const bearer = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    const cookie = new RegExp(`(?:^|;\\s*)${LINK_COOKIE}=([\\w-]{20,100})`).exec(req.headers.cookie ?? '')?.[1];
    const token = bearer ?? cookie;
    if (!token) throw new HttpError(401, 'Este teléfono no está emparejado.');
    const hash = sha(token);
    const device = this.#devices.find((d) => same(d.hash, hash));
    // Un teléfono ya emparejado no queda bloqueado por intentos fallidos ajenos.
    if (!device) {
      if (Date.now() < this.#lockedUntil) throw new HttpError(429, 'Demasiados intentos. Espera un minuto.');
      this.#failed();
    }
    const now = Date.now();
    if (now - device.lastSeen > 60_000) {
      device.lastSeen = now;
      this.#saveTimer ??= setTimeout(() => this.#changed(), 2000);
    }
    return device;
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      this.#checkOrigin(req);
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (!path.startsWith('/link/')) return this.#file(req, res, path);
      res.setHeader('Cache-Control', 'no-store');
      if (path === '/link/hello' && req.method === 'GET') {
        const device = this.#device(req);
        return json(res, 200, { ok: true, name: device.name });
      }
      if (req.method !== 'POST') throw new HttpError(405, 'Método no permitido.');
      // Un formulario de otra página no puede poner esta cabecera.
      if (req.headers['x-atlas'] !== '1') throw new HttpError(403, 'Petición no permitida.');
      if (path === '/link/pair') {
        if (Date.now() < this.#lockedUntil) throw new HttpError(429, 'Demasiados intentos. Espera un minuto.');
        return await this.#pairDevice(req, res);
      }
      if (path === '/link/login') return await this.#login(req, res);
      if (path === '/link/leave') {
        this.revoke(this.#device(req).id);
        res.setHeader('Set-Cookie', cookie('', 0));
        return json(res, 200, { ok: true });
      }
      if (path === '/link/call') return await this.#call(req, res);
      throw new HttpError(404, 'No existe.');
    } catch (error) {
      if (res.headersSent) return void res.end();
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.warn('[enlace]', error);
      json(res, status, { ok: false, message: error instanceof HttpError ? error.message : 'Falló la petición.' });
    }
  }

  async #pairDevice(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await readJson(req, 4096)) as { code?: unknown; name?: unknown };
    const current = this.#code;
    if (!current || current.expiresAt < Date.now()) {
      this.#code = null;
      throw new HttpError(410, 'El código caducó. Crea otro en el computador.');
    }
    if (!same(current.hash, sha(cleanCode(body.code)))) {
      if (--current.tries <= 0) this.#code = null;
      throw new HttpError(401, current.tries > 0 ? 'Ese código no es. Revísalo.' : 'Demasiados intentos. Crea otro código en el computador.');
    }
    this.#code = null;
    this.#admit(req, res, body.name);
  }

  /** Con usuario y contraseña, para no depender del código. Cada intento se cuenta antes de comprobarlo. */
  async #login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await readJson(req, 4096)) as { user?: unknown; password?: unknown; name?: unknown };
    if (!this.options.login) throw new HttpError(404, 'No existe.');
    if (typeof body.user !== 'string' || typeof body.password !== 'string' || !body.user.trim() || !body.password || body.user.length > 80 || body.password.length > 200) {
      throw new HttpError(400, 'Escribe tu usuario y tu contraseña.');
    }
    const locked = () => new HttpError(429, 'Demasiados intentos. Espera 15 minutos o empareja con el código del computador.');
    if (Date.now() < this.#loginLockedUntil) throw locked();
    if (++this.#loginTries >= LOGIN_TRIES) {
      this.#loginTries = 0;
      this.#loginLockedUntil = Date.now() + LOGIN_LOCK;
    }
    if (!(await this.options.login(body.user, body.password))) throw new HttpError(401, 'Usuario o contraseña incorrectos.');
    this.#loginTries = 0;
    this.#loginLockedUntil = 0;
    this.#admit(req, res, body.name);
  }

  /** Cambiaste la contraseña: todos vuelven a entrar. */
  revokeAll(): void {
    for (const { id } of this.devices) this.revoke(id);
    this.#loginTries = 0;
    this.#loginLockedUntil = 0;
  }

  #admit(req: IncomingMessage, res: ServerResponse, wanted: unknown): void {
    this.#failures = 0;
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    // eslint-disable-next-line no-control-regex
    const name = (typeof wanted === 'string' ? wanted.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '') || 'Teléfono';
    this.#devices.push({ id: randomUUID(), name, createdAt: now, lastSeen: now, hash: sha(token) });
    this.#changed();
    // En el navegador basta la cookie, que ningún script puede leer. La app de iPhone pide el token para su llavero.
    if (req.headers['x-atlas-app'] === '1') return json(res, 200, { ok: true, token });
    res.setHeader('Set-Cookie', cookie(token, 365 * 86_400));
    json(res, 200, { ok: true });
  }

  async #call(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const device = this.#device(req);
    // La biblioteca es lo único grande, y se anuncia en la dirección.
    const syncing = new URL(req.url ?? '/', 'http://x').searchParams.get('c') === 'library.sync';
    const body = (await readJson(req, syncing ? SYNC_MAX : BODY_MAX)) as Partial<LinkCall> | null;
    if (!body || !isLinkChannel(body.channel) || !Array.isArray(body.args)) throw new HttpError(400, 'Petición desconocida.');
    if (syncing && body.channel !== 'library.sync') throw new HttpError(400, 'Petición desconocida.');
    const { channel, args } = body as LinkCall;

    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
    const write = (line: LinkLine) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(line)}\n`);
    };
    const gone = new AbortController();
    res.once('close', () => gone.abort());
    try {
      await this.#calls.run(device.id, channel, args, write, gone.signal, BEAT);
    } finally {
      res.end();
    }
  }

  #file(req: IncomingMessage, res: ServerResponse, path: string): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');
    const root = normalizePath(this.options.uiDir);
    let relative = '';
    try {
      relative = decodeURIComponent(path);
    } catch {
      throw new HttpError(400, 'Dirección inválida.');
    }
    const wanted = normalizePath(join(root, relative));
    const inside = wanted.startsWith(root.endsWith(sep) ? root : root + sep);
    const isFile = inside && !relative.includes('\0') && existsSync(wanted) && statSync(wanted).isFile();
    if (!isFile && extname(relative)) throw new HttpError(404, 'No existe.');
    if (!isFile || extname(wanted) === '.html') {
      if (!existsSync(join(root, 'index.html'))) throw new HttpError(503, 'Esta copia de Atlas Sónico está en desarrollo y no tiene la página lista. Usa la app instalada.');
      // La marca le dice a la interfaz que quien contesta es tu computador.
      const html = readFileSync(join(root, 'index.html'), 'utf8').replace('<head>', '<head>\n    <meta name="atlas-link" content="1" />');
      res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
      return void res.end(req.method === 'HEAD' ? undefined : html);
    }
    // Los archivos de `assets` llevan su huella en el nombre: no cambian nunca.
    const cache = relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': TYPES[extname(wanted)] ?? 'application/octet-stream', 'Cache-Control': cache, 'Content-Length': statSync(wanted).size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(wanted).on('error', () => res.destroy()).pipe(res);
  }
}

const cookie = (token: string, seconds: number) => `${LINK_COOKIE}=${token}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, max: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // Lo que sobra se lee y se tira: si se corta a la mitad, el teléfono no alcanza a recibir el motivo.
    if (size > DRAIN_MAX) break;
    if (size <= max) chunks.push(chunk as Buffer);
  }
  if (size > max) throw new HttpError(413, 'Petición demasiado grande.');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Petición inválida.');
  }
}
