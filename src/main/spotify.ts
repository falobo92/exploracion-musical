import { BrowserWindow, shell, type Session } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import type { AccountStatus, CreatedPlaylist, PlaylistSummary, Track } from '@shared/types';
import { overlap } from '@shared/text';
import { hasCookie } from './session';

/**
 * Spotify con TU sesión: la app abre el reproductor web oficial (oculto) con tus cookies y
 * reutiliza el token de acceso que él mismo obtiene. No hay "Client ID", claves ni registro de apps.
 * La reproducción se hace en tu app de Spotify (abrir pista) o vía YouTube Music dentro de Atlas.
 */

const SPOTIFY_URL = 'https://open.spotify.com';
const API = 'https://api.spotify.com/v1';
const TOKEN_TTL_MS = 45 * 60 * 1000;
const TOKEN_WAIT_MS = 25_000;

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
    const value = String(raw ?? '')
      .trim()
      .replace(/^sp_dc\s*[=:]\s*/i, '')
      .replace(/^["']|["';]$/g, '');
    if (!/^[A-Za-z0-9_-]{60,1000}$/.test(value)) {
      throw new Error(encodeBridgeError('UNSUPPORTED', 'Eso no parece el valor de «sp_dc». Copia solo el valor (una línea larga de letras y números).'));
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
    } catch {
      await this.ses.cookies.remove(SPOTIFY_URL, 'sp_dc').catch(() => undefined);
      this.forgetToken();
      throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Spotify no aceptó esa cookie. Vuelve a copiarla con la sesión iniciada en open.spotify.com.'));
    }
  }

  isLoggedIn(): Promise<boolean> {
    return hasCookie(this.ses, SPOTIFY_URL, ['sp_dc']);
  }

  forgetToken(): void {
    this.#token = null;
    this.#meId = null;
  }

  async #getToken(force = false): Promise<string> {
    if (!force && this.#token && this.#token.expires > Date.now()) return this.#token.value;
    if (!(await this.isLoggedIn())) {
      throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'Conecta tu cuenta de Spotify para usar esta función.'));
    }
    if (this.#pendingToken) return this.#pendingToken;

    this.#pendingToken = new Promise<string>((resolve, reject) => {
      const win = new BrowserWindow({
        show: false,
        width: 1100,
        height: 800,
        webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, backgroundThrottling: false },
      });
      win.webContents.setAudioMuted(true);
      this.#sniff(win.webContents.id);
      const finish = (error: Error | null, token?: string) => {
        clearTimeout(timer);
        this.#sniff(null);
        if (!win.isDestroyed()) win.destroy();
        this.#pendingToken = null;
        if (error) reject(error);
        else resolve(token!);
      };
      const timer = setTimeout(
        () => finish(new Error(encodeBridgeError('UPSTREAM', 'Spotify no respondió a tiempo. Intenta de nuevo.'))),
        TOKEN_WAIT_MS,
      );
      this.#token = force ? null : this.#token;
      this.#tokenWaiters.push((token) => finish(null, token));
      win.loadURL(`${SPOTIFY_URL}/`).catch(() => undefined);
    });
    return this.#pendingToken;
  }

  async #api<T>(path: string, init: { method?: string; body?: unknown } = {}, retried = false): Promise<T> {
    const token = await this.#getToken(retried);
    const res = await this.ses.fetch(path.startsWith('http') ? path : `${API}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 401 && !retried) return this.#api<T>(path, init, true);
    if (res.status === 429) {
      throw new Error(encodeBridgeError('UPSTREAM', 'Spotify pide esperar un momento (demasiadas peticiones).'));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(encodeBridgeError('UPSTREAM', `Spotify respondió ${res.status}: ${text.slice(0, 160)}`));
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async account(): Promise<AccountStatus> {
    if (!(await this.isLoggedIn())) return { connected: false };
    try {
      const me = await this.#api<{ id: string; display_name?: string; images?: SpotifyImage[]; product?: string }>('/me');
      this.#meId = me.id;
      return {
        connected: true,
        name: me.display_name || me.id,
        avatar: pickImage(me.images, 64),
        plan: me.product === 'premium' ? 'Premium' : me.product ? 'Free' : undefined,
      };
    } catch (error) {
      return { connected: true, name: 'Spotify', error: error instanceof Error ? error.message : String(error) };
    }
  }

  async search(query: string, limit = 20): Promise<Track[]> {
    const data = await this.#api<{ tracks?: { items: SpotifyTrack[] } }>(
      `/search?${new URLSearchParams({ q: query, type: 'track', limit: String(Math.min(limit, 50)) })}`,
    );
    return (data.tracks?.items ?? []).filter(Boolean).map(toTrack);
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
    } catch {
      data = await this.#api<Page>(`/playlists/${playlistId}/tracks?limit=${Math.min(limit, 100)}`);
    }
    return (data.items ?? [])
      .map((i) => i.track ?? i.item)
      .filter((t): t is SpotifyTrack => Boolean(t && t.id && t.uri?.startsWith('spotify:track:')))
      .map(toTrack);
  }

  /** Encuentra la versión de Spotify de una pista (por artista y título). */
  async match(track: Track): Promise<string | null> {
    if (track.spotifyUri) return track.spotifyUri;
    const strict = `track:"${track.title.replace(/"/g, '')}" artist:"${track.artist.split(',')[0].replace(/"/g, '')}"`;
    let results = await this.search(strict, 5).catch(() => []);
    if (results.length === 0) results = await this.search(`${track.artist} ${track.title}`, 5).catch(() => []);
    const best = results
      .map((r) => ({ r, score: overlap(track.title, r.title) * 0.6 + overlap(track.artist, r.artist) * 0.4 }))
      .sort((a, b) => b.score - a.score)[0];
    if (!best || best.score < 0.55) return null;
    return best.r.spotifyUri ?? null;
  }

  async createPlaylist(name: string, description: string, tracks: Track[]): Promise<CreatedPlaylist> {
    if (!this.#meId) await this.account();
    if (!this.#meId) throw new Error(encodeBridgeError('NOT_LOGGED_IN', 'No se pudo leer tu perfil de Spotify.'));

    const uris: string[] = [];
    for (const track of tracks) {
      const uri = await this.match(track).catch(() => null);
      if (uri && !uris.includes(uri)) uris.push(uri);
    }
    if (uris.length === 0) throw new Error(encodeBridgeError('NOT_FOUND', 'Ninguna canción se encontró en Spotify.'));

    // Spotify cambió la ruta en 2026 (/me/playlists); la antigua queda de respaldo.
    type Created = { id: string; external_urls?: { spotify?: string } };
    const body = { name, description, public: false };
    const playlist = await this.#api<Created>('/me/playlists', { method: 'POST', body }).catch(() =>
      this.#api<Created>(`/users/${encodeURIComponent(this.#meId!)}/playlists`, { method: 'POST', body }),
    );
    for (let i = 0; i < uris.length; i += 100) {
      const chunk = uris.slice(i, i + 100);
      try {
        await this.#api(`/playlists/${playlist.id}/items`, { method: 'POST', body: { uris: chunk } });
      } catch {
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
