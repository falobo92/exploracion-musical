/**
 * Motor del modo «Fragmentos». iOS solo deja seguir sonando, con la pantalla apagada, al elemento de audio que
 * un toque desbloqueó: hay uno solo, y en `ended` se le cambia la dirección sin esperar a la red. Por eso las
 * dos siguientes se resuelven y descargan mientras suena la actual.
 */
import type { Preview } from '@shared/previews';
import type { Track } from '@shared/types';

export interface PocketAudio {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface PocketSession {
  metadata: unknown;
  playbackState: string;
  setActionHandler(action: string, handler: ((details: { seekTime?: number }) => void) | null): void;
  setPositionState?(state: { duration: number; position: number; playbackRate: number }): void;
}

export interface PocketDeps {
  audio(): PocketAudio;
  queue(): Track[];
  find(track: Track): Promise<Preview | null>;
  /** Descarga el fragmento y devuelve una dirección local. */
  load(url: string): Promise<string>;
  unload(url: string): void;
  online(): boolean;
  session?: PocketSession;
  metadata?(track: Track, preview: Preview): unknown;
  now?(): number;
  onChange(view: PocketView): void;
}

export type PocketError = 'offline' | 'none' | 'blocked' | 'interrupted';

export interface PocketView {
  active: boolean;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  /** Si ya se sabe qué fragmento sonará primero: sin eso, el toque no podría arrancarlo. */
  primed: 'idle' | 'searching' | 'ready' | 'none' | 'offline';
  track?: Track;
  preview?: Preview;
  position: number;
  duration: number;
  /** Cuántas canciones de la cola se saltaron por no tener fragmento. */
  skipped: number;
  error?: PocketError;
}

const IDLE: PocketView = { active: false, status: 'idle', primed: 'idle', position: 0, duration: 0, skipped: 0 };
/** Seguidas sin fragmento antes de rendirse: seguir preguntando gastaría el cupo de Apple. */
export const MOST_MISSES = 12;
/** Un fallo de red al cargar un fragmento caduca en 2 min para poder reintentar después. */
export const FAIL_TTL_MS = 2 * 60_000;
const AHEAD = 2;

interface Entry { preview: Preview; src: string; loading?: boolean }

export function createPocket(deps: PocketDeps) {
  let view = IDLE;
  let audio: PocketAudio | undefined;
  const entries = new Map<string, Entry | null>();
  const failedUntil = new Map<string, number>();
  const asking = new Map<string, Promise<void>>();
  const passed = new Set<string>();
  let history: string[] = [];
  let primedId: string | undefined;
  let currentId: string | undefined;
  let lastAt = 0;
  /** Cambia al entrar y al salir: lo que quedó pedido de antes ya no manda. */
  let session = 0;
  let priming = 0;
  /** La actual acabó (o se pidió la siguiente) y esa aún no está resuelta. */
  let waiting = false;
  let attempt = 0;
  let filling = false;
  const now = () => deps.now?.() ?? Date.now();

  /** Si un fallo de red ya superó el TTL, se libera para volver a intentarlo. */
  function isExpiredFailure(id: string): boolean {
    const until = failedUntil.get(id);
    if (until === undefined || now() < until) return false;
    failedUntil.delete(id);
    if (entries.get(id) === null) entries.delete(id);
    return true;
  }

  function entryOf(id: string): Entry | null | undefined {
    isExpiredFailure(id);
    return entries.get(id);
  }

  function emit(patch: Partial<PocketView>): void {
    view = { ...view, ...patch };
    if (deps.session && view.active) deps.session.playbackState = view.status === 'playing' ? 'playing' : 'paused';
    deps.onChange(view);
  }

  function position(): void {
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    deps.session?.setPositionState?.({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 });
  }

  /** Dónde va la que suena; si la quitaron de la cola, justo antes de donde estaba. */
  function at(): number {
    const found = deps.queue().findIndex((t) => t.id === currentId);
    if (found >= 0) lastAt = found;
    return found >= 0 ? found : lastAt - 1;
  }

  function prepare(track: Track): Promise<void> {
    if (!isExpiredFailure(track.id) && entries.has(track.id)) return Promise.resolve();
    let pending = asking.get(track.id);
    if (!pending) {
      pending = deps.find(track)
        .then((preview) => {
          failedUntil.delete(track.id);
          entries.set(track.id, preview && { preview, src: preview.url });
        })
        .finally(() => asking.delete(track.id));
      asking.set(track.id, pending);
    }
    return pending;
  }

  function download(entry: Entry): void {
    if (entry.loading || entry.src !== entry.preview.url) return;
    entry.loading = true;
    const mine = session;
    void deps.load(entry.preview.url)
      .then((local) => {
        if (mine === session) entry.src = local;
        else deps.unload(local);
      })
      // Sin la copia local suena desde Apple.
      .catch(() => undefined)
      .finally(() => { entry.loading = false; });
  }

  function release(entry: Entry): void {
    if (entry.src === entry.preview.url) return;
    deps.unload(entry.src);
    entry.src = entry.preview.url;
  }

  /** Descarga lo que viene y suelta lo que ya quedó lejos. */
  function keepClose(): void {
    const keep = new Set([currentId, history.at(-1)]);
    const queue = deps.queue();
    let ready = 0;
    for (let i = at() + 1; i < queue.length && ready < AHEAD; i++) {
      const entry = entryOf(queue[i].id);
      if (entry === undefined) break;
      if (!entry) continue;
      ready++;
      keep.add(queue[i].id);
      download(entry);
    }
    for (const [id, entry] of entries) if (entry && !keep.has(id)) release(entry);
  }

  async function fill(): Promise<void> {
    if (filling) return;
    filling = true;
    const mine = session;
    try {
      while (mine === session) {
        keepClose();
        const queue = deps.queue();
        let next: Track | undefined;
        let ready = 0;
        let misses = 0;
        for (let i = at() + 1; i < queue.length && ready < AHEAD && misses < MOST_MISSES; i++) {
          const entry = entryOf(queue[i].id);
          if (entry === undefined) {
            next = queue[i];
            break;
          }
          if (entry) {
            ready++;
            misses = 0;
          } else misses++;
        }
        if (!next) return;
        await prepare(next);
        if (mine !== session) return;
        keepClose();
        if (waiting) advance();
      }
    } catch {
      if (mine === session && waiting) {
        waiting = false;
        emit({ status: 'error', error: deps.online() ? 'none' : 'offline' });
      }
    } finally {
      filling = false;
      // Se salió y se volvió a entrar mientras esta vuelta esperaba a la red.
      if (mine !== session && view.active) void fill();
    }
  }

  function play(): void {
    if (!audio) return;
    const mine = ++attempt;
    void Promise.resolve(audio.play()).then(
      () => {
        if (mine === attempt && view.active && view.status === 'loading') emit({ status: 'playing', error: undefined });
      },
      (error: unknown) => {
        const name = (error as { name?: string } | null)?.name;
        // Cambiar de canción aborta la orden anterior: no es un fallo.
        if (mine !== attempt || !view.active || name === 'AbortError') return;
        if (name === 'NotSupportedError') return broken();
        emit({ status: 'paused', error: 'blocked' });
      },
    );
  }

  /** El fragmento no carga: primero desde Apple; si tampoco, falla temporalmente (2 min). */
  function broken(): void {
    const entry = currentId ? entryOf(currentId) : undefined;
    if (!audio || !entry || !view.active) return;
    if (audio.src !== entry.preview.url) {
      release(entry);
      audio.src = entry.preview.url;
      play();
    } else if (!deps.online()) {
      emit({ status: 'error', error: 'offline' });
    } else {
      attempt++;
      entries.set(currentId!, null);
      failedUntil.set(currentId!, now() + FAIL_TTL_MS);
      passed.add(currentId!);
      emit({ skipped: passed.size });
      advance();
    }
  }

  function show(track: Track, entry: Entry, remember: boolean): void {
    if (remember && currentId) history = [...history.slice(-50), currentId];
    currentId = track.id;
    waiting = false;
    at();
    audio!.src = entry.src;
    emit({ status: 'loading', track, preview: entry.preview, position: 0, duration: 0, skipped: passed.size, error: undefined });
    if (deps.session && deps.metadata) deps.session.metadata = deps.metadata(track, entry.preview);
    play();
    keepClose();
    void fill();
  }

  /** La siguiente con fragmento. Sincrónico cuando ya está resuelta: `ended` no puede esperar. */
  function advance(): void {
    const queue = deps.queue();
    const missing: string[] = [];
    for (let i = at() + 1; i < queue.length && missing.length < MOST_MISSES; i++) {
      const track = queue[i];
      const entry = entryOf(track.id);
      if (entry === undefined) {
        waiting = true;
        emit({ status: 'loading', error: undefined });
        if (audio && !audio.paused) audio.pause();
        void fill();
        return;
      }
      if (!entry) {
        missing.push(track.id);
        continue;
      }
      for (const id of missing) passed.add(id);
      show(track, entry, true);
      return;
    }
    waiting = false;
    for (const id of missing) passed.add(id);
    if (audio && !audio.paused) audio.pause();
    emit({ status: 'ended', skipped: passed.size, error: undefined });
  }

  function previous(): void {
    if (!audio || !view.active) return;
    const id = history.at(-1);
    const track = id ? deps.queue().find((t) => t.id === id) : undefined;
    const entry = id ? entryOf(id) : undefined;
    if (audio.currentTime > 3 || !track || !entry) return seek(0);
    history = history.slice(0, -1);
    show(track, entry, false);
  }

  function seek(seconds: number): void {
    if (!audio || !view.active || waiting) return;
    audio.currentTime = seconds;
    emit({ position: seconds });
    if (audio.paused) resume();
    position();
  }

  function pause(): void {
    if (!audio || !view.active) return;
    waiting = false;
    attempt++;
    emit({ status: 'paused', error: undefined });
    audio.pause();
  }

  function resume(): void {
    if (!audio || !view.active) return;
    // Falló la búsqueda de la siguiente: se reintenta desde aquí.
    if (view.status === 'error' || (audio.ended && view.status !== 'ended')) return advance();
    if (view.status === 'ended') audio.currentTime = 0;
    emit({ status: 'loading', error: undefined });
    play();
  }

  function listen(element: PocketAudio): void {
    element.addEventListener('ended', () => { if (view.active) advance(); });
    element.addEventListener('playing', () => {
      if (!view.active || waiting) return;
      emit({ status: 'playing', error: undefined });
      position();
    });
    // Una pausa que nadie pidió aquí: una llamada, otra app, los auriculares que se quitan.
    element.addEventListener('pause', () => {
      if (view.active && view.status === 'playing' && element.paused && !element.ended) emit({ status: 'paused', error: 'interrupted' });
    });
    element.addEventListener('timeupdate', () => { if (view.active && !waiting) emit({ position: element.currentTime }); });
    element.addEventListener('loadedmetadata', () => {
      if (!view.active || !Number.isFinite(element.duration)) return;
      emit({ duration: element.duration });
      position();
    });
    element.addEventListener('error', () => broken());
  }

  const ACTIONS: [string, (details: { seekTime?: number }) => void][] = [
    ['play', () => resume()],
    ['pause', () => pause()],
    ['nexttrack', () => advance()],
    ['previoustrack', () => previous()],
    ['seekto', (d) => { if (d.seekTime !== undefined) seek(d.seekTime); }],
  ];
  function bind(on: boolean): void {
    for (const [action, handler] of ACTIONS) {
      try {
        deps.session?.setActionHandler(action, on ? handler : null);
      } catch {
        // El navegador no conoce ese mando.
      }
    }
  }

  return {
    view: () => view,
    pause,
    resume,
    previous,
    seek,
    next: () => { if (view.active) advance(); },
    toggle: () => (view.status === 'playing' || view.status === 'loading' ? pause() : resume()),
    /** La cola cambió por debajo: hay que volver a mirar qué viene. */
    refresh: () => {
      if (!view.active) return;
      keepClose();
      void fill();
    },

    /** Busca, antes de cualquier toque, el primer fragmento desde esa canción. */
    async prime(fromId: string): Promise<void> {
      const mine = ++priming;
      primedId = undefined;
      emit({ primed: 'searching' });
      const queue = deps.queue();
      const from = Math.max(0, queue.findIndex((t) => t.id === fromId));
      try {
        for (const track of queue.slice(from, from + MOST_MISSES)) {
          await prepare(track);
          if (mine !== priming) return;
          const entry = entryOf(track.id);
          if (!entry) continue;
          primedId = track.id;
          download(entry);
          return emit({ primed: 'ready' });
        }
        emit({ primed: 'none' });
      } catch {
        if (mine === priming) emit({ primed: 'offline' });
      }
    },

    /** Debe llamarse dentro del toque: aquí se crea el elemento y empieza a sonar. */
    start(fromId: string): boolean {
      const queue = deps.queue();
      const from = queue.findIndex((t) => t.id === fromId);
      const index = primedId ? queue.findIndex((t) => t.id === primedId) : -1;
      const entry = primedId ? entryOf(primedId) : undefined;
      if (from < 0 || index < from || index >= from + MOST_MISSES || !entry) return false;
      // Si el tramo desde `fromId` tiene otra canción resuelta antes, `primedId` ya no coincide.
      if (queue.slice(from, index).some((t) => entryOf(t.id))) return false;
      if (!audio) listen((audio = deps.audio()));
      session++;
      history = [];
      passed.clear();
      for (const track of queue.slice(from, index)) passed.add(track.id);
      currentId = undefined;
      view = { ...view, active: true };
      bind(true);
      show(queue[index], entry, false);
      return true;
    },

    /** Sale del modo y dice cuál se estaba oyendo. El elemento se conserva para la próxima vez. */
    stop(): string | undefined {
      const heard = view.active ? currentId : undefined;
      session++;
      priming++;
      attempt++;
      waiting = false;
      view = IDLE;
      audio?.pause();
      for (const entry of entries.values()) if (entry) release(entry);
      bind(false);
      if (deps.session) {
        deps.session.metadata = null;
        deps.session.playbackState = 'none';
      }
      deps.onChange(view);
      return heard;
    },
  };
}
