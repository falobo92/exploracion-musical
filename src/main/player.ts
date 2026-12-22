import { join } from 'node:path';
import { BrowserWindow, WebContentsView, type Session, type WebFrameMain } from 'electron';
import type { PlayerCommand, PlayerState, PlayerStatus, Rect } from '@shared/types';

/**
 * Reproductor: una vista web oculta con YouTube Music y TU sesión.
 * - Con Premium: sin anuncios, audio de calidad y todo el catálogo.
 * - Tu historial y recomendaciones de YouTube Music se alimentan con lo que escuchas.
 * La interfaz lo controla con la API del reproductor de la propia página (`#movie_player`).
 */

const MUSIC_ORIGIN = 'https://music.youtube.com';
const POLL_MS = 400;
/** Tiempo durante el que un cambio de vídeo se considera "nuestro" tras pedir una carga. */
const LOAD_GRACE_MS = 6000;
/**
 * Si a los 6 s la canción no empezó, algo la frena: se revisa (¿verificación?); a los 9 s se
 * recarga la página entera (más fiable que cambiar de vídeo en caliente); a los 22 s, error.
 */
const STUCK_MS = 6_000;
const RELOAD_MS = 9_000;
const GIVE_UP_MS = 20_000;
/** Reintentos para aplicar volumen/silencio cuando `#movie_player` aún no existe tras `dom-ready`. */
const VOLUME_RETRY_MS = 500;
const VOLUME_MAX_RETRIES = 10;
/** Un aviso de contenido («puede no ser apropiado») se acepta solo; si no se resuelve en 5 s, error. */
const CONTENT_CHECK_MS = 5_000;
/** Cuánto se espera a la portada que se está abriendo antes de ir directo a la canción. */
const WARMING_MS = 2_500;
const MUSIC_HOST = 'music.youtube.com';

const STATE_SCRIPT = `(() => {
  const p = document.getElementById('movie_player');
  const v = document.querySelector('video');
  const you = document.querySelector('ytmusic-you-there-renderer button, ytmusic-you-there-renderer tp-yt-paper-button');
  if (you) you.click();
  if (!p || typeof p.getPlayerState !== 'function') return { ready: false };
  const d = typeof p.getVideoData === 'function' ? p.getVideoData() : null;
  const err = document.querySelector('.ytp-error-content-wrap-reason, .ytp-error .ytp-error-content');
  // Lo que YouTube dijo de ESTE vídeo: OK, UNPLAYABLE, LOGIN_REQUIRED, CONTENT_CHECK_REQUIRED…
  let pr = null;
  try { pr = typeof p.getPlayerResponse === 'function' ? p.getPlayerResponse() : null; } catch (e) { pr = null; }
  const ps = pr && pr.playabilityStatus;
  const text = (x) => !x ? '' : x.simpleText || (x.runs || []).map((r) => r.text).join('') || '';
  const screen = ps && ps.errorScreen && (ps.errorScreen.playerErrorMessageRenderer || ps.errorScreen.playerLegacyDesktopYpcOfferRenderer);
  let proceeded = false;
  if (ps && ps.status === 'CONTENT_CHECK_REQUIRED') {
    // «Este contenido puede no ser apropiado»: se acepta como haría quien escucha.
    const buttons = document.querySelectorAll('#movie_player .ytp-error button, yt-playability-error-supported-renderers button, ytmusic-player button, tp-yt-paper-dialog button');
    for (const b of buttons) {
      if (b.offsetParent && /continuar|continue|reproducir|play|entiendo|understand|proceed|acepto|ver/i.test(b.textContent || '')) { b.click(); proceeded = true; break; }
    }
  }
  return {
    ready: true,
    videoId: (d && d.video_id) || null,
    state: p.getPlayerState(),
    time: typeof p.getCurrentTime === 'function' ? p.getCurrentTime() : (v ? v.currentTime : 0),
    duration: typeof p.getDuration === 'function' ? p.getDuration() : (v ? v.duration : 0),
    volume: typeof p.getVolume === 'function' ? p.getVolume() : 100,
    muted: typeof p.isMuted === 'function' ? p.isMuted() : false,
    ad: p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'),
    // Con anuncio, getCurrentTime sigue hablando de la canción: lo que avanza es el vídeo.
    adTime: v ? v.currentTime : 0,
    // Segundos ya descargados, estén donde estén.
    loaded: v ? Array.from(v.buffered, (_, i) => v.buffered.end(i) - v.buffered.start(i)).reduce((a, b) => a + b, 0) : 0,
    // Sin datos aún no se sabe; con datos y sin ancho, la grabación llega solo como audio.
    picture: v && v.readyState >= 2 ? v.videoWidth > 0 : null,
    error: err ? (err.textContent || '').trim().slice(0, 160) : null,
    playability: ps ? ps.status || null : null,
    playabilityId: (pr && pr.videoDetails && pr.videoDetails.videoId) || null,
    reason: ps ? (ps.reason || text(screen && screen.reason) || text(screen && screen.subreason) || '').slice(0, 160) : '',
    proceeded,
    // El formato puede cambiar tras los primeros segundos, y preguntarlo cuesta: cada 5 s basta.
    itag: (() => {
      const id = (d && d.video_id) || '';
      const old = window.__atlasSound;
      if (old && old.id === id && Date.now() - old.at < 5000) return old.itag;
      let itag = 0;
      try { itag = Number((p.getStatsForNerds().codecs.match(/\\((\\d+)\\)(?!.*\\(\\d+\\))/) || [])[1]) || 0; } catch (e) { itag = 0; }
      window.__atlasSound = { id, at: itag ? Date.now() : 0, itag };
      return itag;
    })(),
  };
})()`;

