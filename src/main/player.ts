import { join } from 'node:path';
import { BrowserWindow, WebContentsView, type Session } from 'electron';
import type { PlayerCommand, PlayerState, PlayerStatus, Rect } from '@shared/types';

/**
 * Reproductor: una vista web oculta con YouTube Music y TU sesión.
 * - Con Premium: sin anuncios, audio de calidad y todo el catálogo.
 * - Tu historial y recomendaciones de YouTube Music se alimentan con lo que escuchas.
 * La interfaz lo controla con la API del reproductor de la propia página (`#movie_player`).
 */

const MUSIC_ORIGIN = 'https://music.youtube.com';
const POLL_MS = 500;
/** Tiempo durante el que un cambio de vídeo se considera "nuestro" tras pedir una carga. */
const LOAD_GRACE_MS = 6000;
/** Si a los 12 s la canción no empezó a cargar, algo la frena: se revisa; a los 25 s se recarga; a los 40 s, error. */
const STUCK_MS = 12_000;
const RELOAD_MS = 25_000;
const GIVE_UP_MS = 40_000;
const MUSIC_HOST = 'music.youtube.com';

const STATE_SCRIPT = `(() => {
  const p = document.getElementById('movie_player');
  const v = document.querySelector('video');
  const you = document.querySelector('ytmusic-you-there-renderer button, ytmusic-you-there-renderer tp-yt-paper-button');
  if (you) you.click();
  if (!p || typeof p.getPlayerState !== 'function') return { ready: false };
  const d = typeof p.getVideoData === 'function' ? p.getVideoData() : null;
  const err = document.querySelector('.ytp-error-content-wrap-reason, .ytp-error .ytp-error-content');
  return {
    ready: true,
    videoId: (d && d.video_id) || null,
    state: p.getPlayerState(),
    time: typeof p.getCurrentTime === 'function' ? p.getCurrentTime() : (v ? v.currentTime : 0),
    duration: typeof p.getDuration === 'function' ? p.getDuration() : (v ? v.duration : 0),
    volume: typeof p.getVolume === 'function' ? p.getVolume() : 100,
    muted: typeof p.isMuted === 'function' ? p.isMuted() : false,
    ad: p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'),
    error: err ? (err.textContent || '').trim().slice(0, 160) : null,
  };
})()`;

/** CSS que deja solo el vídeo, a pantalla completa dentro de la vista. */
const VIDEO_ONLY_CSS = `
  html, body { background: #000 !important; overflow: hidden !important; }
  ytmusic-nav-bar, ytmusic-player-bar, #nav-bar-background, #player-bar-background,
  ytmusic-tab-renderer, #side-panel, .ytmusic-player-page #main-panel ~ *, tp-yt-app-drawer { visibility: hidden !important; }
  #movie_player, #player, ytmusic-player { visibility: visible !important; }
  #movie_player { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483646 !important; background: #000 !important; }
  #movie_player video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; object-fit: contain !important; }
`;

interface RawState {
  ready: boolean;
  videoId?: string | null;
  state?: number;
  time?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  ad?: boolean;
  error?: string | null;
}

function statusFromYt(state: number | undefined): PlayerStatus {
  switch (state) {
    case 1:
      return 'playing';
    case 2:
      return 'paused';
    case 3:
      return 'buffering';
    case 0:
      return 'ended';
    case 5:
      return 'paused';
    default:
      return 'loading';
  }
}

export class PlayerController {
  #view: WebContentsView | null = null;
  #pageReady = false;
  #expectedVideoId: string | null = null;
  #loadRequestedAt = 0;
  #wantPlaying = false;
  #endedSent = false;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #videoRect: Rect | null = null;
  #cssKey: string | null = null;
  #volume = 80;
  #muted = false;
  #reloaded = false;
  #stuckHandled = false;
  #verifyWindow: BrowserWindow | null = null;
  #state: PlayerState = { videoId: null, status: 'idle', position: 0, duration: 0, volume: 80, muted: false, isAd: false };

