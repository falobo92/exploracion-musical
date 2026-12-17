import { BrowserWindow, shell, type Session } from 'electron';
import { decodeBridgeError, encodeBridgeError } from '@shared/bridge';
import type { AccountStatus, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { bestRecording, spotifyTrackQuery } from '@shared/trackMatch';
import { hasCookie } from './session';
import { extractSpDc } from '@shared/spotifyCookie';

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

/** Spotify respondió que la sesión es anónima: la cookie no vale o caducó. */
class AnonymousSession extends Error {
  constructor() {
    super(encodeBridgeError('NOT_LOGGED_IN', 'Tu sesión de Spotify se cerró o caducó. Vuelve a conectarla en Ajustes.'));
  }
}

class SpotifyApiError extends Error {
  constructor(readonly status: number, message: string) {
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

  constructor(private readonly ses: Session) {}

  /**
   * El reproductor web manda su token en cada petición a la API: se lee de ahí, pero solo
   * mientras está abierta la ventana oculta del reproductor. Escuchar todo spotify.com también
   * interceptaba la página de inicio de sesión, y Spotify (con su captcha) la rechazaba.
   */
  #sniff(webContentsId: number | null): void {
    if (webContentsId === null) {
      this.ses.webRequest.onBeforeSendHeaders(null);
      return;
    }
    this.ses.webRequest.onBeforeSendHeaders({ urls: ['https://*.spotify.com/*'] }, (details, callback) => {
      if (details.webContentsId === webContentsId) {
        const auth = Object.entries(details.requestHeaders).find(([k]) => k.toLowerCase() === 'authorization')?.[1];
        if (auth && /^Bearer\s+\S{40,}/.test(auth) && !details.url.startsWith(API)) {
          const value = auth.replace(/^Bearer\s+/, '');
          if (!this.#token || this.#token.value !== value) {
            this.#token = { value, expires: Date.now() + TOKEN_TTL_MS };
            this.#tokenWaiters.splice(0).forEach((resolve) => resolve(value));
          }
        }
      }
      callback({ requestHeaders: details.requestHeaders });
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
    try {
      const me = await this.#api<{ id: string }>('/me');
      this.#meId = me.id;
    } catch (error) {
      // Solo se borra si Spotify dijo que esa sesión no vale; si fue la red o una demora, se puede reintentar.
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
      throw error;
    }
  }

  isLoggedIn(): Promise<boolean> {
    return hasCookie(this.ses, SPOTIFY_URL, ['sp_dc']);
  }

  forgetToken(): void {
    this.#session.abort();
    this.#session = new AbortController();
    this.#token = null;
    this.#meId = null;
    this.#name = null;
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
        if (!win.isDestroyed()) win.destroy();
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
      throw new SpotifyApiError(429, `Spotify pide esperar ${waitLabel((this.#retryAt - Date.now()) / 1000)} antes de volver a consultar.`);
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
      throw new SpotifyApiError(429, `Spotify pide esperar ${waitLabel(seconds)} antes de volver a consultar.`);
    }
    if (res.status === 403) throw new SpotifyApiError(403, 'Spotify no autorizó esta operación con tu cuenta.');
    if (!res.ok) throw new SpotifyApiError(res.status, `Spotify respondió con un error (${res.status}).`);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async account(): Promise<AccountStatus> {
    if (!(await this.isLoggedIn())) return { connected: false };
    try {
      const me = await this.#api<{ id: string; display_name?: string; images?: SpotifyImage[]; product?: string }>('/me');
      this.#meId = me.id;
      this.#name = me.display_name || me.id;
      return {
        connected: true,
        name: this.#name,
        avatar: pickImage(me.images, 64),
        plan: me.product === 'premium' ? 'Premium' : me.product ? 'Free' : undefined,
      };
    } catch (error) {
      this.#meId = null;
      // Solo una sesión cerrada desconecta. Una demora del reproductor web, la red o una pausa
      // pedida por Spotify son pasajeras: la cuenta sigue conectada y la próxima consulta reintenta.
      if (error instanceof AnonymousSession || (error instanceof SpotifyApiError && error.status === 403)) {
        return { connected: false, error: decodeBridgeError(error).message };
      }
      console.warn('[spotify] cuenta:', decodeBridgeError(error).message);
      return { connected: true, name: this.#name ?? 'Spotify' };
    }
  }

  async search(query: string, limit = 20): Promise<Track[]> {
    if (!query.trim()) return [];
    const data = await this.#api<{ tracks?: { items: SpotifyTrack[] } }>(
      `/search?${new URLSearchParams({ q: query.trim(), type: 'track', limit: String(Math.max(1, Math.min(limit, 10))) })}`,
    );
    return (data.tracks?.items ?? []).filter((t) => t?.id && t.name && t.artists?.length && t.uri?.startsWith('spotify:track:')).map(toTrack);
  }

  async myPlaylists(): Promise<PlaylistSummary[]> {
    const data = await this.#api<{
      items: Array<{ id: string; name: string; owner?: { display_name?: string }; images?: SpotifyImage[]; tracks?: { total?: number }; external_urls?: { spotify?: string } }>;
    }>('/me/playlists?limit=50');
    return (data.items ?? []).filter(Boolean).map((p) => ({
      id: p.id,
      title: p.name,
      author: p.owner?.display_name,
      thumbnail: pickImage(p.images),
      count: p.tracks?.total !== undefined ? `${p.tracks.total} canciones` : undefined,
      url: p.external_urls?.spotify ?? `${SPOTIFY_URL}/playlist/${p.id}`,
      service: 'spotify' as const,
    }));
  }

  async playlistTracks(playlistId: string, limit = 100): Promise<Track[]> {
    type Page = { items: Array<{ track?: SpotifyTrack | null; item?: SpotifyTrack | null }> };
    let data: Page;
    try {
      data = await this.#api<Page>(`/playlists/${playlistId}/items?limit=${Math.min(limit, 100)}`);
    } catch (error) {
      if (!legacyEndpoint(error)) throw error;
      data = await this.#api<Page>(`/playlists/${playlistId}/tracks?limit=${Math.min(limit, 100)}`);
    }
    return (data.items ?? [])
      .map((i) => i.track ?? i.item)
      .filter((t): t is SpotifyTrack => Boolean(t && t.id && t.uri?.startsWith('spotify:track:')))
      .map(toTrack);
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

  async createPlaylist(name: string, description: string, tracks: Track[]): Promise<CreatedPlaylist> {
    if (!this.#meId) {
      const status = await this.account();
      if (!status.connected) throw new Error(status.error ?? encodeBridgeError('NOT_LOGGED_IN', 'Conecta tu cuenta de Spotify.'));
    }

    // Tres coincidencias en paralelo, manteniendo el orden y sin ocultar errores de sesión o cuota.
    const uris: string[] = [];
    for (let i = 0; i < tracks.length; i += 3) {
      const matches = await Promise.all(tracks.slice(i, i + 3).map((track) => this.match(track)));
      for (const uri of matches) if (uri && !uris.includes(uri)) uris.push(uri);
    }
    if (uris.length === 0) throw new Error(encodeBridgeError('NOT_FOUND', 'Ninguna canción se encontró en Spotify.'));

    // Spotify cambió la ruta en 2026 (/me/playlists); la antigua queda de respaldo.
    type Created = { id: string; external_urls?: { spotify?: string } };
    const body = { name, description, public: false };
    const playlist = await this.#api<Created>('/me/playlists', { method: 'POST', body }).catch((error) => {
      if (!legacyEndpoint(error)) throw error;
      return this.#api<Created>(`/users/${encodeURIComponent(this.#meId!)}/playlists`, { method: 'POST', body });
    });
    for (let i = 0; i < uris.length; i += 100) {
      const chunk = uris.slice(i, i + 100);
      try {
        await this.#api(`/playlists/${playlist.id}/items`, { method: 'POST', body: { uris: chunk } });
      } catch (error) {
        if (!legacyEndpoint(error)) throw error;
        await this.#api(`/playlists/${playlist.id}/tracks`, { method: 'POST', body: { uris: chunk } });
      }
    }
    return {
      id: playlist.id,
      url: playlist.external_urls?.spotify ?? `${SPOTIFY_URL}/playlist/${playlist.id}`,
      added: uris.length,
      total: tracks.length,
    };
  }

  /** Abre en la app de Spotify si está instalada; si no, en el navegador. */
  async open(target: { uri?: string; query?: string }): Promise<void> {
    const uri = target.uri ?? (target.query ? `spotify:search:${encodeURIComponent(target.query)}` : null);
    if (!uri) return;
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
