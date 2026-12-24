import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname } from 'node:path';
import { encodeBridgeError } from '@shared/bridge';
import {
  SPOTIFY_PKCE_REDIRECT_PORT,
  SPOTIFY_PKCE_REDIRECT_URI,
  buildSpotifyAuthorizeUrl,
  isValidSpotifyClientId,
  normalizeSpotifyClientId,
} from '@shared/spotifyPkce';

export interface StoredPkceTokens {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface PkceCryptoAdapter {
  encrypt?(plain: string): Promise<string> | string;
  decrypt?(encoded: string): Promise<string> | string;
}

const TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';
const CALLBACK_TIMEOUT_MS = 3 * 60_000;

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string; state: string } {
  const codeVerifier = base64url(randomBytes(48));
  const codeChallenge = base64url(createHash('sha256').update(codeVerifier).digest());
  const state = base64url(randomBytes(18));
  return { codeVerifier, codeChallenge, state };
}

function htmlPage(title: string, body: string, ok: boolean): string {
  const accent = ok ? '#1d7a4b' : '#b42318';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title} — Atlas Sónico</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f5f1;color:#16181b;font:15px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:420px;padding:28px 32px;background:#fff;border:1px solid #e1dfd9;border-radius:16px;text-align:center}
h1{margin:0 0 8px;font-size:22px;color:${accent}}p{margin:0;color:#4b5058}</style></head>
<body><main><h1>${title}</h1><p>${body}</p></main></body></html>`;
}

export async function loadPkceStore(filePath: string, crypto?: PkceCryptoAdapter): Promise<StoredPkceTokens | null> {
  try {
    if (!existsSync(filePath)) return null;
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as { encrypted?: boolean; payload?: string; data?: StoredPkceTokens };
    const decoded = raw.encrypted && raw.payload && crypto?.decrypt
      ? (JSON.parse(await crypto.decrypt(raw.payload)) as StoredPkceTokens)
      : raw.data;
    if (!decoded || !isValidSpotifyClientId(decoded.clientId) || !decoded.accessToken || !decoded.refreshToken) return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function savePkceStore(filePath: string, tokens: StoredPkceTokens, crypto?: PkceCryptoAdapter, signal?: AbortSignal): Promise<void> {
  const serialized = JSON.stringify(tokens);
  const content = crypto?.encrypt
    ? JSON.stringify({ encrypted: true, payload: await crypto.encrypt(serialized) })
    : JSON.stringify({ encrypted: false, data: tokens });
  signal?.throwIfAborted();
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // el temporal no quedó creado
    }
    throw error;
  }
}

export function clearPkceStore(filePath: string): void {
  try {
    if (existsSync(filePath)) rmSync(filePath, { force: true });
  } catch {
    // ya no existe
  }
}

type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

export async function exchangeSpotifyPkceCode(params: {
  clientId: string;
  code: string;
  codeVerifier: string;
  redirectUri?: string;
  fetchFn?: FetchFn;
}): Promise<StoredPkceTokens> {
  const clientId = normalizeSpotifyClientId(params.clientId);
  const fetchFn = params.fetchFn ?? ((url, init) => fetch(url, init));
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri ?? SPOTIFY_PKCE_REDIRECT_URI,
    code_verifier: params.codeVerifier,
  }).toString();
  const res = await fetchFn(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token || !data.refresh_token) {
    const detail = data.error_description || data.error || `HTTP ${res.status}`;
    // Sin motivo en la respuesta, el problema no es el Client ID: Spotify rechazó la petición misma.
    const hint = data.error || data.error_description ? 'Revisa el Client ID y la Redirect URI.' : 'Spotify no dio el motivo: vuelve a intentarlo.';
    throw new Error(encodeBridgeError('NOT_LOGGED_IN', `Spotify rechazó la autorización PKCE (${detail}). ${hint}`));
  }
  const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
  return {
    clientId,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + expiresIn * 1000 - 60_000,
  };
}

export async function refreshSpotifyPkceToken(params: {
  clientId: string;
  refreshToken: string;
  fetchFn?: FetchFn;
}): Promise<StoredPkceTokens> {
  const clientId = normalizeSpotifyClientId(params.clientId);
  const fetchFn = params.fetchFn ?? ((url, init) => fetch(url, init));
  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  }).toString();
  const res = await fetchFn(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${res.status}`;
    throw new Error(encodeBridgeError('NOT_LOGGED_IN', `No se pudo renovar el acceso PKCE de Spotify (${detail}). Vuelve a conectar.`));
  }
  const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
  return {
    clientId,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || params.refreshToken,
    expiresAt: Date.now() + expiresIn * 1000 - 60_000,
  };
}

/**
 * Abre un servidor loopback temporal en `127.0.0.1` y lanza la autorización oficial en el navegador del sistema.
 */
export async function runSpotifyPkceFlow(options: {
  clientId: string;
  openExternal: (url: string) => Promise<void>;
  fetchFn?: FetchFn;
  port?: number;
  timeoutMs?: number;
}): Promise<StoredPkceTokens> {
  const clientId = normalizeSpotifyClientId(options.clientId);
  if (!isValidSpotifyClientId(clientId)) {
    throw new Error(encodeBridgeError('UNSUPPORTED', 'Ese Client ID de Spotify no es válido (debe tener 32 caracteres hexadecimales).'));
  }
  const port = options.port ?? SPOTIFY_PKCE_REDIRECT_PORT;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const { codeVerifier, codeChallenge, state } = generatePkcePair();
  const authorizeUrl = buildSpotifyAuthorizeUrl({ clientId, codeChallenge, state, redirectUri });

  let server: Server | null = null;
  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server?.close();
      if (err) reject(err);
      else resolve(value!);
    };
    const timer = setTimeout(
      () => finish(new Error(encodeBridgeError('UPSTREAM', 'No llegó la confirmación de Spotify a tiempo. Intenta de nuevo.'))),
      options.timeoutMs ?? CALLBACK_TIMEOUT_MS,
    );
    server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', redirectUri);
      if (reqUrl.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const errParam = reqUrl.searchParams.get('error');
      const returnedState = reqUrl.searchParams.get('state');
      const returnedCode = reqUrl.searchParams.get('code');
      if (errParam) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlPage('Autorización cancelada', 'Puedes cerrar esta pestaña y volver a Atlas Sónico.', false));
        finish(new Error(encodeBridgeError('NOT_LOGGED_IN', `Spotify canceló la conexión (${errParam}).`)));
        return;
      }
      if (!returnedCode || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(htmlPage('Respuesta inválida', 'El estado de seguridad no coincidió. Vuelve a intentarlo desde Atlas Sónico.', false));
        finish(new Error(encodeBridgeError('NOT_LOGGED_IN', 'Respuesta de autorización de Spotify inválida.')));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage('Spotify conectado', 'Listo. Ya puedes cerrar esta pestaña y volver a Atlas Sónico.', true));
      finish(null, returnedCode);
    });
    server.on('error', (err) => {
      finish(new Error(encodeBridgeError('UPSTREAM', `No pude abrir el puerto local 127.0.0.1:${port} (${err.message}).`)));
    });
    server.listen(port, '127.0.0.1', () => {
      void options.openExternal(authorizeUrl).catch((err) => {
        finish(new Error(encodeBridgeError('UPSTREAM', `No pude abrir el navegador (${err instanceof Error ? err.message : String(err)}).`)));
      });
    });
  });

  return exchangeSpotifyPkceCode({ clientId, code, codeVerifier, redirectUri, fetchFn: options.fetchFn });
}
