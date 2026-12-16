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
  getCurrentTime(): number;
  getDuration(): number;
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, options: unknown) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previous?.();
        resolve();
      };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

const STATUS: Record<number, PlayerState['status']> = { [-1]: 'loading', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'paused' };

export class IframePlayer {
  #player: YTPlayer | null = null;
  #ready: Promise<YTPlayer> | null = null;
  #host: HTMLDivElement;
  #stateListeners = new Set<(s: PlayerState) => void>();
  #commandListeners = new Set<(c: PlayerCommand) => void>();
  #state: PlayerState = { videoId: null, status: 'idle', position: 0, duration: 0, volume: 80, muted: false, isAd: false };

  constructor() {
    this.#host = document.createElement('div');
    Object.assign(this.#host.style, { position: 'fixed', left: '-10000px', top: '0', width: '320px', height: '180px', zIndex: '40', borderRadius: '14px', overflow: 'hidden' });
    document.body.appendChild(this.#host);
    setInterval(() => this.#poll(), 500);
  }

  #ensure(): Promise<YTPlayer> {
    if (!this.#ready) {
      this.#ready = loadApi().then(
        () =>
          new Promise<YTPlayer>((resolve) => {
            const el = document.createElement('div');
            this.#host.appendChild(el);
            const player = new window.YT!.Player(el, {
              width: '100%',
              height: '100%',
              playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
              events: {
                onReady: () => resolve(player),
                onStateChange: (e: { data: number }) => {
                  if (e.data === 0) this.#commandListeners.forEach((l) => l('ended'));
                },
                onError: () => this.#emit({ status: 'error', error: 'Este vídeo no se puede reproducir fuera de YouTube.' }),
              },
            });
            this.#player = player;
          }),
      );
    }
    return this.#ready;
  }

  #emit(patch: Partial<PlayerState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#stateListeners.forEach((l) => l(this.#state));
  }

  #poll(): void {
    const p = this.#player;
    if (!p || !this.#state.videoId || typeof p.getPlayerState !== 'function') return;
    if (this.#state.status === 'error') return;
    this.#emit({ status: STATUS[p.getPlayerState()] ?? 'loading', position: p.getCurrentTime() || 0, duration: p.getDuration() || 0 });
  }

  async load(videoId: string, options: { autoplay?: boolean; start?: number } = {}): Promise<void> {
    this.#emit({ videoId, status: 'loading', position: 0, duration: 0, error: undefined });
    const p = await this.#ensure();
    if (options.autoplay === false) p.cueVideoById({ videoId, startSeconds: options.start });
    else p.loadVideoById({ videoId, startSeconds: options.start });
  }
  async play() { (await this.#ensure()).playVideo(); }
  async pause() { (await this.#ensure()).pauseVideo(); }
  async stop() { this.#player?.stopVideo(); this.#emit({ videoId: null, status: 'idle', position: 0, duration: 0 }); }
  async seek(seconds: number) { (await this.#ensure()).seekTo(seconds, true); }
  async setVolume(volume: number) { (await this.#ensure()).setVolume(volume); this.#emit({ volume }); }
  async setMuted(muted: boolean) { const p = await this.#ensure(); if (muted) p.mute(); else p.unMute(); this.#emit({ muted }); }
  async setVideoRect(rect: Rect | null) {
    if (rect && rect.width > 40) Object.assign(this.#host.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    else Object.assign(this.#host.style, { left: '-10000px', width: '320px', height: '180px' });
  }
  onState(listener: (s: PlayerState) => void) { this.#stateListeners.add(listener); return () => this.#stateListeners.delete(listener); }
  onCommand(listener: (c: PlayerCommand) => void) { this.#commandListeners.add(listener); return () => this.#commandListeners.delete(listener); }
}
