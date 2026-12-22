import type { Agent, AgentMessage, AgentQueue } from '../shared/native';
import type { PlayerState } from '../shared/types';
import { FATAL_PLAYABILITY, SOUND_KBPS, VIDEO_ONLY_CSS, playabilityError, statusFromYt, type RawState } from '../shared/ytPage';

/**
 * El reproductor del iPhone, por dentro: vive en la página de YouTube Music, con tu sesión. Con la pantalla
 * apagada el teléfono duerme la interfaz, pero no la página que suena; por eso la lista la lleva él, y pasa a
 * la siguiente sin preguntar a nadie. Es el equivalente de `src/main/player.ts` en el escritorio.
 */

interface MoviePlayer {
  getPlayerState?(): number;
  getVideoData?(): { video_id?: string; title?: string; author?: string } | null;
  getPlayerResponse?(): { playabilityStatus?: { status?: string; reason?: string }; videoDetails?: { videoId?: string } } | null;
  getCurrentTime?(): number;
  getDuration?(): number;
  getStatsForNerds?(): { codecs?: string };
  loadVideoByPlayerVars?(vars: object): void;
  cueVideoByPlayerVars?(vars: object): void;
  loadVideoById?(options: object): void;
  cueVideoById?(options: object): void;
  preloadVideoByPlayerVars?(vars: object): void;
  playVideo?(): void;
  pauseVideo?(): void;
  stopVideo?(): void;
  seekTo?(seconds: number, ahead: boolean): void;
  classList: { contains(name: string): boolean };
}

type Page = Window & typeof globalThis & { ytcfg?: { get?(key: string): unknown; set?(key: string, value: unknown): void }; __atlasAgent?: Agent };

const TICK = 400;
/** Mientras tanto, un cambio de vídeo es de lo que acabamos de pedir. */
const GRACE = 6000;
const WARMING = 2500;
const RELOAD_AT = 9000;
const GIVE_UP = 20_000;
const STALLED = 6000;
/** Lo que se le da a la interfaz para resolver algo antes de seguir sin ella (puede estar dormida). */
const UI_WAIT = 4000;
const MAX_FAILS = 5;
/** Una pausa tan cerca del final no es tuya: es la página pasando a su propia lista. */
const LAST = 1.5;
const SAVED = 'atlas.agent';
const VIDEO_ID = /^[\w-]{6,20}$/;

interface Saved {
  queue: AgentQueue;
  videoId: string | null;
  want: boolean;
  at: number;
  counted?: boolean;
  heard: Array<{ videoId: string; at: number }>;
}

