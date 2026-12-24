import { BrowserWindow, type Session } from 'electron';
import type { AccountsState, AccountStatus, ServiceId } from '@shared/types';
import { clearDomains } from './session';
import type { SpotifyService } from './spotify';
import type { YouTubeService } from './youtube';

/**
 * Inicios de sesión con las páginas OFICIALES de Google y Spotify, dentro de la app.
 * La app nunca ve tu contraseña: solo conserva las cookies de sesión, como un navegador.
 */

const LOGIN_URLS: Record<ServiceId, string> = {
  youtube:
    'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=' +
    encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&next=https%3A%2F%2Fmusic.youtube.com%2F'),
  spotify: 'https://accounts.spotify.com/es/login?continue=' + encodeURIComponent('https://open.spotify.com/'),
};

const DONE_HOSTS: Record<ServiceId, string> = {
  youtube: 'music.youtube.com',
  spotify: 'open.spotify.com',
};

const DOMAINS: Record<ServiceId, string[]> = {
  youtube: ['youtube.com', 'google.com', 'music.youtube.com', 'accounts.google.com', 'youtube-nocookie.com'],
  spotify: ['spotify.com', 'open.spotify.com', 'accounts.spotify.com'],
};

const LOGIN_HOSTS: Record<ServiceId, RegExp> = {
  youtube: /(?:^|\.)(?:google\.com|youtube\.com|gstatic\.com)$/i,
  spotify: /(?:^|\.)(?:spotify\.com|scdn\.co|google\.com|gstatic\.com|apple\.com|facebook\.com|fbcdn\.net)$/i,
};

const isAllowedLoginUrl = (service: ServiceId, raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && LOGIN_HOSTS[service].test(parsed.hostname);
  } catch {
    return false;
  }
};