/** Kilobits por segundo de cada formato de sonido de YouTube. Los de 256 son de Premium. */
const SOUND_KBPS: Record<number, number> = { 141: 256, 774: 256, 251: 160, 140: 128, 250: 70, 249: 50, 139: 48 };

/**
 * La página pide ella misma la calidad alta en cada canción, y solo si eres suscriptor. Al cargarlas la app
 * hay que decirlo igual, o YouTube Music da la normal aunque pagues Premium.
 */
const BEST_SOUND = "aac_high: Boolean(window.ytcfg?.get?.('IS_SUBSCRIBER'))";

/**
 * CSS que deja solo el vídeo, llenando la vista. YouTube Music mete el reproductor en contenedores
 * ocultos, transformados o de alto cero (la página del reproductor está cerrada, o la canción no tiene
 * vídeo): se neutralizan todos sus antecesores, que si no lo recortan o lo dejan invisible.
 */
const VIDEO_ONLY_CSS = `
  html, body { background: #000 !important; overflow: hidden !important; }
  body * { visibility: hidden !important; }
  body :has(#movie_player) {
    display: block !important; transform: none !important; translate: none !important; contain: none !important;
    container-type: normal !important; filter: none !important; perspective: none !important; will-change: auto !important;
    opacity: 1 !important; z-index: 2147483646 !important;
  }
  #movie_player { display: block !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; z-index: 2147483646 !important; background: #000 !important; }
  #movie_player .html5-video-container, #movie_player video { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; }
  #movie_player video { object-fit: contain !important; }
  /* Se ven el vídeo, los subtítulos y los controles del anuncio; el resto del reproductor, no. */
  #movie_player, #movie_player .html5-video-container, #movie_player video, #movie_player .ytp-caption-window-container,
  #movie_player .ytp-caption-window-container *, #movie_player .video-ads, #movie_player .video-ads * { visibility: visible !important; }
`;

interface RawState {
  ready: boolean;
  videoId?: string | null;
  state?: number;
  time?: number;
  loaded?: number;
  duration?: number;
  volume?: number;
  muted?: boolean;
  ad?: boolean;
  adTime?: number;
  picture?: boolean | null;
  error?: string | null;
  playability?: string | null;
  playabilityId?: string | null;
  reason?: string;
  proceeded?: boolean;
  itag?: number;
}

/** Estados de YouTube que no se arreglan esperando: se avisa enseguida para probar otra versión. */
const FATAL_PLAYABILITY: Record<string, string> = {
  UNPLAYABLE: 'no está disponible en tu país o la retiraron',
  ERROR: 'YouTube dice que el vídeo no está disponible',
  LOGIN_REQUIRED: 'YouTube pide iniciar sesión para escucharla (restricción de edad o privada)',
  AGE_CHECK_REQUIRED: 'YouTube pide verificar tu edad para escucharla',
  AGE_VERIFICATION_REQUIRED: 'YouTube pide verificar tu edad para escucharla',
};