export function createAgent(page: Page, post: (message: AgentMessage) => void): Agent & { tick(): void } {
  const { document, sessionStorage } = page;
  let state: PlayerState = { videoId: null, status: 'idle', position: 0, duration: 0, volume: 100, muted: false, isAd: false };
  let queue: AgentQueue = { ids: [], index: -1, repeat: 'off', rev: 0 };
  let videoId: string | null = null;
  let want = false;
  /** Lo último que la página confirmó: distingue lo que aún no obedece de una pausa de fuera (audífonos, llamada). */
  let settled: 'playing' | 'paused' | null = null;
  let requestedAt = 0;
  /** Falta entregarle la canción a la página, que aún no tiene reproductor. */
  let waiting: { start: number } | null = null;
  let started = false;
  let ended = false;
  let reloaded = false;
  let stuck = false;
  let stalledSince = 0;
  let loaded = 0;
  /** Desde cuándo la página soltó la canción que sonaba, sin que nadie la pausara. */
  let lostSince = 0;
  /** Lo que mostraba la página al pedirle otra, y cuántas veces hubo que insistir. */
  let shownBefore: string | null = null;
  let retakes = 0;
  let adTime = 0;
  let nextId: string | null = null;
  let hiddenAt = 0;
  let nudges = 0;
  let counted = false;
  let fails = 0;
  let heard: Saved['heard'] = [];
  let sound = { id: '', at: 0, itag: 0 };
  let ui: ReturnType<typeof setTimeout> | undefined;

  const player = () => document.getElementById('movie_player') as unknown as MoviePlayer | null;
  const subscriber = () => Boolean(page.ytcfg?.get?.('IS_SUBSCRIBER'));
  const now = () => Date.now();

  function save(): void {
    try {
      sessionStorage.setItem(SAVED, JSON.stringify({ queue, videoId, want, at: state.position, counted, heard } satisfies Saved));
    } catch {
      // sin almacenamiento, una recarga pierde la lista: la interfaz la repone
    }
  }

  function emit(patch: Partial<PlayerState>): void {
    const next = { ...state, ...patch };
    const changed = (Object.keys(next) as Array<keyof PlayerState>).some((key) => (key === 'position' ? Math.abs(next.position - state.position) >= 0.25 : next[key] !== state[key]));
    state = next;
    if (changed) post({ type: 'state', state });
  }

  /** Pide a la interfaz que resuelva; si está dormida, se sigue sin ella. */
  function askUi(otherwise: () => void, ms = UI_WAIT): void {
    clearTimeout(ui);
    ui = setTimeout(otherwise, ms);
  }

  const vars = (id: string, start = 0) => ({ video_id: id, start, aac_high: subscriber() });

  function hand(start: number): boolean {
    const p = player();
    if (!p || !videoId || (typeof p.loadVideoByPlayerVars !== 'function' && typeof p.loadVideoById !== 'function')) return false;
    if (want) {
      if (p.loadVideoByPlayerVars) p.loadVideoByPlayerVars(vars(videoId, start));
      else p.loadVideoById!({ videoId, startSeconds: start });
    } else if (p.cueVideoByPlayerVars) p.cueVideoByPlayerVars(vars(videoId, start));
    else p.cueVideoById?.({ videoId, startSeconds: start });
    return true;
  }

  function openPage(start: number): void {
    waiting = null;
    requestedAt = now();
    started = false;
    settled = null;
    save();
    page.location.assign(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId!)}${start ? `&t=${start}s` : ''}`);
  }

  function begin(id: string, autoplay: boolean, start: number): void {
    clearTimeout(ui);
    videoId = id;
    want = autoplay;
    settled = null;
    requestedAt = now();
    started = ended = reloaded = stuck = counted = false;
    stalledSince = loaded = lostSince = retakes = 0;
    shownBefore = player()?.getVideoData?.()?.video_id ?? null;
    nudges = 0;
    nextId = null;
    waiting = null;
    emit({ videoId: id, status: 'loading', position: start, duration: 0, isAd: false, error: undefined, verifying: false, hasVideo: undefined, kbps: undefined });
    if (!hand(start)) waiting = { start };
    save();
  }

  /** La posición `step` canciones más allá que ya tiene vídeo. */
  function playable(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < queue.ids.length; i += step) if (queue.ids[i]) return i;
    return -1;
  }

  function goTo(index: number): void {
    queue = { ...queue, index };
    const id = queue.ids[index]!;
    begin(id, true, 0);
    post({ type: 'advanced', rev: queue.rev, index, videoId: id });
    prepareNext();
  }

  function prepareNext(): void {
    const index = playable(queue.index + 1, 1);
    if (index >= 0) nextId = queue.ids[index];
  }

  function advance(why: 'ended' | 'next' | 'error'): void {
    if (why === 'ended' && queue.repeat === 'one' && videoId) return begin(videoId, true, 0);
    if (why !== 'error') fails = 0;
    else if (++fails >= MAX_FAILS) {
      want = false;
      return;
    }
    const wrap = queue.repeat === 'all' && queue.index + 1 >= queue.ids.length;
    const first = wrap ? 0 : queue.index + 1;
    const next = playable(first, 1);
    const skip = () => (next >= 0 ? goTo(next) : void 0);
    if (next === first) return skip();
    // Se acabó, o la que sigue aún no tiene vídeo: la interfaz sabe buscarla.
    post({ type: 'command', command: why === 'next' ? 'next' : 'ended' });
    askUi(skip);
  }

  function previous(): void {
    const index = playable(queue.index - 1, -1);
    if ((player()?.getCurrentTime?.() ?? 0) > 4 || index < 0) player()?.seekTo?.(0, true);
    else goTo(index);
  }

  function fail(error: string): void {
    if (stuck) return;
    stuck = true;
    emit({ status: 'error', error, position: 0, duration: 0 });
    // Despierta, la interfaz prueba otra versión de la misma canción.
    if (want) askUi(() => advance('error'));
  }

  function read(): RawState {
    const you = document.querySelector<HTMLElement>('ytmusic-you-there-renderer button, ytmusic-you-there-renderer tp-yt-paper-button');
    you?.click();
    const p = player();
    if (!p || typeof p.getPlayerState !== 'function') return { ready: false };
    const video = document.querySelector('video');
    const data = p.getVideoData?.() ?? null;
    let response: ReturnType<NonNullable<MoviePlayer['getPlayerResponse']>> = null;
    try {
      response = p.getPlayerResponse?.() ?? null;
    } catch {
      // la página aún no lo tiene
    }
    const playability = response?.playabilityStatus;
    if (playability?.status === 'CONTENT_CHECK_REQUIRED') {
      const buttons = document.querySelectorAll<HTMLElement>('#movie_player .ytp-error button, yt-playability-error-supported-renderers button, ytmusic-player button, tp-yt-paper-dialog button');
      [...buttons].find((b) => b.offsetParent && /continuar|continue|reproducir|play|entiendo|understand|proceed|acepto|ver/i.test(b.textContent ?? ''))?.click();
    }
    const id = data?.video_id ?? null;
    if (id && (sound.id !== id || now() - sound.at > 5000)) {
      let itag = 0;
      try {
        itag = Number(/\((\d+)\)(?!.*\(\d+\))/.exec(p.getStatsForNerds?.().codecs ?? '')?.[1]) || 0;
      } catch {
        // sin estadísticas
      }
      sound = { id, at: itag ? now() : 0, itag };
    }
    return {
      ready: true,
      videoId: id,
      state: p.getPlayerState(),
      time: p.getCurrentTime?.() ?? video?.currentTime ?? 0,
      duration: p.getDuration?.() ?? 0,
      ad: p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'),
      adTime: video?.currentTime ?? 0,
      loaded: video ? Array.from({ length: video.buffered.length }, (_, i) => video.buffered.end(i) - video.buffered.start(i)).reduce((x, y) => x + y, 0) : 0,
      picture: video && video.readyState >= 2 ? video.videoWidth > 0 : null,
      error: document.querySelector('.ytp-error-content-wrap-reason, .ytp-error .ytp-error-content')?.textContent?.trim().slice(0, 160) || null,
      playability: playability?.status ?? null,
      playabilityId: response?.videoDetails?.videoId ?? null,
      reason: (playability?.reason ?? '').slice(0, 160),
      itag: sound.itag,
    };
  }

  /** Lo que se ve en la pantalla de bloqueo. La página no siempre se entera de los cambios que hacemos aquí. */
  function describe(): void {
    const session = page.navigator.mediaSession;
    const data = player()?.getVideoData?.();
    if (!session || !data?.title || data.video_id !== videoId || typeof page.MediaMetadata !== 'function') return;
    const artist = (data.author ?? '').replace(/ - Topic$/, '');
    if (session.metadata?.title === data.title && session.metadata.artist === artist) return;
    session.metadata = new page.MediaMetadata({ title: data.title, artist, artwork: [{ src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }] });
  }

  function watch(): void {
    if (stuck || !want) return;
    const waited = now() - requestedAt;
    if (waited >= GIVE_UP) return fail(`no empezó a sonar en ${GIVE_UP / 1000} segundos`);
    if (waited >= RELOAD_AT && !reloaded) {
      reloaded = true;
      openPage(Math.floor(state.position));
    }
  }

  function tick(): void {
    if (!videoId || stuck) return;
    if (waiting) {
      if (hand(waiting.start)) {
        waiting = null;
        requestedAt = now();
      } else if (now() - requestedAt > WARMING) openPage(waiting.start);
      return;
    }
    const raw = read();
    if (!raw.ready) return watch();
    if (raw.ad && raw.adTime !== adTime) {
      adTime = raw.adTime ?? 0;
      requestedAt = now();
    }
    const mine = raw.videoId === videoId;
    const grace = now() - requestedAt < GRACE;
    if (raw.playabilityId === videoId && !raw.ad && !(mine && raw.state === 1)) {
      if (raw.playability && FATAL_PLAYABILITY[raw.playability]) return fail(playabilityError(raw));
      if (raw.playability === 'CONTENT_CHECK_REQUIRED') return now() - requestedAt > 5000 ? fail(raw.reason || 'YouTube pide confirmar un aviso de contenido') : undefined;
    }
    if (!raw.ad && !mine) {
      // Al terminar una, la página pone también la suya, y a veces llega después de la nuestra: se le insiste.
      if (raw.videoId && grace && raw.videoId !== shownBefore && retakes < 2) {
        retakes++;
        hand(started ? Math.floor(state.position) : 0);
        return;
      }
      // La página saltó a otra por su cuenta: la nuestra terminó.
      if (raw.videoId && started && !grace) {
        player()?.pauseVideo?.();
        return finish();
      }
      return started ? undefined : watch();
    }
    if (!raw.ad && raw.state === 1 && !started) {
      started = true;
      fails = 0;
      if (nextId) {
        player()?.preloadVideoByPlayerVars?.(vars(nextId));
        nextId = null;
      }
    }
    if (!started && !raw.ad && raw.state !== 1) watch();
    if (stuck || waiting) return;

    const stalled = raw.state === 3 && started && want && !raw.ad;
    // Con mala señal siguen llegando datos: eso es esperar, no estar trabada.
    const arriving = (raw.loaded ?? 0) > loaded;
    loaded = raw.loaded ?? 0;
    stalledSince = !stalled ? 0 : arriving ? now() : stalledSince || now();
    if (stalled && now() - stalledSince >= STALLED && !reloaded) {
      reloaded = true;
      return openPage(Math.floor(raw.time ?? 0));
    }
    if (stalled && now() - stalledSince >= GIVE_UP) return fail('se quedó cargando');

    if (!raw.ad && started && want && settled === 'playing' && raw.state !== 1 && raw.state !== 3) {
      const length = raw.duration || state.duration;
      if (length > 0 && Math.max(raw.time ?? 0, state.position) >= length - LAST) return finish();
      if (raw.state === -1 || raw.state === 5) return lost();
    }
    lostSince = 0;
    if (!raw.ad) obey(raw.state ?? -1, grace);
    if (raw.state === 0 && started && !raw.ad) return finish();

    let status = statusFromYt(raw.state);
    if (raw.error && !raw.ad && status !== 'playing') status = 'error';
    if (status === 'error') return fail(raw.error ?? 'no se pudo reproducir');
    const position = raw.ad ? 0 : (raw.time ?? 0);
    const duration = raw.ad ? 0 : (raw.duration ?? 0);
    emit({ videoId, status, position, duration, isAd: Boolean(raw.ad), hasVideo: raw.ad ? true : (raw.picture ?? state.hasVideo), kbps: raw.ad ? undefined : SOUND_KBPS[raw.itag ?? 0], error: undefined });
    if (!counted && !raw.ad && (position >= 30 || (duration > 0 && position >= duration / 2))) {
      counted = true;
      heard = [...heard, { videoId, at: now() }].slice(-200);
      save();
    }
    describe();
  }

  /** La página soltó la canción a la mitad. Una pausa de verdad se ve distinta: esto se retoma. */
  function lost(): void {
    lostSince ||= now();
    if (now() - lostSince < 1200) return;
    if (retakes >= 2) return fail('YouTube Music la detuvo');
    lostSince = 0;
    retakes++;
    requestedAt = now();
    hand(Math.floor(state.position));
  }

  /** Lo que quieres contra lo que hace la página. */
  function obey(yt: number, grace: boolean): void {
    if (yt === 1) {
      if (settled === 'paused') want = true;
      if (want) settled = 'playing';
      else player()?.pauseVideo?.();
      return;
    }
    if (yt !== 2 && yt !== 5 && yt !== -1) return;
    // Al apagar la pantalla, el teléfono pausa la página un instante. Seguir sonando así es cosa de Premium.
    const fromHiding = settled === 'playing' && hiddenAt > 0 && now() - hiddenAt < 5000 && nudges < 6 && subscriber();
    if (fromHiding) {
      nudges++;
      player()?.playVideo?.();
    } else if (settled === 'playing') {
      want = false;
      settled = 'paused';
      save();
    } else if (!want) settled = 'paused';
    // Lista y sin arrancar (así queda al abrir la página): no hay nada que esperar.
    else if (!started && (yt === 5 || !grace)) player()?.playVideo?.();
  }

  function finish(): void {
    if (ended) return;
    ended = true;
    emit({ status: 'ended' });
    if (want) advance('ended');
  }

  async function rate(id: string, rating: 'like' | 'dislike' | 'none'): Promise<void> {
    if (!VIDEO_ID.test(id)) throw new Error('Vídeo inválido.');
    const get = (key: string) => page.ytcfg?.get?.(key);
    const context = get('INNERTUBE_CONTEXT');
    if (!context) throw new Error('YouTube Music no terminó de cargar.');
    const origin = page.location.origin;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-origin': origin,
      'x-goog-authuser': String(get('SESSION_INDEX') ?? 0),
      'x-youtube-client-name': String(get('INNERTUBE_CONTEXT_CLIENT_NAME') ?? 67),
      'x-youtube-client-version': String(get('INNERTUBE_CLIENT_VERSION') ?? ''),
    };
    const pageId = get('DELEGATED_SESSION_ID');
    if (pageId) headers['x-goog-pageid'] = String(pageId);
    const sid = /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/.exec(document.cookie)?.[1];
    if (sid) {
      const time = Math.floor(now() / 1000);
      const digest = await page.crypto.subtle.digest('SHA-1', new TextEncoder().encode(`${time} ${sid} ${origin}`));
      headers.authorization = `SAPISIDHASH ${time}_${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    }
    const action = rating === 'like' ? 'like' : rating === 'dislike' ? 'dislike' : 'removelike';
    const res = await page.fetch(`/youtubei/v1/like/${action}?prettyPrint=false`, { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ context, target: { videoId: id } }) });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'Tu sesión de YouTube no permite marcar «Me gusta». Vuelve a conectar la cuenta.' : `YouTube rechazó el «Me gusta» (${res.status}).`);
  }

  function listen(): void {
    // Los eventos del vídeo no burbujean: se capturan. Avisan al momento, sin esperar la vuelta siguiente.
    for (const type of ['playing', 'pause', 'waiting', 'seeked', 'loadeddata', 'ended']) {
      document.addEventListener(type, (event) => {
        if (event.target instanceof page.HTMLVideoElement) tick();
      }, true);
    }
    document.addEventListener('visibilitychange', () => {
      hiddenAt = document.hidden ? now() : 0;
      nudges = 0;
    });
    const style = () => {
      if (document.getElementById('atlas-only-video')) return;
      const el = document.createElement('style');
      el.id = 'atlas-only-video';
      el.textContent = VIDEO_ONLY_CSS;
      document.head.append(el);
    };
    if (document.head) style();
    document.addEventListener('DOMContentLoaded', () => {
      style();
      page.ytcfg?.set?.('AUDIO_QUALITY', 'AUDIO_QUALITY_HIGH');
    });
    // Los botones de la pantalla de bloqueo mueven nuestra lista, no la de la página. Con «adelantar 10 s»
    // puesto, el iPhone lo muestra en vez de «siguiente»: se quita.
    const Session = page.MediaSession;
    if (!Session) return;
    const original = Session.prototype.setActionHandler;
    const ours: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>> = { nexttrack: () => advance('next'), previoustrack: previous, seekforward: null, seekbackward: null };
    Session.prototype.setActionHandler = function (action, handler) {
      return original.call(this, action, action in ours ? ours[action]! : handler);
    };
    for (const action of Object.keys(ours) as MediaSessionAction[]) page.navigator.mediaSession.setActionHandler(action, null);
  }

  /** La página se recargó a mitad de la lista (para destrabarse, o porque el teléfono la cerró): sigue donde iba. */
  function restore(): void {
    let saved: Saved | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as Saved | null;
    } catch {
      // nada guardado
    }
    if (!saved?.videoId || !Array.isArray(saved.queue?.ids)) return;
    ({ queue, videoId, want, heard } = saved);
    counted = Boolean(saved.counted);
    reloaded = true;
    requestedAt = now();
    state = { ...state, videoId, status: 'loading', position: saved.at };
    // Si la página abierta ya es la de esta canción, la pone ella misma.
    if (new URLSearchParams(page.location.search).get('v') !== videoId || !want) waiting = { start: Math.floor(saved.at) };
    prepareNext();
  }

  restore();
  listen();
  setInterval(tick, TICK);

  return {
    tick,
    load(id, options = {}) {
      if (!VIDEO_ID.test(id)) return;
      fails = 0;
      begin(id, options.autoplay ?? true, Math.max(0, Math.floor(options.start ?? 0)));
      prepareNext();
    },
    queue(next) {
      const ids = next.ids.map((id) => (id && VIDEO_ID.test(id) ? id : null));
      let { index } = next;
      if (next.rev !== queue.rev) clearTimeout(ui);
      // Sin elección nueva de por medio, manda lo que suena: la lista pudo salir antes de saber que avanzamos.
      else if (videoId && ids[index] !== videoId && ids.includes(videoId)) index = Math.max(ids.indexOf(videoId, index), ids.indexOf(videoId));
      queue = { ids, index, repeat: next.repeat, rev: next.rev };
      save();
    },
    prepare(id) {
      if (!VIDEO_ID.test(id) || id === videoId) return;
      if (started) player()?.preloadVideoByPlayerVars?.(vars(id));
      else nextId = id;
    },
    play() {
      if (!want && !started) requestedAt = now();
      want = true;
      settled = null;
      if (!waiting) player()?.playVideo?.();
    },
    pause() {
      want = false;
      settled = null;
      player()?.pauseVideo?.();
    },
    seek: (seconds) => player()?.seekTo?.(Math.max(0, Number(seconds) || 0), true),
    stop() {
      clearTimeout(ui);
      videoId = null;
      want = false;
      waiting = null;
      queue = { ...queue, ids: [], index: -1 };
      emit({ videoId: null, status: 'idle', position: 0, duration: 0, isAd: false, error: undefined, hasVideo: undefined, kbps: undefined });
      player()?.stopVideo?.();
      save();
    },
    rate,
    sync() {
      const done = heard;
      heard = [];
      save();
      return { state, rev: queue.rev, index: queue.index, heard: done };
    },
  };
}
