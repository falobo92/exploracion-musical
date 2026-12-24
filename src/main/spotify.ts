import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { app, BrowserWindow, safeStorage, shell, type Session } from 'electron';
import { decodeBridgeError, encodeBridgeError } from '@shared/bridge';
import type { AccountStatus, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { bestRecording, spotifyTrackQuery } from '@shared/trackMatch';
import { SPOTIFY_PKCE_REDIRECT_URI, type SpotifyPkceStatus } from '@shared/spotifyPkce';
import { hasCookie } from './session';
import { isSpotifyUri } from './urls';
import { extractSpDc } from '@shared/spotifyCookie';
import {
  clearPkceStore,
  loadPkceStore,
  refreshSpotifyPkceToken,
  runSpotifyPkceFlow,
  savePkceStore,
  type PkceCryptoAdapter,
  type StoredPkceTokens,
} from './spotifyPkceAuth';

/**
 * Spotify con TU sesión: la app abre el reproductor web oficial (oculto) con tus cookies y
 * reutiliza el token de acceso que él mismo obtiene. No hay "Client ID", claves ni registro de apps.
 * La reproducción se hace en tu app de Spotify (abrir pista) o vía YouTube Music dentro de Atlas.
 */

const SPOTIFY_URL = 'https://open.spotify.com';
const API = 'https://api.spotify.com/v1';
const TOKEN_TTL_MS = 45 * 60 * 1000;
/** El reproductor web completo tarda en cargar, más la primera vez o con la red lenta. */
const TOKEN_WAIT_MS = 20_000;
/** Si no entregó acceso, no se reintenta en cada consulta (cada intento abre el reproductor oculto). */
const TOKEN_RETRY_MS = 60_000;
/** Se renueva el acceso antes de que caduque, si se usó Spotify hace poco: la siguiente búsqueda no espera. */
const RENEW_BEFORE_MS = 3 * 60 * 1000;
const RECENT_USE_MS = 2 * 60 * 60 * 1000;
/** Spotify a veces pide esperar horas; más de 15 minutos dejaría la función muerta sin aviso. */
const MAX_WAIT_S = 15 * 60;
/** Al exportar, cuántas veces y cuánto en total se espera a que Spotify levante una pausa antes de rendirse. */
const MAX_RATE_WAITS = 6;
const EXPORT_WAIT_BUDGET_MS = 10 * 60 * 1000;
/** Canciones que se acumulan antes de añadirlas a la lista (Spotify admite hasta 100 por petición). */
const EXPORT_BLOCK = 20;
const PLAYLIST_PAGE = 50;
const ITEMS_PAGE = 100;
const MAX_PAGES = 40;

/** Avisos que el servicio manda a la interfaz (vía AccountsManager) fuera de una consulta concreta. */
export type SpotifyEvent =
  | { type: 'limited'; retryAt: number }
  /** `null` = exportación terminada. */
  | { type: 'progress'; progress: { done: number; total: number } | null };

/** Spotify respondió que la sesión es anónima: la cookie no vale o caducó. */
class AnonymousSession extends Error {
  constructor() {
    super(encodeBridgeError('NOT_LOGGED_IN', 'Tu sesión de Spotify se cerró o caducó. Vuelve a conectarla en Ajustes.'));
  }
}

class SpotifyApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** En un 429: cuándo se podrá volver a consultar (ms desde 1970). */
    readonly retryAt?: number,
  ) {
    super(encodeBridgeError('UPSTREAM', message));
  }
}

const waitLabel = (seconds: number) => (seconds < 120 ? `${Math.ceil(seconds)} segundos` : `${Math.ceil(seconds / 60)} minutos`);

function legacyEndpoint(error: unknown) {
  return error instanceof SpotifyApiError && [404, 405].includes(error.status);
}

interface SpotifyImage {
  url: string;
  width?: number | null;
}

interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms?: number;
  artists?: Array<{ name: string; id: string }>;
  album?: { name: string; release_date?: string; images?: SpotifyImage[] };
}

function pickImage(images?: SpotifyImage[], target = 300): string | undefined {
  if (!images?.length) return undefined;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= target) ?? sorted[sorted.length - 1]).url;
}