export class AccountsManager {
  #loginWindow: BrowserWindow | null = null;
  #cache: AccountsState | null = null;
  #hydrating = new Set<ServiceId>();
  #limitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly parent: BrowserWindow,
    private readonly ses: Session,
    private readonly youtube: YouTubeService,
    private readonly spotify: SpotifyService,
    private readonly onChange: (state: AccountsState) => void,
  ) {
    // Pausas de Spotify y avance de una exportación llegan a la interfaz por el mismo aviso de cuentas.
    spotify.onEvent = (event) => {
      if (!this.#cache) return;
      const current = this.#cache.spotify;
      if (event.type === 'limited') {
        this.#publish({ ...current, issue: 'limited', retryAt: event.retryAt });
        this.#scheduleLimitEnd(event.retryAt);
      } else {
        const { exportProgress: _old, ...rest } = current;
        this.#publish(event.progress ? { ...rest, exportProgress: event.progress } : rest);
      }
    };
  }

  #publish(spotify: AccountStatus): void {
    if (!this.#cache) return;
    this.#cache = { ...this.#cache, spotify };
    this.onChange(this.#cache);
  }

  /** Al terminar la pausa, el estado «limitado» se quita solo (sin gastar red). */
  #scheduleLimitEnd(retryAt: number): void {
    if (this.#limitTimer) clearTimeout(this.#limitTimer);
    this.#limitTimer = setTimeout(() => {
      this.#limitTimer = null;
      void this.spotify.quickAccount().then((spotify) => {
        const progress = this.#cache?.spotify.exportProgress;
        this.#publish(progress ? { ...spotify, exportProgress: progress } : spotify);
      });
    }, Math.max(0, retryAt - Date.now()) + 500);
    this.#limitTimer.unref?.();
  }

  /** ¿El estado guardado ya no vale (fallo, o pausa de Spotify que terminó)? */
  #stale(): boolean {
    const sp = this.#cache?.spotify;
    if (!sp) return true;
    if (sp.error) return true;
    if (sp.issue) return sp.issue !== 'limited' || (sp.retryAt ?? 0) <= Date.now();
    return false;
  }

  /**
   * Sin `refresh` (arranque) la respuesta es inmediata: solo se mira si hay sesión (cookies). Nombre y
   * foto de YouTube llegan después por el aviso de cambios; Spotify no abre su reproductor oculto ni
   * consulta /me hasta que alguien lo necesita (Ajustes vuelve a pedir el estado).
   */
  async get(refresh = false): Promise<AccountsState> {
    if (refresh) {
      const [youtube, spotify] = await Promise.all([this.youtube.account(), this.spotify.account()]);
      this.#cache = { youtube, spotify };
      return this.#cache;
    }
    if (this.#cache) {
      const { youtube, spotify } = this.#cache;
      if (this.#stale()) {
        // Un error o un fallo pasajero NO se levanta sin verificarlo: quickAccount() no usa la red y diría
        // «Conectado». Se conserva el estado y se verifica de verdad en segundo plano (account()).
        const unverified = spotify.error || (spotify.issue && spotify.issue !== 'limited');
        if (unverified) void this.#hydrate('spotify');
        else {
          // Terminó una pausa 429: se quita sin red y se completa el perfil.
          const quick = await this.spotify.quickAccount();
          this.#cache = { ...this.#cache, spotify: quick };
          if (quick.connected && !quick.name) void this.#hydrate('spotify');
        }
      } else if (spotify.connected && !spotify.name) void this.#hydrate('spotify');
      // Ajustes también completa YouTube si no llegó al arrancar.
      if (youtube.connected && !youtube.name && !youtube.error) void this.#hydrate('youtube');
      return this.#cache;
    }
    const [ytLoggedIn, spotify] = await Promise.all([this.youtube.isLoggedIn(), this.spotify.quickAccount()]);
    this.#cache = { youtube: { connected: ytLoggedIn }, spotify };
    if (ytLoggedIn) void this.#hydrate('youtube');
    return this.#cache;
  }

  /** Completa el perfil de un servicio en segundo plano y avisa a la interfaz cuando llega. */
  async #hydrate(service: ServiceId): Promise<void> {
    if (this.#hydrating.has(service)) return;
    this.#hydrating.add(service);
    try {
      const status = await (service === 'youtube' ? this.youtube.account() : this.spotify.account());
      if (!this.#cache) return;
      this.#cache = { ...this.#cache, [service]: status };
      this.onChange(this.#cache);
    } finally {
      this.#hydrating.delete(service);
    }
  }

  async #refreshAndNotify(): Promise<AccountsState> {
    const state = await this.get(true);
    this.onChange(state);
    return state;
  }

  login(service: ServiceId): Promise<AccountsState> {
    if (this.#loginWindow && !this.#loginWindow.isDestroyed()) {
      this.#loginWindow.focus();
      return this.get();
    }

    return new Promise((resolve) => {
      // En Linux/Wayland una ventana hija con `parent` puede dejar la ventana principal en negro al cerrarse o fallar.
      const win = new BrowserWindow({
        parent: process.platform === 'linux' ? undefined : this.parent,
        modal: false,
        width: 520,
        height: 760,
        minWidth: 420,
        minHeight: 560,
        title: service === 'youtube' ? 'Conectar YouTube Music' : 'Conectar Spotify',
        backgroundColor: '#ffffff',
        autoHideMenuBar: true,
        webPreferences: { session: this.ses, sandbox: true, contextIsolation: true },
      });
      this.#loginWindow = win;
      win.webContents.setAudioMuted(true);
      const guardContents = (contents: Electron.WebContents, main: boolean) => {
        contents.setAudioMuted(true);
        contents.setWindowOpenHandler(({ url }) => {
          // «Continuar con Google / Apple / Facebook» en Spotify abre una ventana aparte que debe
          // seguir conectada a la del inicio de sesión, solo dentro de hosts HTTPS permitidos.
          if (service === 'spotify' && isAllowedLoginUrl(service, url)) {
            return {
              action: 'allow',
              overrideBrowserWindowOptions: {
                parent: process.platform === 'linux' ? undefined : win,
                width: 500,
                height: 700,
                autoHideMenuBar: true,
                webPreferences: { session: this.ses, sandbox: true, contextIsolation: true },
              },
            };
          }
          if (isAllowedLoginUrl(service, url)) void contents.loadURL(url);
          return { action: 'deny' };
        });
        contents.on('will-navigate', (event, url) => {
          // La ventana principal puede ir a cualquier https: el acceso de una empresa o universidad
          // (Okta, Microsoft…) envía su formulario a un host que no se puede listar de antemano.
          if (main ? !/^https:\/\//i.test(url) : !isAllowedLoginUrl(service, url)) event.preventDefault();
        });
        contents.on('did-create-window', (child) => {
          guardContents(child.webContents, false);
        });
      };
      guardContents(win.webContents, true);

      let closingSoon = false;
      const checkDone = async (url: string) => {
        if (closingSoon) return;
        let host = '';
        let protocol = '';
        try {
          const parsed = new URL(url);
          host = parsed.host;
          protocol = parsed.protocol;
        } catch {
          return;
        }
        if (protocol !== 'https:' || host !== DONE_HOSTS[service]) return;
        const ok = service === 'youtube' ? await this.youtube.isLoggedIn() : await this.spotify.isLoggedIn();
        if (ok) {
          closingSoon = true;
          setTimeout(() => !win.isDestroyed() && win.close(), 900);
        }
      };
      win.webContents.on('did-navigate', (_e, url) => void checkDone(url));
      win.webContents.on('did-navigate-in-page', (_e, url) => void checkDone(url));

      // Spotify a veces rechaza el inicio de sesión dentro de apps («Ha habido un error…»): si
      // aparece ese aviso, se cierra la ventana y la app ofrece conectarlo desde tu navegador.
      let blocked = false;
      const probe =
        service === 'spotify'
          ? setInterval(() => {
              if (win.isDestroyed() || win.webContents.isDestroyed() || closingSoon || blocked) return;
              if (!/^https:\/\/accounts\.spotify\.com\//.test(win.webContents.getURL())) return;
              void win.webContents
                .executeJavaScript('document.body ? document.body.innerText.slice(0, 4000) : ""', true)
                .then((text: unknown) => {
                  if (blocked || !/Ha habido un error|Se ha producido un error|Something went wrong|An error occurred/i.test(String(text))) return;
                  blocked = true;
                  setTimeout(() => !win.isDestroyed() && win.close(), 1800);
                })
                .catch(() => undefined);
            }, 1500)
          : null;

      win.webContents.on?.('render-process-gone', () => {
        if (!win.isDestroyed()) win.close();
      });

      win.on('closed', () => {
        if (probe) clearInterval(probe);
        this.#loginWindow = null;
        if (service === 'youtube') this.youtube.invalidate();
        else this.spotify.forgetToken();
        if (!this.parent.isDestroyed()) {
          this.parent.focus();
          this.parent.webContents?.invalidate?.();
        }
        void this.#refreshAndNotify().then((state) => {
          if (blocked && !state.spotify.connected) {
            resolve({ ...state, spotify: { ...state.spotify, error: 'Spotify no dejó iniciar sesión dentro de la app.' } });
          } else resolve(state);
        });
      });
      void win.loadURL(LOGIN_URLS[service]);
    });
  }

  /** Conectar Spotify pegando la cookie de tu navegador (si la ventana de inicio de sesión falla). */
  async spotifyCookie(value: string): Promise<AccountsState> {
    await this.spotify.connectWithCookie(value);
    return this.#refreshAndNotify();
  }

  /** Conectar Spotify con app propia vía OAuth 2.0 + PKCE en loopback 127.0.0.1. */
  async spotifyPkce(clientId: string): Promise<AccountsState> {
    await this.spotify.connectWithPkce(clientId);
    return this.#refreshAndNotify();
  }

  spotifyPkceStatus() {
    return this.spotify.pkceStatus();
  }

  async logout(service: ServiceId): Promise<AccountsState> {
    await clearDomains(this.ses, DOMAINS[service]);
    if (service === 'youtube') this.youtube.invalidate();
    else this.spotify.clearPkce();
    return this.#refreshAndNotify();
  }
}
