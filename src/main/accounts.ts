import { BrowserWindow, type Session } from 'electron';
import type { AccountsState, ServiceId } from '@shared/types';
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

export class AccountsManager {
  #loginWindow: BrowserWindow | null = null;
  #cache: AccountsState | null = null;

  constructor(
    private readonly parent: BrowserWindow,
    private readonly ses: Session,
    private readonly youtube: YouTubeService,
    private readonly spotify: SpotifyService,
    private readonly onChange: (state: AccountsState) => void,
  ) {}

  async get(refresh = false): Promise<AccountsState> {
    if (this.#cache && !refresh && !this.#cache.spotify.error) return this.#cache;
    const [youtube, spotify] = await Promise.all([this.youtube.account(), this.spotify.account()]);
    this.#cache = { youtube, spotify };
    return this.#cache;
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
      const win = new BrowserWindow({
        parent: this.parent,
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
      win.webContents.setWindowOpenHandler(({ url }) => {
        // «Continuar con Google / Apple / Facebook» en Spotify abre una ventana aparte que debe
        // seguir conectada a la del inicio de sesión.
        if (service === 'spotify' && /^https:\/\//.test(url)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              parent: win,
              width: 500,
              height: 700,
              autoHideMenuBar: true,
              webPreferences: { session: this.ses, sandbox: true, contextIsolation: true },
            },
          };
        }
        void win.loadURL(url);
        return { action: 'deny' };
      });

      let closingSoon = false;
      const checkDone = async (url: string) => {
        if (closingSoon) return;
        let host = '';
        try {
          host = new URL(url).host;
        } catch {
          return;
        }
        if (host !== DONE_HOSTS[service]) return;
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
              if (win.isDestroyed() || closingSoon || blocked) return;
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

      win.on('closed', () => {
        if (probe) clearInterval(probe);
        this.#loginWindow = null;
        if (service === 'youtube') this.youtube.invalidate();
        else this.spotify.forgetToken();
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

  async logout(service: ServiceId): Promise<AccountsState> {
    await clearDomains(this.ses, DOMAINS[service]);
    if (service === 'youtube') this.youtube.invalidate();
    else this.spotify.forgetToken();
    return this.#refreshAndNotify();
  }
}