function toTrack(t: SpotifyTrack): Track {
  return {
    id: `sp:${t.id}`,
    title: t.name,
    artist: (t.artists ?? []).map((a) => a.name).join(', ') || 'Desconocido',
    album: t.album?.name,
    year: t.album?.release_date?.slice(0, 4),
    durationSec: t.duration_ms ? Math.round(t.duration_ms / 1000) : undefined,
    thumbnail: pickImage(t.album?.images),
    spotifyUri: t.uri,
    origin: 'spotify',
  };
}

export class SpotifyService {
  #token: { value: string; expires: number } | null = null;
  #pendingToken: Promise<string> | null = null;
  #tokenWaiters: Array<(token: string) => void> = [];
  #meId: string | null = null;
  #name: string | null = null;
  #retryAt = 0;
  #session = new AbortController();
  #tokenFailure: { at: number; error: Error } | null = null;
  #renewTimer: ReturnType<typeof setTimeout> | null = null;
  #lastUse = 0;
  #profile: Pick<AccountStatus, 'avatar' | 'plan'> = {};
  #sniffId: number | null = null;
  #sniffInstalled = false;
  #pkce: StoredPkceTokens | null = null;
  #pkceLoaded = false;
  #pkceLoading: Promise<void> | null = null;
  /** Quien quiera enterarse de pausas de Spotify y del avance de una exportación. */
  onEvent: ((event: SpotifyEvent) => void) | null = null;

  constructor(
    private readonly ses: Session,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    private readonly pkceFile?: string,
  ) {}