function playabilityError(raw: RawState): string {
  const reason = (raw.reason ?? '').trim();
  return reason || FATAL_PLAYABILITY[raw.playability ?? ''] || 'no se pudo reproducir';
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
  #request = 0;
  #loadRequestedAt = 0;
  #wantPlaying = false;
  /** Lo último que la página confirmó: distingue lo que aún no obedece de lo que cambiaste fuera. */
  #settled: 'playing' | 'paused' | null = null;
  /** La siguiente, a la espera de que la actual suene para prepararla. */
  #next: string | null = null;
  #warmingSince = 0;
  #endedSent = false;
  #pollTimer: ReturnType<typeof setTimeout> | null = null;
  #polling = false;
  #pollAgain = false;
  #destroyed = false;
  #videoRect: Rect | null = null;
  #cssKey: string | null = null;
  #volume = 80;
  #muted = false;
  #volumeDirty = true;
  #volumeRetryTimer: ReturnType<typeof setTimeout> | null = null;
  #volumeRetries = 0;
  /** El vídeo al que ya se le pidió la mejor imagen. */
  #sharp: string | null = null;
  #reloaded = false;
  /** Desde cuándo está cargando a mitad de canción. */
  #stalledSince = 0;
  #loaded = 0;
  #adTime = 0;
  #stuckHandled = false;
  #seenExpectedPlaying = false;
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
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.#pageReady = false;
        this.#volumeDirty = true;
        this.#clearVolumeRetry();
      }
    });
    contents.on('dom-ready', () => {
      this.#pageReady = true;
      this.#cssKey = null;
      this.#volumeDirty = true;
      this.#volumeRetries = 0;
      void this.#applyVideoCss();
      void this.#applyVolumeOrRetry();
      // Para la canción que se abre con la página, que la pide la propia web.
      void this.#exec(`window.ytcfg?.set?.('AUDIO_QUALITY', 'AUDIO_QUALITY_HIGH')`);
    });
    contents.on('render-process-gone', () => {
      this.#pageReady = false;
      this.#setState({ status: 'error', error: 'El reproductor se cerró inesperadamente.' });
    });

    this.#view = view;
    this.#startPolling();
    return view;
  }

  /**
   * Abre YouTube Music en segundo plano al iniciar: la primera canción solo cambia de vídeo
   * en una página ya cargada (≈1 s) en vez de cargar la web entera.
   */
  warmUp(): void {
    if (this.#view && !this.#view.webContents.isDestroyed() && this.#view.webContents.getURL()) return;
    this.#openHome(this.#ensureView());
  }

  #openHome(view: WebContentsView): void {
    if (view.webContents.getURL()) return;
    this.#warmingSince = Date.now();
    void view.webContents.loadURL(MUSIC_ORIGIN).catch(() => undefined);
  }

  /** La portada puede tener ya el reproductor listo, o estar a punto: mejor que empezar otra carga. */
  async #swap(videoId: string, start: number, request: number): Promise<boolean> {
    while (!this.#destroyed && request === this.#request) {
      const code = `(() => {
      const p = document.getElementById('movie_player');
      if (!p || typeof p.loadVideoById !== 'function') return false;
      // En pausa se deja puesta sin que llegue a sonar ni a contar en tu historial.
      const how = ${this.#wantPlaying ? "'load'" : "'cue'"};
      const id = ${JSON.stringify(videoId)};
      // «…VideoById» descarta la opción de calidad.
      if (typeof p[how + 'VideoByPlayerVars'] === 'function') p[how + 'VideoByPlayerVars']({ video_id: id, start: ${start}, ${BEST_SOUND} });
      else p[how + 'VideoById']({ videoId: id, startSeconds: ${start} });
      return true;
    })()`;
      const swapped = await this.#exec<boolean>(code);
      if (request !== this.#request || this.#destroyed) return false;
      if (swapped) {
        this.#warmingSince = 0;
        return true;
      }
      if (Date.now() - this.#warmingSince >= WARMING_MS) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }

  /** Recarga la página (p. ej. tras cerrar sesión) para que no quede nada de la sesión anterior. */
  reloadPage(): void {
    const view = this.#view;
    if (!view || view.webContents.isDestroyed()) return;
    ++this.#request;
    this.#expectedVideoId = null;
    this.#seenExpectedPlaying = false;
    this.#next = null;
    this.#warmingSince = 0;
    this.#setState({ videoId: null, status: 'idle', position: 0, duration: 0, isAd: false, error: undefined, verifying: false, hasVideo: undefined, kbps: undefined });
    void view.webContents.loadURL(MUSIC_ORIGIN).catch(() => undefined);
  }

  async #waitPage(timeoutMs: number): Promise<boolean> {
    this.#openHome(this.#ensureView());
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (this.#pageReady) {
        const ok = await this.#exec<boolean>(`Boolean(window.ytcfg && (window.ytcfg.get ? window.ytcfg.get('INNERTUBE_CONTEXT') : null))`);
        if (ok) return true;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  /**
   * «Me gusta» como lo hace la propia web de YouTube Music: la petición sale desde la página,
   * con su contexto y su firma de sesión (la app nunca lee tus cookies).
   */
  async rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void> {
    if (!/^[\w-]{6,20}$/.test(videoId)) throw new Error('Vídeo inválido.');
    if (!(await this.#waitPage(15_000))) throw new Error('YouTube Music no terminó de cargar.');
    const action = rating === 'like' ? 'like' : rating === 'dislike' ? 'dislike' : 'removelike';
    const result = await this.#exec<{ ok: boolean; status: number; message?: string }>(`(async () => {
      const cfg = window.ytcfg;
      const get = (k) => (cfg && typeof cfg.get === 'function' ? cfg.get(k) : undefined);
      const context = get('INNERTUBE_CONTEXT');
      if (!context) return { ok: false, status: 0, message: 'sin contexto' };
      const headers = {
        'content-type': 'application/json',
        'x-origin': location.origin,
        'x-goog-authuser': String(get('SESSION_INDEX') ?? 0),
        'x-youtube-client-name': String(get('INNERTUBE_CONTEXT_CLIENT_NAME') ?? 67),
        'x-youtube-client-version': String(get('INNERTUBE_CLIENT_VERSION') ?? ''),
      };
      const pageId = get('DELEGATED_SESSION_ID');
      if (pageId) headers['x-goog-pageid'] = String(pageId);
      const visitor = get('VISITOR_DATA');
      if (visitor) headers['x-goog-visitor-id'] = String(visitor);
      const m = document.cookie.match(/(?:^|;\\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/);
      if (m) {
        const ts = Math.floor(Date.now() / 1000);
        const data = new TextEncoder().encode(ts + ' ' + m[1] + ' ' + location.origin);
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
        headers.authorization = 'SAPISIDHASH ' + ts + '_' + hash;
      }
      const key = get('INNERTUBE_API_KEY');
      const res = await fetch('/youtubei/v1/like/${action}?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : ''), {
        method: 'POST', credentials: 'include', headers,
        body: JSON.stringify({ context, target: { videoId: ${JSON.stringify(videoId)} } }),
      });
      let message = '';
      if (!res.ok) { try { const j = await res.json(); message = (j && j.error && j.error.message) || ''; } catch (e) { message = ''; } }
      return { ok: res.ok, status: res.status, message };
    })()`);
    if (!result) throw new Error('No pude hablar con YouTube Music.');
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) throw new Error('Tu sesión de YouTube no permite marcar «Me gusta». Vuelve a conectar la cuenta.');
      throw new Error(`YouTube rechazó el «Me gusta» (${result.status}${result.message ? `: ${result.message}` : ''}).`);
    }
  }

  /** Un cambio de página o de vista invalida los eventos pendientes de la anterior. */
  isPlayerFrame(frame: WebFrameMain | null): boolean {
    const contents = this.#view?.webContents;
    return Boolean(frame && contents && !contents.isDestroyed() && contents.mainFrame === frame &&
      (frame.url === MUSIC_ORIGIN || frame.url.startsWith(`${MUSIC_ORIGIN}/`)));
  }

  /** Eventos del preload de la vista (cambios del vídeo, teclas multimedia). */
  handleViewEvent(event: { type: string }): void {
    // Un «terminó» antes de que la pedida sonara es de la anterior.
    if (event.type === 'ended' && this.#seenExpectedPlaying) this.#signalEnded();
    if (event.type === 'ended' || event.type === 'state') this.#pollNow();
    if (event.type === 'nexttrack') this.emitCommand('next');
    if (event.type === 'previoustrack') this.emitCommand('previous');
  }

  async #exec<T>(code: string): Promise<T | null> {
    const view = this.#view;
    if (!view || view.webContents.isDestroyed() || !this.#pageReady) return null;
    try {
      // Por el marco principal: `webContents.executeJavaScript` espera a que la página termine de cargar.
      return (await view.webContents.mainFrame.executeJavaScript(code, true)) as T;
    } catch {
      return null;
    }
  }

  async load(videoId: string, options: { autoplay?: boolean; start?: number } = {}): Promise<void> {
    if (this.#destroyed) return;
    const request = ++this.#request;
    const view = this.#ensureView();
    const autoplay = options.autoplay ?? true;
    const start = Math.max(0, Math.floor(options.start ?? 0));
    this.#expectedVideoId = videoId;
    this.#loadRequestedAt = Date.now();
    this.#wantPlaying = autoplay;
    this.#settled = null;
    this.#next = null;
    this.#endedSent = false;
    this.#reloaded = false;
    this.#stalledSince = 0;
    this.#loaded = 0;
    this.#stuckHandled = false;
    this.#seenExpectedPlaying = false;
    this.#setState({ videoId, status: 'loading', position: start, duration: 0, isAd: false, error: undefined, verifying: false, hasVideo: undefined, kbps: undefined });

    // Camino rápido: cambiamos de vídeo sin recargar la página.
    const swapped = await this.#swap(videoId, start, request);
    // Mientras se esperaba la página pudiste pedir otra.
    if (request !== this.#request || this.#destroyed) return;

    if (!swapped) {
      this.#warmingSince = 0;
      const url = `${MUSIC_ORIGIN}/watch?v=${encodeURIComponent(videoId)}${start ? `&t=${start}s` : ''}`;
      await view.webContents.loadURL(url).catch(() => undefined);
    }
    if (request !== this.#request || this.#destroyed) return;
    this.#volumeRetries = 0;
    await this.#applyVolumeOrRetry();
  }

  /** Deja la siguiente a medio cargar en el mismo reproductor: no suena ni cuenta como escuchada. */
  async prepare(videoId: string): Promise<void> {
    if (!/^[\w-]{6,20}$/.test(videoId)) return;
    this.#next = videoId;
    await this.#prepareNext();
  }

  async #prepareNext(): Promise<void> {
    const videoId = this.#next;
    // Antes de que la actual suene, le quitaría red a lo que estás esperando oír.
    if (!videoId || !this.#seenExpectedPlaying || videoId === this.#expectedVideoId) return;
    this.#next = null;
    await this.#exec(`document.getElementById('movie_player')?.preloadVideoByPlayerVars?.({ video_id: ${JSON.stringify(videoId)}, start: 0, ${BEST_SOUND} })`);
  }

  async play(): Promise<void> {
    // Una canción que esperaba en pausa empieza a contar ahora para el vigilante.
    if (!this.#wantPlaying && !this.#seenExpectedPlaying) this.#loadRequestedAt = Date.now();
    this.#wantPlaying = true;
    this.#settled = null;
    await this.#exec(`document.getElementById('movie_player')?.playVideo?.()`);
  }

  async pause(): Promise<void> {
    this.#wantPlaying = false;
    this.#settled = null;
    await this.#exec(`document.getElementById('movie_player')?.pauseVideo?.()`);
  }

  async stop(): Promise<void> {
    ++this.#request;
    this.#wantPlaying = false;
    this.#expectedVideoId = null;
    this.#seenExpectedPlaying = false;
    this.#next = null;
    this.#setState({ videoId: null, status: 'idle', position: 0, duration: 0, isAd: false, error: undefined, verifying: false, hasVideo: undefined, kbps: undefined });
    await this.#exec(`document.getElementById('movie_player')?.stopVideo?.()`);
  }

  async seek(seconds: number): Promise<void> {
    await this.#exec(`document.getElementById('movie_player')?.seekTo?.(${Math.max(0, Number(seconds) || 0)}, true)`);
  }

  async setVolume(volume: number): Promise<void> {
    this.#volume = Math.max(0, Math.min(100, Math.round(volume)));
    this.#volumeDirty = true;
    this.#volumeRetries = 0;
    await this.#applyVolumeOrRetry();
    this.#setState({ volume: this.#volume });
  }

  async setMuted(muted: boolean): Promise<void> {
    this.#muted = muted;
    this.#volumeDirty = true;
    this.#volumeRetries = 0;
    await this.#applyVolumeOrRetry();
    this.#setState({ muted });
  }

  #clearVolumeRetry(): void {
    if (this.#volumeRetryTimer) {
      clearTimeout(this.#volumeRetryTimer);
      this.#volumeRetryTimer = null;
    }
  }

  async #applyVolumeOrRetry(): Promise<void> {
    this.#clearVolumeRetry();
    const ok = await this.#applyVolume();
    if (ok || this.#destroyed || !this.#pageReady) return;
    if (this.#volumeRetries >= VOLUME_MAX_RETRIES) return;
    this.#volumeRetries++;
    this.#volumeRetryTimer = setTimeout(() => {
      this.#volumeRetryTimer = null;
      void this.#applyVolumeOrRetry();
    }, VOLUME_RETRY_MS);
  }

  async #applyVolume(): Promise<boolean> {
    const volume = this.#volume;
    const muted = this.#muted;
    const ok = await this.#exec<boolean>(`(() => {
      const p = document.getElementById('movie_player');
      if (!p || typeof p.setVolume !== 'function') return false;
      p.setVolume(${volume});
      ${muted ? 'p.mute?.()' : 'p.unMute?.()'};
      return true;
    })()`);
    if (ok && volume === this.#volume && muted === this.#muted) {
      this.#volumeDirty = false;
      return true;
    }
    this.#volumeDirty = true;
    return Boolean(ok);
  }

  setVideoRect(rect: Rect | null): void {
    this.#videoRect = rect;
    this.#ensureView();
    this.#layoutView();
    // El CSS se pone al cargar la página (dom-ready): mover el vídeo no lo vuelve a inyectar.
    if (!this.#cssKey) void this.#applyVideoCss();
  }

  /** Sin imagen (grabación solo de audio) la vista taparía la carátula con un cuadro negro. */
  #layoutView(): void {
    const view = this.#view;
    const rect = this.#videoRect;
    if (!view || view.webContents.isDestroyed()) return;
    if (rect && rect.width > 40 && rect.height > 40 && this.#state.hasVideo !== false) {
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
    if (this.#pollTimer || this.#polling || this.#destroyed) return;
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = null;
      this.#runPoll();
    }, POLL_MS);
  }

  #runPoll(): void {
    this.#polling = true;
    void this.#poll().finally(() => {
      this.#polling = false;
      if (!this.#pollAgain) return this.#startPolling();
      this.#pollAgain = false;
      this.#runPoll();
    });
  }

  /** Con el vídeo a la vista, la mejor imagen que haya; escondido, la que YouTube elija, que no se ve. */
  #sharpen(videoId: string): void {
    const shown = Boolean(this.#videoRect) && this.#state.hasVideo === true;
    const key = shown ? videoId : null;
    if (key === this.#sharp) return;
    this.#sharp = key;
    void this.#exec(`(() => {
      const p = document.getElementById('movie_player');
      const best = ${shown} ? (p?.getAvailableQualityLevels?.() ?? [])[0] : 'auto';
      if (best) p?.setPlaybackQualityRange?.(best, best);
    })()`);
  }

  /** La página avisó de un cambio: se mira ya, sin esperar la siguiente vuelta. */
  #pollNow(): void {
    if (this.#destroyed || !this.#view) return;
    if (this.#polling) {
      this.#pollAgain = true;
      return;
    }
    if (this.#pollTimer) clearTimeout(this.#pollTimer);
    this.#pollTimer = null;
    this.#runPoll();
  }

  async #poll(): Promise<void> {
    const request = this.#request;
    const expectedAtStart = this.#expectedVideoId;
    if (!expectedAtStart) return;
    const raw = await this.#exec<RawState>(STATE_SCRIPT);
    if (request !== this.#request || this.#destroyed) return;
    // Un anuncio que avanza no es una canción trabada: el reloj del vigilante empieza cuando acaba.
    if (raw?.ad && raw.adTime !== this.#adTime) {
      this.#adTime = raw.adTime ?? 0;
      this.#loadRequestedAt = Date.now();
    }
    // Sin reproductor, sin empezar (-1) o cargando sin avanzar del segundo 0 (3): puede estar trabada.
    const notStarted = !this.#seenExpectedPlaying && this.#wantPlaying && this.#settled === null;
    const neverStarted = raw?.ready && raw.videoId === expectedAtStart && (raw.state === -1 || (raw.state === 3 && (raw.time ?? 0) < 1) || (notStarted && (raw.state === 2 || raw.state === 5)));
    if (!raw || !raw.ready || neverStarted) {
      await this.#watchdog();
      if (request !== this.#request || this.#destroyed) return;
      // Si el watchdog marcó error o abrió verificación, no pisar ese estado con «loading».
      if (this.#stuckHandled) return;
    }
    if (!raw || !raw.ready) return;
    if (this.#volumeDirty) void this.#applyVolume();

    const now = Date.now();
    const inGrace = now - this.#loadRequestedAt < LOAD_GRACE_MS;
    const currentId = raw.videoId ?? null;
    const matchesExpected = Boolean(currentId && currentId === expectedAtStart);
    if (!raw.ad && matchesExpected && raw.state === 1) {
      this.#seenExpectedPlaying = true;
      if (this.#next) void this.#prepareNext();
      this.#sharpen(currentId!);
    }

    // YouTube ya respondió que este vídeo no se puede reproducir: no tiene sentido esperar.
    const about = raw.playabilityId === expectedAtStart;
    if (about && !raw.ad && raw.playability && FATAL_PLAYABILITY[raw.playability] && !(matchesExpected && raw.state === 1)) {
      if (this.#state.status !== 'error') this.#setState({ status: 'error', error: playabilityError(raw), position: 0, duration: 0 });
      this.#stuckHandled = true;
      return;
    }
    if (about && raw.playability === 'CONTENT_CHECK_REQUIRED' && !(matchesExpected && raw.state === 1)) {
      if (now - this.#loadRequestedAt > CONTENT_CHECK_MS && this.#state.status !== 'error') {
        this.#stuckHandled = true;
        this.#setState({ status: 'error', error: raw.reason || 'YouTube pide confirmar un aviso de contenido' });
      }
      return;
    }

    // A veces la página ofrece un estado de reproducción pero aún no identifica el vídeo.
    if (!raw.ad && !currentId) {
      if (!this.#seenExpectedPlaying) await this.#watchdog();
      return;
    }

    // YouTube Music mostró un vídeo distinto al esperado.
    if (!raw.ad && currentId && currentId !== expectedAtStart) {
      // Solo tratamos el cambio como fin de pista si la esperada llegó a sonar.
      if (!inGrace && this.#seenExpectedPlaying) {
        await this.#exec(`document.getElementById('movie_player')?.pauseVideo?.()`);
        if (request !== this.#request || this.#destroyed) return;
        this.#signalEnded();
        return;
      }
      // Nunca atribuimos la posición ni el estado del vídeo anterior durante la transición.
      if (!inGrace) await this.#watchdog();
      return;
    }

    // A mitad de canción, sobre todo al saltar, YouTube puede quedarse cargando para siempre.
    // Antes del segundo 1 es un arranque trabado y lo ve el vigilante.
    const stalled = raw.state === 3 && !raw.ad && matchesExpected && this.#wantPlaying && (raw.time ?? 0) >= 1;
    // Con una conexión lenta siguen llegando datos: eso es esperar, no estar trabada.
    const arriving = (raw.loaded ?? 0) > this.#loaded;
    this.#loaded = raw.loaded ?? 0;
    this.#stalledSince = !stalled ? 0 : arriving ? now : this.#stalledSince || now;
    const stalledFor = stalled ? now - this.#stalledSince : 0;
    if (stalledFor >= STUCK_MS && (this.#seenExpectedPlaying || !this.#reloaded)) return this.#reload(raw.time ?? 0);
    if (stalledFor >= GIVE_UP_MS) {
      this.#stuckHandled = true;
      this.#setState({ status: 'error', error: 'se quedó cargando' });
      return;
    }

    let status = statusFromYt(raw.state);
    if (raw.error && !raw.ad && status !== 'playing') status = 'error';

    // Autoplay bloqueado o pausa pedida antes de cargar: aplicamos la intención del usuario.
    // Pero si la página ya había obedecido y cambia (clic en el vídeo, tecla multimedia), manda el cambio.
    if (!raw.ad && matchesExpected) {
      if (raw.state === 1) {
        if (this.#settled === 'paused') this.#wantPlaying = true;
        if (this.#wantPlaying) this.#settled = 'playing';
        else void this.pause();
      } else if (raw.state === 2 || raw.state === 5) {
        if (this.#settled === 'playing') this.#wantPlaying = false;
        if (!this.#wantPlaying) this.#settled = 'paused';
        else if (!this.#seenExpectedPlaying && !inGrace) void this.play();
      } else if (raw.state === -1 && this.#wantPlaying && !inGrace) {
        void this.play();
      }
    }

    this.#setState({
      videoId: expectedAtStart,
      status,
      position: raw.ad || !matchesExpected ? 0 : raw.time ?? 0,
      duration: raw.ad || !matchesExpected ? 0 : raw.duration ?? 0,
      volume: this.#volume,
      muted: this.#muted,
      isAd: Boolean(raw.ad),
      hasVideo: raw.ad ? true : matchesExpected ? raw.picture ?? this.#state.hasVideo : undefined,
      kbps: raw.ad || !matchesExpected ? undefined : SOUND_KBPS[raw.itag ?? 0],
      error: status === 'error' ? raw.error ?? 'No se pudo reproducir este vídeo.' : undefined,
    });

    if (status === 'ended' && !raw.ad && matchesExpected && this.#seenExpectedPlaying) this.#signalEnded();
  }

  /**
   * La canción no arranca: YouTube pudo mandar la vista a una verificación («tráfico inusual»,
   * consentimiento, iniciar sesión) que nadie ve, o la página quedó colgada.
   */
  async #watchdog(): Promise<void> {
    // Solo si pediste que suene: una canción restaurada en pausa puede esperar sin problema.
    if (this.#stuckHandled || this.#state.verifying || !this.#wantPlaying || this.#state.status === 'error') return;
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
    if (waited >= RELOAD_MS && !this.#reloaded && this.#expectedVideoId) return this.#reload(this.#state.position);
    if (waited >= GIVE_UP_MS) {
      this.#stuckHandled = true;
      this.#setState({ status: 'error', error: `no empezó a sonar en ${Math.round(GIVE_UP_MS / 1000)} segundos` });
    }
  }

  /** Recarga la página entera en ese punto: destraba lo que cambiar de vídeo en caliente no. */
  async #reload(seconds: number): Promise<void> {
    const view = this.#view;
    if (!view || !this.#expectedVideoId) return;
    this.#reloaded = true;
    this.#stalledSince = 0;
    this.#loadRequestedAt = Date.now();
    this.#seenExpectedPlaying = false;
    this.#settled = null;
    const start = Math.floor(seconds || 0);
    await view.webContents.loadURL(`${MUSIC_ORIGIN}/watch?v=${encodeURIComponent(this.#expectedVideoId)}${start ? `&t=${start}s` : ''}`).catch(() => undefined);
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
        // consent.youtube.com es la propia verificación: solo cuenta volver a YouTube de verdad.
        if (/^((www|music|m)\.)?youtube\.com$/.test(new URL(next).host) && !solved) {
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
      if (this.#destroyed || !videoId || !this.#state.verifying) return;
      if (solved) {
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
      next.verifying !== this.#state.verifying ||
      next.hasVideo !== this.#state.hasVideo ||
      next.kbps !== this.#state.kbps;
    const picture = next.hasVideo !== this.#state.hasVideo;
    this.#state = next;
    if (picture) this.#layoutView();
    if (changed) this.emitState(next);
  }

  get videoRect(): Rect | null {
    return this.#videoRect;
  }

  destroy(): void {
    this.#destroyed = true;
    ++this.#request;
    this.#clearVolumeRetry();
    if (this.#verifyWindow && !this.#verifyWindow.isDestroyed()) this.#verifyWindow.close();
    if (this.#pollTimer) clearTimeout(this.#pollTimer);
    this.#pollTimer = null;
    if (this.#view && !this.#view.webContents.isDestroyed()) {
      if (!this.window.isDestroyed()) this.window.contentView.removeChildView(this.#view);
      this.#view.webContents.close();
    }
    this.#view = null;
  }
}
