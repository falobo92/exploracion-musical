import type { PlayerCommand, PlayerState, Rect } from '@shared/types';

/**
 * Reproductor de respaldo para el modo navegador: el reproductor embebido oficial de YouTube
 * (no necesita claves). En escritorio se usa la vista de YouTube Music con tu sesión.
 */
interface YTPlayer {
  loadVideoById(args: { videoId: string; startSeconds?: number }): void;
  cueVideoById(args: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  getPlayerState(): number;
  getVideoData?(): { video_id?: string };
  getCurrentTime(): number;
  getDuration(): number;
  destroy?(): void;
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, options: unknown) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_TIMEOUT_MS = 12_000;
let apiPromise: Promise<void> | null = null;
function loadApi(timeoutMs = API_TIMEOUT_MS): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const previous = window.onYouTubeIframeAPIReady;
      const script = document.createElement('script');
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (window.onYouTubeIframeAPIReady === onReady) {
          window.onYouTubeIframeAPIReady = previous;
        }
        if (error) {
          apiPromise = null;
          script.remove?.();
          reject(error);
        } else {
          resolve();
        }
      };
      const onReady = () => {
        previous?.();
        finish();
      };
      const timer = setTimeout(() => {
        finish(new Error('El reproductor de YouTube tardó demasiado en cargar.'));
      }, timeoutMs);
      window.onYouTubeIframeAPIReady = onReady;
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = () => finish(new Error('No se pudo cargar el reproductor de YouTube.'));
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

/** Mensaje claro según el código de error de la API embebida de YouTube. */
export function iframeErrorMessage(code?: number): string {
  switch (code) {
    case 2:
      return 'El vídeo no es válido.';
    case 5:
      return 'Este vídeo no se puede reproducir en el navegador.';
    case 100:
      return 'Este vídeo no está disponible o es privado.';
    case 101:
    case 150:
      return 'Este vídeo tiene la inserción bloqueada fuera de YouTube.';
    case 153:
      return 'YouTube no pudo identificar el sitio que reproduce el vídeo.';
    default:
      return 'Este vídeo no se puede reproducir fuera de YouTube.';
  }
}

/** Sin arrancar en este rato, se da por bloqueado: no todos los navegadores avisan. */
const STUCK_MS = 8000;

const STATUS: Record<number, PlayerState['status']> = { [-1]: 'loading', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'paused' };

export class IframePlayer {
  #player: YTPlayer | null = null;
  #ready: Promise<YTPlayer> | null = null;
  #host: HTMLDivElement;
  #pollTimer: ReturnType<typeof setInterval> | null = null;
  #destroyed = false;
  #request = 0;
  #cancelReady: (() => void) | null = null;
  #awaitingPlayback = false;
  /** El navegador impidió que empezara solo: sigue así hasta que suene. */
  #blocked = false;
  #askedAt = 0;
  /** Tras quedar suspendido, el iframe puede olvidar el vídeo que llevaba. */
  #reloadOnPlay = false;
  /** El vídeo pedido que ya llegó a sonar: un «terminó» sin eso es del anterior. */
  #played: string | null = null;
  #stateListeners = new Set<(s: PlayerState) => void>();
  #commandListeners = new Set<(c: PlayerCommand) => void>();
  #state: PlayerState = { videoId: null, status: 'idle', position: 0, duration: 0, volume: 80, muted: false, isAd: false };
  #refresh = () => this.#poll(undefined, document.visibilityState !== 'hidden');