  #pkcePath(): string | null {
    if (this.pkceFile) return this.pkceFile;
    try {
      return app?.getPath ? join(app.getPath('userData'), 'spotify-pkce.json') : null;
    } catch {
      return null;
    }
  }

  async #pkceCrypto(): Promise<PkceCryptoAdapter | undefined> {
    try {
      if (await safeStorage?.isAsyncEncryptionAvailable?.()) {
        return {
          encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
          decrypt: async (encoded) => (await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))).result,
        };
      }
    } catch {
      // Sin llavero del sistema: se guarda con permiso 0600.
    }
    return undefined;
  }

  async #readPkce(): Promise<StoredPkceTokens | null> {
    if (!this.#pkceLoaded) {
      this.#pkceLoading ??= (async () => {
        const file = this.#pkcePath();
        const stored = file && existsSync(file) ? await loadPkceStore(file, await this.#pkceCrypto()) : null;
        // El usuario pudo conectarse o cerrar sesión mientras respondía el llavero.
        if (!this.#pkceLoaded) {
          this.#pkce = stored;
          this.#pkceLoaded = true;
        }
      })().finally(() => { this.#pkceLoading = null; });
      await this.#pkceLoading;
    }
    return this.#pkce;
  }

  async pkceStatus(): Promise<SpotifyPkceStatus> {
    const stored = await this.#readPkce();
    return {
      configured: Boolean(stored?.clientId),
      connected: Boolean(stored?.accessToken && stored?.refreshToken),
      clientId: stored?.clientId ?? '',
      redirectUri: SPOTIFY_PKCE_REDIRECT_URI,
    };
  }

  /** Conecta Spotify usando tu propia app de Spotify Developer vía OAuth 2.0 + PKCE (loopback 127.0.0.1). */
  async connectWithPkce(clientId: string): Promise<void> {
    const tokens = await runSpotifyPkceFlow({
      clientId,
      openExternal: (url) => shell.openExternal(url),
      fetchFn: (url, init) => this.ses.fetch(url, init),
    });
    this.forgetToken();
    const session = this.#session.signal;
    this.#pkce = tokens;
    this.#pkceLoaded = true;
    const file = this.#pkcePath();
    if (file) await savePkceStore(file, tokens, await this.#pkceCrypto(), session);
    session.throwIfAborted();
    this.#retryAt = 0;
    this.#token = { value: tokens.accessToken, expires: tokens.expiresAt };
    try {
      const me = await this.#api<{ id: string }>('/me');
      this.#meId = me.id;
    } catch (error) {
      if (error instanceof AnonymousSession || (error instanceof SpotifyApiError && error.status === 403)) throw error;
    }
  }

  clearPkce(): void {
    this.#pkce = null;
    this.#pkceLoaded = true;
    const file = this.#pkcePath();
    if (file) clearPkceStore(file);
    this.forgetToken();
  }

  /**
   * El reproductor web manda su token en cada petición a la API: se lee de ahí, pero solo
   * mientras está abierta la ventana oculta del reproductor. Escuchar todo spotify.com también
   * interceptaba la página de inicio de sesión, y Spotify (con su captcha) la rechazaba.
   */
  #sniff(webContentsId: number | null): void {
    this.#sniffId = webContentsId;
    // Electron solo admite UN escuchador de cabeceras por sesión y la sesión es compartida: se instala
    // una sola vez, queda de paso cuando no hay ventana que vigilar y nunca se borra con `null`
    // (eso quitaría también los escuchadores de otras partes de la app).
    if (webContentsId === null || this.#sniffInstalled) return;
    this.#sniffInstalled = true;
    this.ses.webRequest.onBeforeSendHeaders({ urls: ['https://*.spotify.com/*'] }, (details, callback) => {
      try {
        if (this.#sniffId !== null && details.webContentsId === this.#sniffId) {
          const auth = Object.entries(details.requestHeaders).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
          if (auth && /^Bearer\s+\S{40,}/.test(auth) && !details.url.startsWith(API)) {
            const value = auth.replace(/^Bearer\s+/, '');
            if (!this.#token || this.#token.value !== value) {
              this.#token = { value, expires: Date.now() + TOKEN_TTL_MS };
              this.#tokenWaiters.splice(0).forEach((resolve) => resolve(value));
            }
          }
        }
      } finally {
        callback({ requestHeaders: details.requestHeaders });
      }
    });
  }

  /**
   * Plan B si la ventana de inicio de sesión no funciona: la cookie «sp_dc» de tu navegador,
   * donde ya iniciaste sesión. Se guarda solo en la sesión de esta app, como haría un navegador.
   */
  async connectWithCookie(raw: string): Promise<void> {
    const value = extractSpDc(raw);
    if (!value) {
      throw new Error(encodeBridgeError('UNSUPPORTED', 'Eso no parece el valor de «sp_dc». Copia el valor de esa cookie (una línea larga de letras, números, «-» y «_»).'));
    }
    await this.ses.cookies.set({
      url: SPOTIFY_URL,
      domain: '.spotify.com',
      path: '/',
      name: 'sp_dc',
      value,
      secure: true,
      httpOnly: true,
      expirationDate: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
    });
    this.forgetToken();
    this.#retryAt = 0;
    try {
      // Primero comprobamos que la cookie produce un token real (no anónimo).
      await this.#getToken();
      const me = await this.#api<{ id: string }>('/me');
      this.#meId = me.id;
    } catch (error) {
      // Solo se borra si Spotify dijo que esa sesión no vale; si fue una pausa 429 de /me tras
      // obtener un token válido, la sesión SÍ quedó conectada y el aviso de pausa se muestra normal.
      if (error instanceof AnonymousSession) {
        await this.ses.cookies.remove(SPOTIFY_URL, 'sp_dc').catch(() => undefined);
        this.forgetToken();
        throw new Error(
          encodeBridgeError(
            'NOT_LOGGED_IN',
            'Spotify dice que esa cookie no corresponde a una sesión iniciada (o ya caducó). Abre open.spotify.com en tu navegador, comprueba que ves tu cuenta y vuelve a copiar «sp_dc».',
          ),
        );
      }
      if (error instanceof SpotifyApiError && error.status === 429 && this.#token) return;
      throw error;
    }
  }

  async isLoggedIn(): Promise<boolean> {
    const pkce = await this.#readPkce();
    if (pkce?.accessToken && pkce?.refreshToken) return true;
    return hasCookie(this.ses, SPOTIFY_URL, ['sp_dc']);
  }

  forgetToken(): void {
    this.#session.abort();
    this.#session = new AbortController();
    this.#token = null;
    this.#meId = null;
    this.#name = null;
    this.#profile = {};
    this.#tokenFailure = null;
    if (this.#renewTimer) clearTimeout(this.#renewTimer);
    this.#renewTimer = null;
  }

  /** Programa la renovación del acceso un poco antes de que caduque (solo si se está usando Spotify). */
  #scheduleRenewal(): void {
    if (this.#renewTimer) clearTimeout(this.#renewTimer);
    this.#renewTimer = null;
    if (!this.#token) return;
    const wait = Math.max(30_000, this.#token.expires - Date.now() - RENEW_BEFORE_MS);
    this.#renewTimer = setTimeout(() => {
      this.#renewTimer = null;
      if (Date.now() - this.#lastUse > RECENT_USE_MS || this.#pendingToken) return;
      this.#token = null;
      void this.#getToken().catch(() => undefined);
    }, wait);
    this.#renewTimer.unref?.();
  }

  async #getToken(): Promise<string> {
    const session = this.#session.signal;
    if (this.#token && this.#token.expires > Date.now()) return this.#token.value;
    const pkce = await this.#readPkce();
    session.throwIfAborted();
    if (pkce?.accessToken && pkce?.refreshToken) {
      if (pkce.expiresAt > Date.now()) {
        this.#token = { value: pkce.accessToken, expires: pkce.expiresAt };
        return pkce.accessToken;
      }
      const refreshed = await refreshSpotifyPkceToken({
        clientId: pkce.clientId,
        refreshToken: pkce.refreshToken,
        fetchFn: (url, init) => this.ses.fetch(url, init),
      });
      session.throwIfAborted();
      this.#pkce = refreshed;
      const file = this.#pkcePath();
      if (file) await savePkceStore(file, refreshed, await this.#pkceCrypto(), session);
      session.throwIfAborted();
      this.#token = { value: refreshed.accessToken, expires: refreshed.expiresAt };
      return refreshed.accessToken;
    }
    if (!(await this.isLoggedIn())) {
      throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Conecta tu cuenta de Spotify para usar esta función.'));
    }
    session.throwIfAborted();
    if (this.#pendingToken) return this.#pendingToken;
    // Acaba de fallar: se responde lo mismo en vez de abrir otra vez el reproductor por cada consulta.
    if (this.#tokenFailure && Date.now() - this.#tokenFailure.at < TOKEN_RETRY_MS) throw this.#tokenFailure.error;

    this.#pendingToken = new Promise<string>((resolve, reject) => {
      const win = new BrowserWindow({
        show: false,
        paintWhenInitiallyHidden: false,
        width: 1100,
        height: 800,
        webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, backgroundThrottling: false },
      });
      win.webContents.setAudioMuted(true);
      this.#sniff(win.webContents.id);
      let done = false;
      const finish = (error: Error | null, token?: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        session.removeEventListener('abort', cancel);
        this.#tokenWaiters.length = 0;
        this.#sniff(null);
        try {
          if (!win.isDestroyed() && win.webContents.debugger.isAttached()) win.webContents.debugger.detach();
        } catch {
          // ya cerrado
        }
        try {
          if (!win.isDestroyed()) {
            if (typeof win.close === 'function') win.close();
            else win.destroy();
          }
        } catch {
          if (!win.isDestroyed()) win.destroy();
        }
        this.#pendingToken = null;
        if (error) {
          if (!(error instanceof AnonymousSession)) this.#tokenFailure = { at: Date.now(), error };
          reject(error);
        } else {
          this.#tokenFailure = null;
          if (!this.#token || this.#token.value !== token) this.#token = { value: token!, expires: Date.now() + TOKEN_TTL_MS };
          this.#scheduleRenewal();
          resolve(token!);
        }
      };
      const timer = setTimeout(() => {
        const url = win.isDestroyed() ? '' : win.webContents.getURL();
        const where = /accounts\.spotify|login/.test(url) ? ' (Spotify mandó a iniciar sesión: la cookie no sirve o caducó)' : '';
        finish(new Error(encodeBridgeError('UPSTREAM', `El reproductor web de Spotify no entregó acceso a tiempo${where}. Intenta de nuevo.`)));
      }, TOKEN_WAIT_MS);
      const cancel = () => finish(new AnonymousSession());
      session.addEventListener('abort', cancel, { once: true });
      win.webContents.on?.('render-process-gone', () =>
        finish(new Error(encodeBridgeError('UPSTREAM', 'El reproductor web oculto de Spotify se cerró inesperadamente.'))),
      );
      win.webContents.on?.('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
        if (isMainFrame && code !== -3) {
          finish(new Error(encodeBridgeError('NETWORK', `No se pudo cargar Spotify (${desc || code}).`)));
        }
      });
      this.#token = null;
      this.#tokenWaiters.push((token) => finish(null, token));
      this.#watchTokenResponse(win, (token, expires) => {
        if (done) return;
        this.#token = { value: token, expires: Math.min(expires - 60_000, Date.now() + TOKEN_TTL_MS) };
        finish(null, token);
      }, () => finish(new AnonymousSession()));
      win.loadURL(`${SPOTIFY_URL}/`).catch(() => finish(new Error(encodeBridgeError('NETWORK', 'No se pudo abrir el reproductor web de Spotify.'))));
    });
    return this.#pendingToken;
  }

  /**
   * Lee la respuesta de «/api/token» que pide el propio reproductor web (con el depurador de
   * Chromium, solo en esa ventana oculta): trae el token y dice si la sesión es anónima.
   */
  #watchTokenResponse(win: BrowserWindow, onToken: (token: string, expires: number) => void, onAnonymous: () => void): void {
    const dbg = win.webContents.debugger;
    try {
      dbg.attach('1.3');
    } catch {
      return; // otro depurador conectado: queda el método de las cabeceras
    }
    const tokenRequests = new Set<string>();
    dbg.on('message', (_event, method: string, params: Record<string, unknown>) => {
      if (method === 'Network.responseReceived') {
        const response = params.response as { url?: string; status?: number } | undefined;
        if (response?.url && /open\.spotify\.com\/api\/token\b/.test(response.url) && response.status === 200) tokenRequests.add(String(params.requestId));
      }
      if (method === 'Network.loadingFinished' && tokenRequests.has(String(params.requestId))) {
        tokenRequests.delete(String(params.requestId));
        dbg
          .sendCommand('Network.getResponseBody', { requestId: params.requestId })
          .then((result: { body?: string; base64Encoded?: boolean }) => {
            const text = result.base64Encoded ? Buffer.from(result.body ?? '', 'base64').toString('utf8') : (result.body ?? '');
            const data = JSON.parse(text) as { accessToken?: string; accessTokenExpirationTimestampMs?: number; isAnonymous?: boolean };
            if (data.isAnonymous) onAnonymous();
            else if (data.accessToken) onToken(data.accessToken, data.accessTokenExpirationTimestampMs ?? Date.now() + TOKEN_TTL_MS);
          })
          .catch(() => undefined);
      }
    });
    void dbg.sendCommand('Network.enable').catch(() => undefined);
  }

  async #api<T>(path: string, init: { method?: string; body?: unknown } = {}, retried = false): Promise<T> {
    this.#lastUse = Date.now();
    if (Date.now() < this.#retryAt) {
      throw new SpotifyApiError(429, `Spotify pide esperar ${waitLabel((this.#retryAt - Date.now()) / 1000)} antes de volver a consultar.`, this.#retryAt);
    }
    const session = this.#session.signal;
    const token = await this.#getToken();
    session.throwIfAborted();
    const res = await this.ses.fetch(`${API}${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.any([session, AbortSignal.timeout(path.startsWith('/search?') ? 4500 : 10_000)]),
    }).catch(() => {
      throw new Error(encodeBridgeError('NETWORK', 'No se pudo completar la solicitud a Spotify. Verifica tu conexión.'));
    });
    session.throwIfAborted();
    if (res.status === 401) {
      // Si otra petición ya renovó el acceso, no volver a invalidarlo.
      if (this.#token?.value === token) this.#token = null;
      if (!retried) return this.#api<T>(path, init, true);
      this.#meId = null;
      throw new AnonymousSession();
    }
    if (res.status === 429) {
      const seconds = Math.min(MAX_WAIT_S, Math.max(1, Number(res.headers.get('Retry-After')) || 30));
      this.#retryAt = Math.max(this.#retryAt, Date.now() + seconds * 1000);
      this.onEvent?.({ type: 'limited', retryAt: this.#retryAt });
      throw new SpotifyApiError(429, `Spotify pide esperar ${waitLabel(seconds)} antes de volver a consultar.`, this.#retryAt);
    }
    if (res.status === 403) throw new SpotifyApiError(403, 'Spotify no autorizó esta operación con tu cuenta.');
    if (!res.ok) throw new SpotifyApiError(res.status, `Spotify respondió con un error (${res.status}).`);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** Estado sin gastar red: hay sesión (cookie) o no, con lo que ya se sabía del perfil y la pausa vigente. */
  async quickAccount(): Promise<AccountStatus> {
    if (!(await this.isLoggedIn())) return { connected: false };
    return this.#withPause({ connected: true, name: this.#name ?? undefined, ...this.#profile });
  }

  #withPause(status: AccountStatus): AccountStatus {
    if (Date.now() >= this.#retryAt) return status;
    return { ...status, issue: 'limited', retryAt: this.#retryAt, notice: `Spotify pide esperar ${waitLabel((this.#retryAt - Date.now()) / 1000)}.` };
  }

  async account(): Promise<AccountStatus> {
    if (!(await this.isLoggedIn())) return { connected: false };
    try {
      const me = await this.#api<{ id: string; display_name?: string; images?: SpotifyImage[]; product?: string }>('/me');
      this.#meId = me.id;
      this.#name = me.display_name || me.id;
      this.#profile = {
        avatar: pickImage(me.images, 64),
        plan: me.product === 'premium' ? 'Premium' : me.product ? 'Free' : undefined,
      };
      return { connected: true, name: this.#name, ...this.#profile };
    } catch (error) {
      this.#meId = null;
      // Solo una sesión cerrada (401) o un permiso negado (403) desconectan. Lo demás es pasajero y
      // se dice tal cual: pausa pedida por Spotify (429), sin red, o el servicio sin responder.
      if (error instanceof AnonymousSession || (error instanceof SpotifyApiError && error.status === 403)) {
        return { connected: false, error: decodeBridgeError(error).message };
      }
      const known: AccountStatus = { connected: true, name: this.#name ?? 'Spotify', ...this.#profile };
      const { code, message } = decodeBridgeError(error);
      console.warn('[spotify] cuenta:', message);
      if (error instanceof SpotifyApiError && error.status === 429) {
        return { ...known, issue: 'limited', retryAt: error.retryAt ?? this.#retryAt, notice: message };
      }
      if (code === 'NETWORK') return { ...known, issue: 'offline', notice: 'Sin conexión con Spotify.' };
      return { ...known, issue: 'unavailable', notice: 'Spotify no respondió. Se reintentará en la próxima consulta.' };
    }
  }

  /**
   * Repite una operación mientras Spotify pida esperar (429): duerme hasta que termina la pausa y sigue.
   * `budget` limita la espera total acumulada de una exportación.
   */
  async #patient<T>(run: () => Promise<T>, budget: { left: number }): Promise<T> {
    for (let waits = 0; ; waits++) {
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof SpotifyApiError && error.status === 429) || waits >= MAX_RATE_WAITS) throw error;
        const ms = Math.max(1000, (error.retryAt ?? this.#retryAt) - Date.now());
        if (ms > budget.left) throw error;
        budget.left -= ms;
        await this.sleep(ms);
      }
    }
  }

  async search(query: string, limit = 20): Promise<Track[]> {
    if (!query.trim()) return [];
    const data = await this.#api<{ tracks?: { items: SpotifyTrack[] } }>(
      `/search?${new URLSearchParams({ q: query.trim(), type: 'track', limit: String(Math.max(1, Math.min(limit, 10))) })}`,
    );
    return (data.tracks?.items ?? []).filter((t) => t?.id && t.name && t.artists?.length && t.uri?.startsWith('spotify:track:')).map(toTrack);
  }

  /** Listas públicas de personas. Las propias de Spotify vienen vacías o no se dejan leer: se saltan. */
  async searchPlaylists(query: string, limit = 8): Promise<PlaylistSummary[]> {
    // El acceso prestado de la web está siempre saturado: aquí solo entra la conexión oficial.
    if (!query.trim() || !(await this.pkceStatus()).connected) return [];
    type Item = { id: string; name: string; owner?: { id?: string; display_name?: string }; images?: SpotifyImage[]; items?: { total?: number }; tracks?: { total?: number }; external_urls?: { spotify?: string } };
    const data = await this.#api<{ playlists?: { items?: Array<Item | null> } }>(`/search?${new URLSearchParams({ q: query.trim().slice(0, 200), type: 'playlist', limit: String(Math.max(1, Math.min(limit, 10))) })}`);
    return (data.playlists?.items ?? []).filter((p): p is Item => Boolean(p?.id && p.name && p.owner?.id !== 'spotify')).map((p) => {
      const total = p.items?.total ?? p.tracks?.total;
      return { id: p.id, title: p.name, author: p.owner?.display_name, thumbnail: pickImage(p.images), count: total === undefined ? undefined : `${total} canciones`, url: p.external_urls?.spotify ?? `${SPOTIFY_URL}/playlist/${p.id}`, service: 'spotify' as const };
    });
  }

  async myPlaylists(): Promise<PlaylistSummary[]> {
    type Item = { id: string; name: string; owner?: { display_name?: string }; images?: SpotifyImage[]; tracks?: { total?: number }; external_urls?: { spotify?: string } };
    const items: Item[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      let data: { items?: Item[]; next?: string | null };
      try {
        data = await this.#api(`/me/playlists?limit=${PLAYLIST_PAGE}&offset=${page * PLAYLIST_PAGE}`);
      } catch (error) {
        // Si una página tardía falla, se entrega lo ya leído; si falla la primera, es un error de verdad.
        if (page === 0) throw error;
        console.warn('[spotify] listas, página', page + 1, decodeBridgeError(error).message);
        break;
      }
      items.push(...(data.items ?? []));
      if ((data.items?.length ?? 0) < PLAYLIST_PAGE || !data.next) break;
    }
    return items.filter(Boolean).map((p) => ({
      id: p.id,
      title: p.name,
      author: p.owner?.display_name,
      thumbnail: pickImage(p.images),
      count: p.tracks?.total !== undefined ? `${p.tracks.total} canciones` : undefined,
      url: p.external_urls?.spotify ?? `${SPOTIFY_URL}/playlist/${p.id}`,
      service: 'spotify' as const,
    }));
  }

  async playlistTracks(playlistId: string, limit = 500): Promise<Track[]> {
    if (!/^[A-Za-z0-9]{10,40}$/.test(playlistId)) {
      throw new Error(encodeBridgeError('NOT_FOUND', 'Identificador de lista de Spotify inválido.'));
    }
    const safeId = encodeURIComponent(playlistId);
    type Page = { items: Array<{ track?: SpotifyTrack | null; item?: SpotifyTrack | null }>; next?: string | null };
    const wanted = Math.max(1, Math.min(limit, ITEMS_PAGE * MAX_PAGES));
    const found: Track[] = [];
    let route = 'items';
    for (let offset = 0, page = 0; offset < wanted && page < MAX_PAGES; offset += ITEMS_PAGE, page++) {
      const size = Math.min(ITEMS_PAGE, wanted - offset);
      let data: Page;
      try {
        try {
          data = await this.#api<Page>(`/playlists/${safeId}/${route}?limit=${size}&offset=${offset}`);
        } catch (error) {
          if (page > 0 || route !== 'items' || !legacyEndpoint(error)) throw error;
          route = 'tracks';
          data = await this.#api<Page>(`/playlists/${safeId}/tracks?limit=${size}&offset=${offset}`);
        }
      } catch (error) {
        if (page === 0) throw error;
        console.warn('[spotify] pistas, página', page + 1, decodeBridgeError(error).message);
        break;
      }
      const raw = data.items ?? [];
      for (const entry of raw) {
        const t = entry.track ?? entry.item;
        if (t && t.id && t.uri?.startsWith('spotify:track:')) found.push(toTrack(t));
      }
      if (raw.length < size || !data.next) break;
    }
    return found;
  }

  /** Encuentra la versión de Spotify de una pista (por artista y título). */
  async match(track: Track): Promise<string | null> {
    if (track.spotifyUri?.startsWith('spotify:track:')) return track.spotifyUri;
    const queries = [spotifyTrackQuery(track.artist, track.title), `${track.artist} ${track.title}`];
    for (const query of queries) {
      const results = await this.search(query, 5);
      const hit = bestRecording(results, track.artist, track.title);
      if (hit?.spotifyUri) return hit.spotifyUri;
    }
    return null;
  }

  /**
   * Crea la lista y la llena por bloques mientras busca cada canción: si Spotify pide esperar (429) se
   * espera y se sigue; si algo falla a la mitad se devuelve lo ya exportado (`partial`), no se pierde todo.
   */
  async createPlaylist(name: string, description: string, tracks: Track[]): Promise<CreatedPlaylist> {
    if (!this.#meId) {
      const status = await this.account();
      if (!status.connected) throw new Error(status.error ?? encodeBridgeError('NOT_LOGGED_IN', 'Conecta tu cuenta de Spotify.'));
      if (!this.#meId) throw new Error(encodeBridgeError('UPSTREAM', status.notice ?? 'Spotify no respondió. Intenta de nuevo en un momento.'));
    }

    type Created = { id: string; external_urls?: { spotify?: string } };
    const budget = { left: EXPORT_WAIT_BUDGET_MS };
    const total = tracks.length;
    const seen = new Set<string>();
    let pending: string[] = [];
    let playlist: Created | null = null;
    let added = 0;
    let failure: unknown = null;
    const progress = (done: number) => this.onEvent?.({ type: 'progress', progress: { done, total } });

    const createList = async () => {
      // Spotify cambió la ruta en 2026 (/me/playlists); la antigua queda de respaldo.
      const body = { name, description, public: false };
      return this.#patient(
        () =>
          this.#api<Created>('/me/playlists', { method: 'POST', body }).catch((error) => {
            if (!legacyEndpoint(error)) throw error;
            return this.#api<Created>(`/users/${encodeURIComponent(this.#meId!)}/playlists`, { method: 'POST', body });
          }),
        budget,
      );
    };
    const flush = async () => {
      while (pending.length && playlist) {
        const chunk = pending.slice(0, 100);
        const id = playlist.id;
        await this.#patient(async () => {
          try {
            await this.#api(`/playlists/${id}/items`, { method: 'POST', body: { uris: chunk } });
          } catch (error) {
            if (!legacyEndpoint(error)) throw error;
            await this.#api(`/playlists/${id}/tracks`, { method: 'POST', body: { uris: chunk } });
          }
        }, budget);
        pending = pending.slice(chunk.length);
        added += chunk.length;
      }
    };

    try {
      progress(0);
      // Tres coincidencias en paralelo, manteniendo el orden y sin ocultar errores de sesión o cuota.
      for (let i = 0; i < tracks.length; i += 3) {
        const matches = await Promise.all(tracks.slice(i, i + 3).map((track) => this.#patient(() => this.match(track), budget)));
        for (const uri of matches) {
          if (uri && !seen.has(uri)) {
            seen.add(uri);
            pending.push(uri);
          }
        }
        // La lista se crea con la primera coincidencia (no queda vacía si ninguna canción existe).
        if (!playlist && pending.length) playlist = await createList();
        if (pending.length >= EXPORT_BLOCK) await flush();
        progress(Math.min(i + 3, total));
      }
      if (seen.size === 0) throw new Error(encodeBridgeError('NOT_FOUND', 'Ninguna canción se encontró en Spotify.'));
      await flush();
    } catch (error) {
      failure = error;
      // Último intento de dejar en la lista lo ya encontrado (si la causa fue un corte pasajero).
      if (playlist && pending.length) await flush().catch(() => undefined);
    } finally {
      this.onEvent?.({ type: 'progress', progress: null });
    }

    if (!playlist) throw failure ?? new Error(encodeBridgeError('NOT_FOUND', 'Ninguna canción se encontró en Spotify.'));
    const result: CreatedPlaylist = {
      id: playlist.id,
      url: playlist.external_urls?.spotify ?? `${SPOTIFY_URL}/playlist/${playlist.id}`,
      added,
      total,
    };
    if (failure) {
      result.partial = true;
      result.failure = decodeBridgeError(failure).message;
    }
    return result;
  }

  /** Abre en la app de Spotify si está instalada; si no, en el navegador. */
  async open(target: { uri?: string; query?: string }): Promise<void> {
    const uri = target.uri ?? (target.query ? `spotify:search:${encodeURIComponent(target.query)}` : null);
    // Llega desde la interfaz (y puede venir de datos sincronizados): solo URIs de Spotify bien formadas.
    if (!isSpotifyUri(uri)) return;
    try {
      await shell.openExternal(uri);
    } catch {
      const web = target.uri
        ? `${SPOTIFY_URL}/${target.uri.split(':').slice(1).join('/')}`
        : `${SPOTIFY_URL}/search/${encodeURIComponent(target.query ?? '')}`;
      await shell.openExternal(web);
    }
  }
}