  constructor(
    private readonly window: BrowserWindow,
    private readonly ses: Session,
    private readonly emitState: (state: PlayerState) => void,
    private readonly emitCommand: (command: PlayerCommand) => void,
  ) {}

  get state(): PlayerState {
    return this.#state;
  }

  #ensureView(): WebContentsView {
    if (this.#view && !this.#view.webContents.isDestroyed()) return this.#view;

    const view = new WebContentsView({
      webPreferences: {
        session: this.ses,
        preload: join(import.meta.dirname, '../preload/player.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    view.setBackgroundColor('#000000');
    view.setVisible(false);
    this.window.contentView.addChildView(view);

    const contents = view.webContents;
    contents.setAudioMuted(false);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => {
      if (isMainFrame) this.#pageReady = false;
    });
    contents.on('dom-ready', () => {
      this.#pageReady = true;
      this.#cssKey = null;
      void this.#applyVideoCss();
    });
    contents.on('render-process-gone', () => {
      this.#pageReady = false;
      this.#setState({ status: 'error', error: 'El reproductor se cerró inesperadamente.' });
    });

    this.#view = view;
    this.#startPolling();
    return view;
  }

  /** Eventos del preload de la vista (fin de pista, teclas multimedia). */
  handleViewEvent(event: { type: string; videoId?: string }): void {
    if (event.type === 'ended') this.#signalEnded();
    if (event.type === 'nexttrack') this.emitCommand('next');
    if (event.type === 'previoustrack') this.emitCommand('previous');
  }

  async #exec<T>(code: string): Promise<T | null> {
    const view = this.#view;
    if (!view || view.webContents.isDestroyed() || !this.#pageReady) return null;
    try {
      return (await view.webContents.executeJavaScript(code, true)) as T;
    } catch {
      return null;
    }
  }

  async load(videoId: string, options: { autoplay?: boolean; start?: number } = {}): Promise<void> {
    const view = this.#ensureView();
    const autoplay = options.autoplay ?? true;
    const start = Math.max(0, Math.floor(options.start ?? 0));
    this.#expectedVideoId = videoId;
    this.#loadRequestedAt = Date.now();
    this.#wantPlaying = autoplay;
    this.#endedSent = false;
    this.#reloaded = false;
    this.#stuckHandled = false;
    this.#setState({ videoId, status: 'loading', position: start, duration: 0, isAd: false, error: undefined, verifying: false });

    // Camino rápido: la página ya está cargada, cambiamos de vídeo sin recargar.
    const swapped = await this.#exec<boolean>(`(() => {
      const p = document.getElementById('movie_player');
      if (!p || typeof p.loadVideoById !== 'function') return false;
      p.loadVideoById({ videoId: ${JSON.stringify(videoId)}, startSeconds: ${start} });
      return true;
    })()`);

    if (!swapped) {
      const url = `${MUSIC_ORIGIN}/watch?v=${encodeURIComponent(videoId)}${start ? `&t=${start}s` : ''}`;
      await view.webContents.loadURL(url).catch(() => undefined);
    }
    await this.#applyVolume();
  }

  async play(): Promise<void> {
    this.#wantPlaying = true;
    await this.#exec(`document.getElementById('movie_player')?.playVideo?.()`);
  }

  async pause(): Promise<void> {
    this.#wantPlaying = false;
    await this.#exec(`document.getElementById('movie_player')?.pauseVideo?.()`);
  }

  async stop(): Promise<void> {
    this.#wantPlaying = false;
    this.#expectedVideoId = null;
    await this.#exec(`document.getElementById('movie_player')?.stopVideo?.()`);
    this.#setState({ videoId: null, status: 'idle', position: 0, duration: 0, isAd: false });
  }

  async seek(seconds: number): Promise<void> {
    await this.#exec(`document.getElementById('movie_player')?.seekTo?.(${Math.max(0, Number(seconds) || 0)}, true)`);
  }

  async setVolume(volume: number): Promise<void> {
    this.#volume = Math.max(0, Math.min(100, Math.round(volume)));
    await this.#applyVolume();
    this.#setState({ volume: this.#volume });
  }

  async setMuted(muted: boolean): Promise<void> {
    this.#muted = muted;
    await this.#applyVolume();
    this.#setState({ muted });
  }

  async #applyVolume(): Promise<void> {
    await this.#exec(`(() => {
      const p = document.getElementById('movie_player');
      if (!p) return;
      p.setVolume?.(${this.#volume});
      ${this.#muted ? 'p.mute?.()' : 'p.unMute?.()'};
    })()`);
  }

  setVideoRect(rect: Rect | null): void {
    this.#videoRect = rect;
    const view = this.#ensureView();
    if (rect && rect.width > 40 && rect.height > 40) {
      view.setBounds({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
      view.setBorderRadius(14);
      view.setVisible(true);
    } else {
      view.setVisible(false);
    }
    void this.#applyVideoCss();
  }

  async #applyVideoCss(): Promise<void> {
    const view = this.#view;
    if (!view || !this.#pageReady) return;
    if (this.#cssKey) {
      await view.webContents.removeInsertedCSS(this.#cssKey).catch(() => undefined);
      this.#cssKey = null;
    }
    // Siempre ocultamos la interfaz de YouTube Music: la vista solo se usa como reproductor.
    this.#cssKey = await view.webContents.insertCSS(VIDEO_ONLY_CSS).catch(() => null);
  }

  #startPolling(): void {
    if (this.#pollTimer) return;
    this.#pollTimer = setInterval(() => void this.#poll(), POLL_MS);
  }

  async #poll(): Promise<void> {
    if (!this.#expectedVideoId) return;
    const raw = await this.#exec<RawState>(STATE_SCRIPT);
    // Sin reproductor, sin empezar (-1) o cargando sin avanzar del segundo 0 (3): puede estar trabada.
    const neverStarted = raw?.ready && raw.videoId === this.#expectedVideoId && (raw.state === -1 || (raw.state === 3 && (raw.time ?? 0) < 1));
    if (!raw || !raw.ready || neverStarted) await this.#watchdog();
    if (!raw || !raw.ready) return;

    const now = Date.now();
    const inGrace = now - this.#loadRequestedAt < LOAD_GRACE_MS;
    const currentId = raw.videoId ?? null;

    // YouTube Music intentó pasar a SU siguiente canción: tomamos el control y avanzamos en NUESTRA cola.
    if (!raw.ad && currentId && this.#expectedVideoId && currentId !== this.#expectedVideoId && !inGrace) {
      await this.#exec(`document.getElementById('movie_player')?.pauseVideo?.()`);
      this.#signalEnded();
      return;
    }

    let status = statusFromYt(raw.state);
    if (raw.error && !raw.ad && status !== 'playing') status = 'error';

    // Autoplay bloqueado o pausa pedida antes de cargar: aplicamos la intención del usuario.
    if (!raw.ad && currentId === this.#expectedVideoId) {
      if (this.#wantPlaying && (raw.state === 5 || raw.state === -1) && !inGrace) {
        void this.play();
      } else if (!this.#wantPlaying && raw.state === 1) {
        void this.pause();
      }
    }

    this.#setState({
      videoId: this.#expectedVideoId,
      status,
      position: raw.ad ? 0 : raw.time ?? 0,
      duration: raw.ad ? 0 : raw.duration ?? 0,
      volume: this.#volume,
      muted: this.#muted,
      isAd: Boolean(raw.ad),
      error: status === 'error' ? raw.error ?? 'No se pudo reproducir este vídeo.' : undefined,
    });

    if (status === 'ended' && !raw.ad) this.#signalEnded();
  }

  /**
   * La canción no arranca: YouTube pudo mandar la vista a una verificación («tráfico inusual»,
   * consentimiento, iniciar sesión) que nadie ve, o la página quedó colgada.
   */
  async #watchdog(): Promise<void> {
    // Solo si pediste que suene: una canción restaurada en pausa puede esperar sin problema.
    if (this.#stuckHandled || this.#state.verifying || !this.#wantPlaying) return;
    const waited = Date.now() - this.#loadRequestedAt;
    if (waited < STUCK_MS) return;
    const view = this.#view;
    if (!view || view.webContents.isDestroyed()) return;
    const url = view.webContents.getURL();
    let host = '';
    try {
      host = new URL(url).host;
    } catch {
      // sin URL todavía
    }
    if (host && host !== MUSIC_HOST && !view.webContents.isLoading()) {
      this.#stuckHandled = true;
      this.#openVerification(url);
      return;
    }
    if (waited >= RELOAD_MS && !this.#reloaded && this.#expectedVideoId) {
      this.#reloaded = true;
      const start = Math.floor(this.#state.position || 0);
      await view.webContents.loadURL(`${MUSIC_ORIGIN}/watch?v=${encodeURIComponent(this.#expectedVideoId)}${start ? `&t=${start}s` : ''}`).catch(() => undefined);
      return;
    }
    if (waited >= GIVE_UP_MS) {
      this.#stuckHandled = true;
      this.#setState({ status: 'error', error: 'se quedó cargando más de 40 segundos' });
    }
  }

  /** Muestra la página que pide YouTube; al resolverla, la misma canción vuelve a cargar. */
  #openVerification(url: string): void {
    this.#setState({ status: 'loading', verifying: true, error: undefined });
    if (this.#verifyWindow && !this.#verifyWindow.isDestroyed()) {
      this.#verifyWindow.focus();
      return;
    }
    const win = new BrowserWindow({
      parent: this.window,
      width: 520,
      height: 720,
      title: 'YouTube pide una verificación',
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: { session: this.ses, sandbox: true, contextIsolation: true },
    });
    this.#verifyWindow = win;
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(({ url: next }) => {
      void win.loadURL(next);
      return { action: 'deny' };
    });
    let solved = false;
    const onNavigate = (_e: unknown, next: string) => {
      try {
        if (/(^|\.)youtube\.com$/.test(new URL(next).host) && !solved) {
          solved = true;
          setTimeout(() => !win.isDestroyed() && win.close(), 600);
        }
      } catch {
        // URL rara: se ignora
      }
    };
    win.webContents.on('did-navigate', onNavigate);
    win.on('closed', () => {
      this.#verifyWindow = null;
      const videoId = this.#expectedVideoId;
      if (solved && videoId) {
        void this.load(videoId, { autoplay: this.#wantPlaying, start: Math.floor(this.#state.position || 0) });
      } else {
        this.#setState({ status: 'error', verifying: false, error: 'YouTube pidió una verificación y la ventana se cerró sin completarla.' });
      }
    });
    void win.loadURL(url).catch(() => undefined);
  }

  #signalEnded(): void {
    if (this.#endedSent) return;
    this.#endedSent = true;
    this.emitCommand('ended');
  }

  #setState(patch: Partial<PlayerState>): void {
    const next = { ...this.#state, ...patch };
    const changed =
      next.videoId !== this.#state.videoId ||
      next.status !== this.#state.status ||
      Math.abs(next.position - this.#state.position) >= 0.25 ||
      next.duration !== this.#state.duration ||
      next.volume !== this.#state.volume ||
      next.muted !== this.#state.muted ||
      next.isAd !== this.#state.isAd ||
      next.error !== this.#state.error ||
      next.verifying !== this.#state.verifying;
    this.#state = next;
    if (changed) this.emitState(next);
  }

  get videoRect(): Rect | null {
    return this.#videoRect;
  }

  destroy(): void {
    if (this.#verifyWindow && !this.#verifyWindow.isDestroyed()) this.#verifyWindow.close();
    if (this.#pollTimer) clearInterval(this.#pollTimer);
    this.#pollTimer = null;
    if (this.#view && !this.#view.webContents.isDestroyed()) {
      if (!this.window.isDestroyed()) this.window.contentView.removeChildView(this.#view);
      this.#view.webContents.close();
    }
    this.#view = null;
  }
}