  constructor() {
    this.#host = document.createElement('div');
    Object.assign(this.#host.style, { position: 'fixed', left: '-10000px', top: '0', width: '356px', height: '200px', zIndex: '40', borderRadius: '14px', overflow: 'hidden' });
    document.body.appendChild(this.#host);
    this.#pollTimer = setInterval(() => this.#poll(), 500);
    document.addEventListener?.('visibilitychange', this.#refresh);
    window.addEventListener?.('pageshow', this.#refresh);
  }

  #ensure(): Promise<YTPlayer> {
    if (!this.#ready) {
      this.#ready = loadApi()
        .then(
          () =>
            new Promise<YTPlayer>((resolve, reject) => {
              if (this.#destroyed) {
                reject(new Error('El reproductor fue destruido.'));
                return;
              }
              const el = document.createElement('div');
              this.#host.appendChild(el);
              let active = true;
              let player: YTPlayer;
              const fail = (error: Error) => {
                if (!active) return;
                active = false;
                clearTimeout(timer);
                this.#cancelReady = null;
                try { player?.destroy?.(); } catch { /* La instancia puede estar incompleta. */ }
                el.remove?.();
                reject(error);
              };
              const timer = setTimeout(() => fail(new Error('El reproductor de YouTube tardó demasiado en cargar.')), API_TIMEOUT_MS);
              this.#cancelReady = () => fail(new Error('El reproductor fue destruido.'));
              try {
                player = new window.YT!.Player(el, {
                  width: '100%',
                  height: '100%',
                  playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
                  events: {
                    onReady: () => {
                      if (!active || this.#destroyed) return;
                      // Volumen y silencio pedidos antes de que existiera el reproductor.
                      try {
                        player.setVolume(this.#state.volume);
                        if (this.#state.muted) player.mute();
                        else player.unMute();
                      } catch (error) {
                        fail(error instanceof Error ? error : new Error('No se pudo iniciar el reproductor de YouTube.'));
                        return;
                      }
                      clearTimeout(timer);
                      this.#cancelReady = null;
                      this.#player = player;
                      resolve(player);
                    },
                    onStateChange: (e: { data: number }) => {
                      if (this.#player === player) this.#poll(e.data);
                    },
                    onAutoplayBlocked: () => {
                      if (this.#player !== player || !this.#state.videoId || !this.#current(player) || !this.#awaitingPlayback) return;
                      this.#block();
                    },
                    onError: (e: { data?: number }) => {
                      if (!active || this.#destroyed) return;
                      const error = iframeErrorMessage(e?.data);
                      if (this.#player !== player) fail(new Error(error));
                      else if (this.#state.videoId && this.#current(player)) this.#emit({ status: 'error', error });
                    },
                  },
                });
              } catch (error) {
                fail(error instanceof Error ? error : new Error('No se pudo iniciar el reproductor de YouTube.'));
              }
            }),
        )
        .catch((error) => {
          this.#ready = null;
          throw error;
        });
    }
    return this.#ready;
  }

  #emit(patch: Partial<PlayerState>): void {
    if (this.#destroyed) return;
    this.#state = { ...this.#state, ...patch };
    this.#stateListeners.forEach((l) => l(this.#state));
  }

  #block(): void {
    this.#awaitingPlayback = false;
    this.#blocked = true;
    this.#emit({ status: 'paused', needsTap: true });
  }

  /** Justo después de pedir otro, el reproductor aún habla del anterior. */
  #current(p: YTPlayer): boolean {
    const id = p.getVideoData?.()?.video_id;
    return !id || id === this.#state.videoId;
  }

  #poll(eventState?: number, returning = false): void {
    const p = this.#player;
    if (this.#destroyed || !p || !this.#state.videoId) return;
    if (this.#state.status === 'error') return;
    const raw = eventState ?? p.getPlayerState?.();
    if (raw === undefined) return;
    const current = this.#current(p);
    const heard = this.#played === this.#state.videoId;
    if (returning && heard && (!current || raw === -1 || raw === 5)) {
      // Safari conservó la página, pero el vídeo dejó de estar disponible
      // en ella. Conserva su segundo y espera a que vuelvan a pulsar reproducir.
      this.#reloadOnPlay = true;
      this.#awaitingPlayback = false;
      this.#blocked = false;
      this.#played = null;
      this.#emit({ status: 'paused', needsTap: undefined });
      return;
    }
    if (!current || (this.#reloadOnPlay && raw !== 1)) return;
    // Bloqueado, el reproductor dice «sin empezar» para siempre: eso no es estar cargando.
    if (this.#blocked && raw !== 1) return;
    this.#blocked = false;
    if (this.#awaitingPlayback && (raw === -1 || raw === 2 || raw === 5) && Date.now() - this.#askedAt > STUCK_MS) return this.#block();
    let status = STATUS[raw] ?? 'loading';
    if (status === 'playing') {
      this.#awaitingPlayback = false;
      this.#played = this.#state.videoId;
      this.#reloadOnPlay = false;
    }
    if (this.#awaitingPlayback && status === 'paused') status = 'loading';
    const ended = status === 'ended' && this.#played === this.#state.videoId;
    if (status === 'ended' && !ended) return;
    if (ended) this.#played = null;
    const request = this.#request;
    const position = p.getCurrentTime?.() || 0;
    this.#emit({ status, needsTap: undefined, position: status === 'loading' && !position ? this.#state.position : position, duration: p.getDuration?.() || 0 });
    if (ended && request === this.#request) this.#commandListeners.forEach((l) => l('ended'));
  }

  async load(videoId: string, options: { autoplay?: boolean; start?: number } = {}): Promise<void> {
    if (this.#destroyed) return;
    const request = ++this.#request;
    this.#played = null;
    this.#reloadOnPlay = false;
    this.#awaitingPlayback = options.autoplay !== false && document.visibilityState !== 'hidden';
    this.#blocked = false;
    this.#askedAt = Date.now();
    this.#emit({ videoId, status: 'loading', position: options.start ?? 0, duration: 0, error: undefined, needsTap: undefined });
    try {
      const p = await this.#ensure();
      if (this.#destroyed || request !== this.#request) return;
      this.#askedAt = Date.now();
      if (document.visibilityState === 'hidden') this.#awaitingPlayback = false;
      if (this.#awaitingPlayback) p.loadVideoById({ videoId, startSeconds: options.start });
      else p.cueVideoById({ videoId, startSeconds: options.start });
    } catch (error) {
      if (this.#destroyed || request !== this.#request) return;
      const message = error instanceof Error ? error.message : 'No se pudo cargar el reproductor de YouTube.';
      this.#emit({ status: 'error', error: message });
      throw error;
    }
  }
  /** Sin reproductor (nada cargado, o la API de YouTube no cargó) no hay nada que controlar. */
  async #control(action: (p: YTPlayer) => void): Promise<void> {
    if (!this.#ready) return;
    const request = this.#request;
    // Si la carga falla, `load` ya lo avisó.
    const p = await this.#ready.catch(() => null);
    if (p && !this.#destroyed && request === this.#request) action(p);
  }
  async play() {
    if (document.visibilityState === 'hidden') return;
    if (this.#reloadOnPlay && this.#state.videoId) {
      // load ya comunica el fallo a los oyentes.
      await this.load(this.#state.videoId, { start: this.#state.position }).catch(() => undefined);
      return;
    }
    this.#awaitingPlayback = !this.#blocked;
    this.#askedAt = Date.now();
    await this.#control((p) => {
      if (document.visibilityState !== 'hidden') p.playVideo();
      else this.#awaitingPlayback = false;
    });
  }
  async pause() {
    this.#awaitingPlayback = false;
    await this.#control((p) => p.pauseVideo());
  }
  async stop() {
    ++this.#request;
    this.#played = null;
    this.#reloadOnPlay = false;
    this.#awaitingPlayback = false;
    this.#blocked = false;
    this.#player?.stopVideo?.();
    this.#emit({ videoId: null, status: 'idle', position: 0, duration: 0, error: undefined, needsTap: undefined });
  }
  async seek(seconds: number) { await this.#control((p) => p.seekTo(seconds, true)); }
  // Ajustar el volumen (al arrancar, p. ej.) no descarga la API de YouTube: se recuerda y se aplica al crearla.
  async setVolume(volume: number) { this.#player?.setVolume?.(volume); this.#emit({ volume }); }
  async setMuted(muted: boolean) { if (muted) this.#player?.mute?.(); else this.#player?.unMute?.(); this.#emit({ muted }); }
  async setVideoRect(rect: Rect | null) {
    if (rect && rect.width > 40) Object.assign(this.#host.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    else Object.assign(this.#host.style, { left: '-10000px', width: '356px', height: '200px' });
  }
  onState(listener: (s: PlayerState) => void) { this.#stateListeners.add(listener); return () => this.#stateListeners.delete(listener); }
  onCommand(listener: (c: PlayerCommand) => void) { this.#commandListeners.add(listener); return () => this.#commandListeners.delete(listener); }

  destroy(): void {
    this.#destroyed = true;
    document.removeEventListener?.('visibilitychange', this.#refresh);
    window.removeEventListener?.('pageshow', this.#refresh);
    ++this.#request;
    this.#cancelReady?.();
    if (this.#pollTimer) {
      clearInterval(this.#pollTimer);
      this.#pollTimer = null;
    }
    try {
      this.#player?.destroy?.();
    } catch {
      // ignorar errores de limpieza del reproductor embebido
    }
    this.#player = null;
    this.#ready = null;
    this.#host.remove?.();
    this.#stateListeners.clear();
    this.#commandListeners.clear();
  }
}
