import { create } from 'zustand';
import type { PlayerState, Track } from '@shared/types';
import { shuffle as shuffleList } from '@shared/text';
import { bridge, errorMessage, hasAccounts } from '@/platform/bridge';
import { resolveOnYouTube } from '@/lib/discovery';
import { trackUrl } from '@/lib/export';
import { claimAudio, releaseAudio } from '@/lib/audioFocus';
import { nowOf, phaseOf, upNext, type RepeatMode } from '@/lib/playback';
import { useLibrary } from './library';
import { useSettings } from './settings';
import { useExplore } from './explore';
import { useUi } from './ui';

export type { RepeatMode } from '@/lib/playback';

interface PlayerStore {
  /** La única lista: lo que ya sonó, lo que suena (`index`) y lo que viene, en el orden en que sonará. */
  queue: Track[];
  index: number;
  /** Ids de lo que viene porque lo añadiste tú: suena antes que el resto y sobrevive al cambiar de lista. */
  mine: string[];
  /** De qué lista viene lo que suena. */
  label: string;
  shuffle: boolean;
  repeat: RepeatMode;
  /** El reproductor, siempre sobre la canción elegida: lo que diga de otra se descarta. */
  state: PlayerState;
  resolving: boolean;
  /** Si quieres que suene (manda sobre lo que el reproductor aún no obedece). */
  wants: boolean;
  init(): () => void;
  current(): Track | null;
  /** `at`: en qué segundo empezar. */
  playList(tracks: Track[], start?: number, label?: string, at?: number): void;
  playTrack(track: Track, context?: Track[], label?: string): void;
  enqueue(tracks: Track[], position?: 'next' | 'end'): void;
  /** Completa datos de las canciones de la cola sin tocar lo que suena. */
  patchTracks(patches: ReadonlyMap<string, Partial<Track>>): void;
  removeAt(index: number): void;
  move(from: number, to: number): void;
  clearUpcoming(): void;
  /** Cambia lo que viene de la lista, sin cortar lo que suena ni tocar lo que añadiste. */
  setUpcoming(tracks: Track[]): void;
  jumpTo(index: number): void;
  /** Deja esa canción de la cola elegida, sin arrancarla: al salir de los fragmentos. */
  cueAt(index: number): void;
  toggle(): void;
  next(auto?: boolean): Promise<void>;
  previous(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  startRadio(track: Track): Promise<void>;
}

const IDLE: PlayerState = { videoId: null, status: 'idle', position: 0, duration: 0, volume: 80, muted: false, isAd: false };

let unshuffled: Track[] | null = null;
let recordedFor: string | null = null;
let consecutiveErrors = 0;
/** Ya se avisó de la verificación de YouTube en curso. */
let verifyNotified = false;
let loadToken = 0;
let manualSelection = 0;
/** Detecta una decisión explícita, aunque mantenga la misma canción en reproducción. */
export const playerSelection = (): number => manualSelection;
/** Lo último que el reproductor confirmó de esta canción: distingue lo que aún no obedece de lo que cambiaste fuera (en el vídeo o con el teclado). */
let settled: 'playing' | 'paused' | null = null;
/** Llegó un «terminó» antes de que esta canción sonara: suele ser de la anterior. */
let earlyEnd = false;
let earlyEndTimer: ReturnType<typeof setTimeout> | undefined;
const EARLY_END_MS = 5_000;
const clearEarlyEnd = () => {
  earlyEnd = false;
  clearTimeout(earlyEndTimer);
  earlyEndTimer = undefined;
};
/** Pistas para las que ya se probó otra versión (id de pista → vídeos que fallaron). */
const failedVersions = new Map<string, Set<string>>();
let recoveredFor: string | null = null;
/** Pistas cuya resolución en segundo plano (N+1) ya está en curso. */
const prefetching = new Set<string>();

/** Dónde se guarda lo que suena y la cola, para que recargar o reabrir la app no la deje muda ni en blanco. */
export const PLAYER_KEY = 'atlas.player.v1';
const MAX_SAVED = 300;
/** Segundo en el que se quedó la canción restaurada. */
let resumeAt = 0;

/** En el iPhone la lista la lleva la página que suena: sigue aunque la interfaz duerma con la pantalla apagada. */
const agentic = Boolean(bridge.player.queue);
/** Con el reproductor incrustado de YouTube, el navegador puede impedir que algo empiece solo. */
const embedded = () => !agentic && bridge.platform !== 'desktop';
const inBackground = () => embedded() && typeof document !== 'undefined' && document.visibilityState === 'hidden';
/** Cambia en cada elección de canción: un avance del teléfono anterior a ella no cuenta. */
let rev = 0;
/** La radio que seguirá a la lista, ya buscada, por si termina con el teléfono dormido. */
let tail: Track[] = [];
let tailFor: string | null = null;
/** Cuántas canciones se dejan listas para que suenen sin la interfaz. */
const AHEAD = 15;
/** Pre-resolución ligera en escritorio y web mientras suena la actual. */
const AHEAD_LIGHT = 3;

type Saved = Pick<PlayerStore, 'queue' | 'index' | 'mine' | 'label' | 'shuffle' | 'repeat'> & { at: number; tail?: Track[]; finished?: boolean };

function readSaved(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYER_KEY) ?? 'null') as Saved | null;
    return saved && Array.isArray(saved.queue) && saved.queue[saved.index]?.id ? saved : null;
  } catch {
    return null;
  }
}

function save(s: PlayerStore): void {
  try {
    if (!s.queue.length) return localStorage.removeItem(PLAYER_KEY);
    // De una cola enorme se guarda lo que rodea a la que suena.
    const from = Math.max(0, Math.min(s.index - 50, s.queue.length - MAX_SAVED));
    const at = Math.floor(s.state.position || resumeAt);
    localStorage.setItem(PLAYER_KEY, JSON.stringify({ queue: s.queue.slice(from, from + MAX_SAVED), index: s.index - from, mine: s.mine, label: s.label, shuffle: s.shuffle, repeat: s.repeat, at, ...(tail.length ? { tail } : {}), ...(embedded() && s.state.status === 'ended' ? { finished: true } : {}) } satisfies Saved));
  } catch {
    // Sin espacio o sin almacenamiento: la cola vive solo en esta sesión.
  }
}

/** Al acabarse la lista, si sigue con la radio de YouTube Music. */
export const radioFollows = () => hasAccounts && useSettings.getState().continueWithRadio;

/** Copia el videoId resuelto a todos los lugares donde vive la pista. */
function propagate(id: string, patch: Partial<Track>) {
  useExplore.getState().patchTrack(id, patch);
  useLibrary.getState().patchTrack(id, patch);
}

export const usePlayer = create<PlayerStore>((set, get) => {
  let backgrounded = false;
  let deferredEnd: number | null = null;

  /** Una pista acabó con Safari dormido. Se deja para preparar al volver. */
  function deferEnd() {
    deferredEnd = loadToken;
    set({ wants: false });
  }

  function prefetchNext(): void {
    const nextTrack = upNext(get(), false).track;
    if (!nextTrack) return;
    const prepare = (videoId: string) => void bridge.player.prepare?.(videoId).catch(() => undefined);
    if (nextTrack.videoId) return prepare(nextTrack.videoId);
    if (prefetching.has(nextTrack.id)) return;
    prefetching.add(nextTrack.id);
    void resolveOnYouTube(bridge, nextTrack.artist, nextTrack.title, undefined, {}, nextTrack.durationSec)
      .then((found) => {
        if (!found?.videoId) return;
        // Una resolución en primer plano puede haber elegido otra versión entretanto.
        const queued = get().queue.find((t) => t.id === nextTrack.id);
        if (!queued || queued.videoId) return;
        const patch: Partial<Track> = {
          videoId: found.videoId,
          kind: found.kind,
          thumbnail: nextTrack.thumbnail ?? found.thumbnail,
          durationSec: nextTrack.durationSec ?? found.durationSec,
        };
        set({ queue: get().queue.map((t) => (t.id === nextTrack.id && !t.videoId ? { ...t, ...patch } : t)) });
        propagate(nextTrack.id, patch);
        if (upNext(get(), false).track?.id === nextTrack.id) prepare(found.videoId);
      })
      .catch(() => undefined)
      .finally(() => prefetching.delete(nextTrack.id));
  }

  function sendQueue(): void {
    if (!agentic) return;
    const { queue, index, repeat } = get();
    const after = repeat === 'off' && radioFollows() ? tail : [];
    void bridge.player.queue!({ ids: [...queue, ...after].map((t) => t.videoId ?? null), index, repeat, rev }).catch(() => undefined);
  }

  let readying = false;
  /** Busca el vídeo de las que vienen (15 con radio en el iPhone; 3 en escritorio/web mientras suena). */
  async function readyAhead(): Promise<void> {
    if (readying) return;
    if (!agentic && phaseOf(get()) !== 'playing') return;
    const aheadCount = agentic ? AHEAD : AHEAD_LIGHT;
    readying = true;
    try {
      const tried = new Set<string>();
      for (;;) {
        if (!agentic && phaseOf(get()) !== 'playing') break;
        const { queue, index } = get();
        const pending = queue.slice(index + 1, index + 1 + aheadCount).find((t) => !t.videoId && !tried.has(t.id) && !prefetching.has(t.id));
        if (!pending) break;
        tried.add(pending.id);
        prefetching.add(pending.id);
        const found = await resolveOnYouTube(bridge, pending.artist, pending.title, undefined, {}, pending.durationSec)
          .catch(() => null)
          .finally(() => prefetching.delete(pending.id));
        if (!found?.videoId) continue;
        const patch: Partial<Track> = { videoId: found.videoId, kind: found.kind, thumbnail: pending.thumbnail ?? found.thumbnail, durationSec: pending.durationSec ?? found.durationSec };
        set({ queue: get().queue.map((t) => (t.id === pending.id && !t.videoId ? { ...t, ...patch } : t)) });
        propagate(pending.id, patch);
        if (upNext(get(), false).track?.id === pending.id) void bridge.player.prepare?.(found.videoId).catch(() => undefined);
      }
      if (!agentic) return;
      const last = get().queue.at(-1);
      if (!last?.videoId || last.videoId === tailFor || !radioFollows()) return;
      const radio = await bridge.ytm.radio(last.videoId, 20).catch(() => []);
      if (get().queue.at(-1)?.videoId !== last.videoId) return;
      const known = new Set(get().queue.map((t) => t.videoId));
      tail = radio.filter((t) => t.videoId && !known.has(t.videoId)).map((t) => ({ ...t, origin: 'ytm-radio' as const, note: `Radio de “${last.title}”` }));
      tailFor = last.videoId;
      sendQueue();
    } finally {
      readying = false;
    }
  }

  /** El teléfono pasó solo a otra canción: la interfaz se pone al día sin cargar nada. */
  function followTo(index: number, videoId: string): boolean {
    let { queue } = get();
    const at = (list: Track[]) => (list[index]?.videoId === videoId ? index : list.findIndex((t, i) => i > get().index && t.videoId === videoId));
    let target = at(queue);
    if (target < 0 && tail.length) {
      queue = [...queue, ...tail];
      target = at(queue);
      if (target >= 0) tail = [];
    }
    if (target < 0) return false;
    ++loadToken;
    settled = null;
    clearEarlyEnd();
    recoveredFor = null;
    recordedFor = null;
    consecutiveErrors = 0;
    resumeAt = 0;
    const passed = new Set(queue.slice(0, target + 1).map((t) => t.id));
    const track = queue[target];
    set({ queue, index: target, mine: get().mine.filter((id) => !passed.has(id)), resolving: false, wants: true, state: { ...get().state, videoId, status: 'loading', position: 0, duration: track.durationSec ?? 0, error: undefined, hasVideo: undefined } });
    document.title = `${track.title} · ${track.artist} — Atlas Sónico`;
    void readyAhead();
    return true;
  }

  /** Al volver a mirar el teléfono: por dónde va y qué sonó mientras tanto. */
  async function catchUp(first = false): Promise<void> {
    const s = await bridge.player.sync?.().catch(() => null);
    if (!s) return;
    // Si la interfaz empezó de cero, la lista de la página es la que vale.
    if (first) rev = s.rev;
    const { videoId } = s.state;
    const all = [...get().queue, ...tail];
    if (videoId && s.rev === rev && get().current()?.videoId !== videoId) followTo(s.index, videoId);
    for (const { videoId: id, at } of s.heard) {
      const track = all.find((t) => t.videoId === id);
      if (track) useLibrary.getState().addHistory(track, at);
      if (id === videoId && track && get().current()?.id === track.id) recordedFor = track.id;
    }
    if (videoId && get().current()?.videoId === videoId) {
      const playing = s.state.status === 'playing' || s.state.status === 'buffering';
      settled = playing ? 'playing' : settled;
      set({ state: s.state, wants: playing });
    }
  }

  async function loadCurrent(autoplay = true, options: { manual?: boolean; start?: number } = {}): Promise<void> {
    const token = ++loadToken;
    rev++;
    deferredEnd = null;
    resumeAt = embedded() ? options.start ?? 0 : 0;
    sendQueue();
    const track = get().current();
    settled = null;
    clearEarlyEnd();
    recoveredFor = null;
    const autoplayNow = autoplay && !inBackground() && Boolean(track);
    if (autoplayNow) claimPlayer();
    else releaseAudio('player');
    // Desde ya se habla de esta canción, no de la anterior (y una búsqueda que aún no vuelve ya no cuenta).
    set({ resolving: false, wants: autoplayNow, state: { ...get().state, videoId: track?.videoId ?? null, status: track ? 'loading' : 'idle', position: resumeAt, duration: 0, isAd: false, error: undefined, verifying: undefined, hasVideo: undefined } });
    if (!track) {
      await bridge.player.stop();
      return;
    }
    if (options.manual) {
      manualSelection++;
      consecutiveErrors = 0;
      failedVersions.delete(track.id);
    }
    if (!options.start) recordedFor = null;
    let videoId = track.videoId;
    if (!videoId) {
      set({ resolving: true });
      // Mientras se busca, la anterior no sigue sonando bajo el nombre de la nueva.
      void bridge.player.pause();
      try {
        const found = await resolveOnYouTube(bridge, track.artist, track.title, undefined, {}, track.durationSec);
        if (token !== loadToken) return;
        if (!found?.videoId) {
          if (!hasAccounts) {
            skipMissing(track, `No encontré “${track.title}” en YouTube Music.`);
            return;
          }
          throw new Error(`No encontré “${track.title}” en YouTube Music.`);
        }
        videoId = found.videoId;
        const patch: Partial<Track> = { videoId, unheard: undefined, kind: found.kind, thumbnail: track.thumbnail ?? found.thumbnail, durationSec: track.durationSec ?? found.durationSec };
        set({ queue: get().queue.map((t, i) => (i === get().index ? { ...t, ...patch } : t)) });
        propagate(track.id, patch);
      } catch (error) {
        if (token !== loadToken) return;
        if (!hasAccounts) {
          skipMissing(track, `No pude buscar “${track.title}” en YouTube Music.`);
          return;
        }
        useUi.getState().toast(errorMessage(error), 'error');
        set({ resolving: false });
        if (get().wants && ++consecutiveErrors < 5) void advance(true, true);
        else giveUp();
        return;
      } finally {
        if (token === loadToken) set({ resolving: false });
      }
    }
    document.title = `${track.title} · ${track.artist} — Atlas Sónico`;
    set({ state: { ...get().state, videoId } });
    // Pudiste pausar mientras se buscaba.
    try {
      if (inBackground()) set({ wants: false });
      await bridge.player.load(videoId, { autoplay: get().wants, kind: get().current()?.kind, ...(options.start ? { start: options.start } : {}) });
    } catch (error) {
      if (token !== loadToken) return;
      if (inBackground() || backgrounded) {
        set({ wants: false, state: { ...get().state, status: 'error', error: errorMessage(error) } });
        return;
      }
      // El transporte también puede fallar antes de emitir un estado (p. ej. Electron al recargar).
      if (recoveredFor !== `${track.id}:${videoId}`) {
        const message = errorMessage(error);
        set({ state: { ...get().state, status: 'error', error: message } });
        recoveredFor = `${track.id}:${videoId}`;
        void recover(get().current() ?? track, message);
      }
      return;
    }
    if (token !== loadToken) return;
    prefetchNext();
    void readyAhead();
  }

  function pauseForFocus(): void {
    const s = get();
    if (!s.wants && s.state.status !== 'playing' && s.state.status !== 'buffering') return;
    // La pausa aún no ocurrió: un «playing» que venga en camino no es una reanudación. Se confirma al llegar «paused».
    settled = null;
    set({ wants: false });
    if (!s.resolving) void bridge.player.pause();
  }

  function claimPlayer(): void {
    claimAudio('player', pauseForFocus);
  }

  /** Nada de esto suena: que se vea detenido, no «cargando» para siempre. */
  function giveUp(): void {
    releaseAudio('player');
    set({ resolving: false, wants: false, state: { ...get().state, status: 'idle' } });
    void bridge.player.stop().catch(() => undefined);
  }

  /** Pasa a esa posición. Lo que añadiste tú y quedaría atrás sin sonar se queda como lo siguiente. */
  function goTo(target: number): void {
    const { queue, index, mine } = get();
    const track = queue[target];
    if (!track) return;
    const skipped = queue.filter((t, i) => i > index && i < target && mine.includes(t.id));
    const rest = skipped.length ? queue.filter((t) => !skipped.includes(t)) : queue;
    const at = rest.indexOf(track);
    set({
      queue: skipped.length ? [...rest.slice(0, at + 1), ...skipped, ...rest.slice(at + 1)] : queue,
      index: at,
      mine: mine.filter((id) => id !== track.id),
    });
  }

  /** Lo que añadiste tú y todavía no suena. */
  const mineAhead = (): Track[] => get().queue.filter((t, i) => i > get().index && get().mine.includes(t.id));

  /**
   * En la web no se puede abrir una pestaña sin un clic (el navegador la bloquea):
   * el aviso ofrece el botón y la cola sigue con la siguiente.
   */
  function skipMissing(track: Track, message: string): void {
    set({ resolving: false });
    const { index, queue } = get();
    const goOn = get().wants && index + 1 < queue.length && ++consecutiveErrors < 5;
    useUi.getState().toast(goOn ? `${message} Paso a la siguiente.` : message, 'info', {
      duration: 9000,
      action: { label: 'Abrir fuera', run: () => void bridge.system.openExternal(trackUrl(track)) },
    });
    if (goOn) void advance(true, true);
    else giveUp();
  }

  /** Un vídeo no se puede reproducir: primero otra versión de la MISMA canción; si no hay, la siguiente. */
  async function recover(track: Track, reason?: string): Promise<void> {
    const token = loadToken;
    const failed = failedVersions.get(track.id) ?? new Set<string>();
    if (track.videoId) failed.add(track.videoId);
    failedVersions.set(track.id, failed);
    const why = reason ? ` (${reason.replace(/\.$/, '')})` : '';
    if (failed.size <= 2) {
      const alternative = await resolveOnYouTube(bridge, track.artist, track.title, failed, {}, track.durationSec).catch(() => null);
      if (token !== loadToken || get().current()?.id !== track.id) return;
      if (inBackground() || backgrounded) {
        set({ wants: false });
        return;
      }
      if (alternative?.videoId) {
        useUi.getState().toast(`“${track.title}” no se pudo reproducir${why}. Pruebo otra versión.`, 'info');
        const patch: Partial<Track> = { videoId: alternative.videoId, kind: alternative.kind };
        set({ queue: get().queue.map((t, i) => (i === get().index ? { ...t, ...patch } : t)) });
        propagate(track.id, patch);
        void loadCurrent(get().wants);
        return;
      }
    }
    useUi.getState().toast(`No se pudo reproducir “${track.title}”${why}. Paso a la siguiente.`, 'error');
    if (get().wants && ++consecutiveErrors < 5) setTimeout(() => token === loadToken && get().wants && void advance(true, true), 900);
    else giveUp();
  }

  async function advance(auto = false, fromError = false, autoplay = true): Promise<void> {
    if (auto && (inBackground() || backgrounded)) {
      if (fromError) set({ wants: false });
      else deferEnd();
      return;
    }
    // Repetir una: solo si terminó bien (si falla, se pasa a otra).
    const again = auto && !fromError && get().state.status !== 'error' && consecutiveErrors === 0;
    const next = upNext(get(), radioFollows(), !again);
    if (next.track) {
      if (next.why === 'repeat-all') set({ index: 0 });
      else if (next.why !== 'repeat-one') goTo(get().index + 1);
      void loadCurrent(autoplay, { manual: !auto });
      return;
    }
    const last = get().current();
    if (next.why === 'radio' && last?.videoId) {
      const token = loadToken;
      try {
        const radio = await bridge.ytm.radio(last.videoId, 20);
        if (token !== loadToken) return;
        if (auto && (inBackground() || backgrounded)) {
          deferEnd();
          return;
        }
        // Mientras llegaba la radio, pudiste añadir canciones o cambiar la repetición.
        const latest = upNext(get(), radioFollows(), !again);
        if (latest.track) return advance(auto, fromError, autoplay);
        if (latest.why !== 'radio') return;
        const currentQueue = get().queue;
        const known = new Set(currentQueue.map((t) => t.videoId));
        const fresh = radio.filter((t) => !known.has(t.videoId)).map((t) => ({ ...t, origin: 'ytm-radio' as const, note: `Radio de “${last.title}”` }));
        if (fresh.length) {
          set({ queue: [...currentQueue, ...fresh], index: get().index + 1 });
          useUi.getState().toast('La lista terminó: sigo con la radio de YouTube Music', 'info');
          void loadCurrent(autoplay);
          return;
        }
      } catch {
        // sin radio: nos detenemos
        if (token !== loadToken) return;
      }
    }
    if (!auto) useUi.getState().toast('No hay más canciones en la cola', 'info');
    else if (fromError) giveUp();
  }

  return {
    queue: [],
    index: -1,
    mine: [],
    label: '',
    shuffle: false,
    repeat: 'off',
    state: IDLE,
    resolving: false,
    wants: false,

    init: () => {
      backgrounded = inBackground();
      const { volume, muted } = useSettings.getState();
      // Lo que sonaba antes de recargar o cerrar. Si el reproductor sigue con ella, se retoma en marcha.
      const saved = get().queue.length ? null : readSaved();
      if (saved) {
        // Si Safari descartó la pestaña después del fin de una pista, se abre
        // con la siguiente lista para tocar Reproducir, sin arrancarla sola.
        const finished = embedded() && saved.finished;
        if (finished) {
          saved.mine ??= [];
          const next = upNext(saved, false);
          if (next.why === 'repeat-all') saved.index = 0;
          else if (next.track && next.why !== 'repeat-one') saved.index++;
          saved.mine = saved.mine.filter((id) => id !== saved.queue[saved.index].id);
          saved.at = 0;
        }
        const track = saved.queue[saved.index];
        tail = saved.tail ?? [];
        resumeAt = saved.at && (!track.durationSec || saved.at < track.durationSec - (embedded() ? 0 : 15)) ? saved.at : 0;
        if (saved.at >= 30) recordedFor = track.id;
        settled = 'paused';
        set({ queue: saved.queue, index: saved.index, mine: saved.mine ?? [], label: saved.label ?? '', shuffle: Boolean(saved.shuffle), repeat: saved.repeat ?? 'off', wants: false, state: { ...IDLE, volume, muted, videoId: track.videoId ?? null, position: resumeAt, duration: track.durationSec ?? 0 } });
      } else if (!get().queue.length) {
        // Nada elegido: que tampoco suene algo que ya no se ve en ninguna parte.
        void bridge.player.stop();
      }
      void bridge.player.setVolume(volume);
      void bridge.player.setMuted(muted);
      const offState = bridge.player.onState((state) => {
        const current = get().current();
        if (!current || get().resolving || !state.videoId || state.videoId !== current.videoId) {
          // Tras recargar suena otra cosa que la que se ve: manda lo que se ve.
          if (current && state.videoId && state.status === 'playing' && phaseOf(get()) === 'idle' && !get().resolving) void bridge.player.stop();
          // Habla de otra canción (la anterior, casi siempre): de ahí solo vale el volumen.
          if (state.volume !== get().state.volume || state.muted !== get().state.muted) set({ state: { ...get().state, volume: state.volume, muted: state.muted } });
          return;
        }
        const wasPlaying = phaseOf(get()) === 'playing';
        let { wants } = get();
        if (state.status === 'playing' && !state.isAd) {
          if (embedded()) resumeAt = 0;
          consecutiveErrors = 0;
          clearEarlyEnd();
          // Reanudada desde fuera: toma el turno, o seguiría sonando lo que la había callado.
          if (!wants && settled === 'paused') {
            wants = true;
            claimPlayer();
          }
          if (wants) settled = 'playing';
        } else if (state.status === 'paused') {
          if (wants && settled === 'playing') wants = false;
          else if (wants && settled === null && embedded()) {
            wants = false;
            // El vídeo queda a la vista: el primer toque tiene que ser sobre él.
            if (!inBackground() && !backgrounded) {
              if (state.needsTap) useUi.getState().setPanel('now');
              else useUi.getState().toast('El navegador bloqueó el inicio automático. Pulsa reproducir para volver a intentarlo.', 'info');
            }
          }
          if (!wants) settled = 'paused';
        }
        if (embedded() && resumeAt && !state.position && (state.status === 'loading' || state.status === 'paused')) state = { ...state, position: resumeAt };
        set({ state, wants });
        if (!agentic && !wasPlaying && phaseOf(get()) === 'playing') void readyAhead();
        if (state.status === 'ended' && earlyEnd) {
          clearEarlyEnd();
          void advance(true);
          return;
        }
        // Cuenta como escuchada a los 30 s (o a la mitad si es corta).
        if (recordedFor !== current.id && !state.isAd && (state.position >= 30 || (state.duration > 0 && state.position >= state.duration * 0.5))) {
          recordedFor = current.id;
          useLibrary.getState().addHistory(current);
        }
        if (state.verifying && !verifyNotified) {
          verifyNotified = true;
          useUi.getState().toast('YouTube pide comprobar que eres una persona. Resuélvelo en la ventana que se abrió y la canción seguirá sola.', 'info', { duration: 15_000 });
        }
        if (!state.verifying) verifyNotified = false;
        if (state.status === 'error' && recoveredFor !== `${current.id}:${state.videoId}`) {
          if (inBackground() || backgrounded) {
            set({ wants: false });
            return;
          }
          recoveredFor = `${current.id}:${state.videoId}`;
          void recover(current, state.error);
        }
      });
      const offAdvance = bridge.player.onAdvance?.((event) => {
        if (event.rev === rev) followTo(event.index, event.videoId);
      });
      const onVisible = () => {
        if (document.visibilityState === 'visible') void catchUp();
      };
      if (agentic) {
        void catchUp(true);
        document.addEventListener('visibilitychange', onVisible);
      }
      const offCommand = bridge.player.onCommand((command) => {
        if (command === 'ended') {
          if (settled === null && get().state.status !== 'ended') {
            const token = loadToken;
            clearEarlyEnd();
            earlyEnd = true;
            // Si el iframe nunca envía «ended» en su estado, evitamos dejar earlyEnd colgado para siempre.
            earlyEndTimer = setTimeout(() => {
              if (token === loadToken) clearEarlyEnd();
            }, EARLY_END_MS);
          } else {
            clearEarlyEnd();
            void advance(true);
          }
        }
        if (command === 'next') void get().next();
        if (command === 'previous') get().previous();
        if (command === 'toggle') get().toggle();
      });
      // Si cambia lo que sigue (lo mueves, añades, barajas), se prepara lo nuevo.
      let ahead: string | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const offQueue = usePlayer.subscribe((s, before) => {
        if (s.queue === before.queue && s.index === before.index && s.repeat === before.repeat) return;
        if (s.queue.at(-1)?.videoId !== tailFor) tail = s.queue.at(-1)?.videoId === before.queue.at(-1)?.videoId ? tail : [];
        sendQueue();
        if (s.queue !== before.queue && phaseOf(s) === 'playing') void readyAhead();
      });
      const offNext = usePlayer.subscribe((s) => {
        const id = upNext(s, false).track?.id;
        if (id === ahead) return;
        ahead = id;
        clearTimeout(timer);
        if (id && phaseOf(s) === 'playing') timer = setTimeout(prefetchNext, 600);
      });
      let kept = readSaved()?.at ?? 0;
      let saving: ReturnType<typeof setTimeout> | undefined;
      const saveNow = () => {
        clearTimeout(saving);
        saving = undefined;
        kept = get().state.position;
        save(get());
      };
      const offSave = usePlayer.subscribe((s, before) => {
        const changed = s.queue !== before.queue || s.index !== before.index || s.mine !== before.mine || s.repeat !== before.repeat || s.shuffle !== before.shuffle;
        const statusChanged = embedded() && s.state.status !== before.state.status;
        if (changed || statusChanged || Math.abs(s.state.position - kept) >= 5) {
          if (inBackground() || backgrounded) saveNow();
          else saving ??= setTimeout(saveNow, 400);
        }
      });
      const hideEmbedded = () => {
        backgrounded = true;
        // Si todavía no había sonado, puede quedar preparada, pero no debe
        // empezar automáticamente mientras la página está fuera de vista.
        if (get().wants && settled === null) {
          set({ wants: false });
          void bridge.player.pause().catch(() => undefined);
        }
        saveNow();
      };
      const showEmbedded = () => {
        if (inBackground()) return;
        backgrounded = false;
        if (deferredEnd === loadToken) {
          deferredEnd = null;
          void advance(true, false, false);
        }
        saveNow();
      };
      const visibility = () => inBackground() ? hideEmbedded() : showEmbedded();
      const pagehide = () => embedded() ? hideEmbedded() : saveNow();
      if (typeof window !== 'undefined') {
        window.addEventListener?.('pagehide', pagehide);
        if (embedded()) window.addEventListener?.('pageshow', showEmbedded);
      }
      if (embedded()) document.addEventListener?.('visibilitychange', visibility);
      return () => {
        if (saving) saveNow();
        if (typeof window !== 'undefined') {
          window.removeEventListener?.('pagehide', pagehide);
          window.removeEventListener?.('pageshow', showEmbedded);
        }
        if (embedded()) document.removeEventListener?.('visibilitychange', visibility);
        offSave();
        offState();
        offCommand();
        offAdvance?.();
        offQueue();
        if (agentic) document.removeEventListener('visibilitychange', onVisible);
        offNext();
        clearTimeout(timer);
        clearEarlyEnd();
      };
    },

    current: () => nowOf(get()),

    playList: (tracks, start = 0, label = '', at = 0) => {
      if (tracks.length === 0) return;
      unshuffled = null;
      consecutiveErrors = 0;
      recoveredFor = null;
      const own = mineAhead();
      let queue = [...tracks];
      let index = Math.max(0, Math.min(start, tracks.length - 1));
      if (get().shuffle) {
        unshuffled = queue;
        const first = queue[index];
        queue = [first, ...shuffleList(queue.filter((_, i) => i !== index))];
        index = 0;
      }
      // Lo que añadiste a mano sigue siendo lo próximo, vengas de la lista que vengas.
      const kept = own.filter((t) => t.id !== queue[index].id);
      if (kept.length) {
        const ids = new Set(kept.map((t) => t.id));
        const before = queue.slice(0, index).filter((t) => !ids.has(t.id));
        queue = [...before, queue[index], ...kept, ...queue.slice(index + 1).filter((t) => !ids.has(t.id))];
        index = before.length;
      }
      set({ queue, index, label, mine: kept.map((t) => t.id) });
      void loadCurrent(true, { manual: true, ...(at ? { start: at } : {}) });
    },

    playTrack: (track, context, label) => {
      const current = get().current();
      if (current?.id === track.id) {
        // Sin contexto es «Reproducir ahora»: si ya suena (o está cargando), no se pausa.
        const busy = ['finding', 'loading', 'playing'].includes(phaseOf(get()));
        if (context?.length || !busy) get().toggle();
        return;
      }
      if (context?.length) {
        const start = context.findIndex((t) => t.id === track.id);
        get().playList(context, Math.max(0, start), label);
        return;
      }
      const queue = [...get().queue];
      const existing = queue.findIndex((t) => t.id === track.id);
      if (existing >= 0) {
        goTo(existing);
      } else {
        queue.splice(get().index + 1, 0, track);
        set({ queue, index: get().index + 1 });
      }
      void loadCurrent(true, { manual: true });
    },

    patchTracks: (patches) => set({ queue: get().queue.map((t) => (patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t)) }),

    enqueue: (tracks, position = 'end') => {
      const { queue, index, mine } = get();
      if (!tracks.length) return;
      const own = new Set(mineAhead().map((t) => t.id));
      const adding = tracks.filter((t, i) => (position === 'next' || !own.has(t.id)) && tracks.findIndex((o) => o.id === t.id) === i);
      if (!adding.length) {
        useUi.getState().toast(tracks.length === 1 ? `“${tracks[0].title}” ya estaba en la cola` : 'Esas canciones ya estaban en la cola', 'info');
        return;
      }
      // Si ya venía en la lista, se adelanta: no suena dos veces.
      const ids = new Set(adding.map((t) => t.id));
      const ahead = queue.slice(index + 1).filter((t) => !ids.has(t.id));
      const at = position === 'next' ? 0 : ahead.reduce((last, t, i) => (own.has(t.id) ? i + 1 : last), 0);
      const nextQueue = [...queue.slice(0, index + 1), ...ahead.slice(0, at), ...adding, ...ahead.slice(at)];
      set({ queue: nextQueue, mine: [...mine.filter((id) => !ids.has(id)), ...ids] });
      if (index < 0) {
        goTo(0);
        void loadCurrent(true, { manual: true });
      }
      const after = at > 0 ? ahead[at - 1] : null;
      const when = after ? `después de “${after.title}”` : 'a continuación';
      useUi.getState().toast(adding.length === 1 ? `“${adding[0].title}” sonará ${when}` : `${adding.length} canciones sonarán ${when}`, 'success');
    },

    removeAt: (i) => {
      const { queue, index } = get();
      if (i < 0 || i >= queue.length || i === index) return;
      manualSelection++;
      const removed = queue[i];
      if (unshuffled) unshuffled = unshuffled.filter((t) => t.id !== removed.id);
      set({ queue: queue.filter((_, k) => k !== i), index: i < index ? index - 1 : index, mine: i > index ? get().mine.filter((id) => id !== removed.id) : get().mine });
    },

    move: (from, to) => {
      const currentQueue = get().queue;
      if (from === to || from < 0 || from >= currentQueue.length || to < 0 || to >= currentQueue.length) return;
      manualSelection++;
      const queue = [...currentQueue];
      const target = currentQueue[to];
      const [item] = queue.splice(from, 1);
      queue.splice(to, 0, item);
      if (unshuffled) {
        const nextUnshuffled = unshuffled.filter((t) => t.id !== item.id);
        const targetIdx = nextUnshuffled.findIndex((t) => t.id === target.id);
        if (targetIdx >= 0) nextUnshuffled.splice(from < to ? targetIdx + 1 : targetIdx, 0, item);
        else nextUnshuffled.push(item);
        unshuffled = nextUnshuffled;
      }
      const { index, mine } = get();
      const currentTrack = get().current();
      // Al arrastrarla entre las tuyas pasa a ser tuya; al soltarla en la lista, deja de serlo.
      const others = mine.filter((id) => id !== item.id);
      set({ queue, index: currentTrack ? queue.indexOf(currentTrack) : index, mine: to > index && mine.includes(target.id) ? [...others, item.id] : others });
    },

    clearUpcoming: () => {
      manualSelection++;
      const kept = get().queue.slice(0, get().index + 1);
      if (unshuffled) {
        const ids = new Set(kept.map((t) => t.id));
        unshuffled = unshuffled.filter((t) => ids.has(t.id));
      }
      set({ queue: kept, mine: [] });
    },

    setUpcoming: (tracks) => {
      const kept = get().queue.slice(0, get().index + 1);
      const own = mineAhead();
      const ids = new Set(own.map((t) => t.id));
      const existing = new Map(get().queue.slice(get().index + 1).map((t) => [t.id, t]));
      const rest = tracks.filter((t) => !ids.has(t.id)).map((t) => {
        const old = existing.get(t.id);
        if (!old?.videoId || (t.videoId && t.videoId !== old.videoId)) return t;
        return { ...t, videoId: old.videoId, kind: t.kind ?? old.kind, thumbnail: t.thumbnail ?? old.thumbnail, durationSec: t.durationSec ?? old.durationSec };
      });
      if (unshuffled) unshuffled = [...kept, ...rest];
      set({ queue: [...kept, ...own, ...(unshuffled ? shuffleList(rest) : rest)] });
    },

    cueAt: (index) => {
      if (index === get().index || !get().queue[index]) return;
      goTo(index);
      void loadCurrent(false, { manual: true });
    },

    jumpTo: (i) => {
      if (i < 0 || i >= get().queue.length) return;
      if (i === get().index) {
        // La que ya suena no vuelve a empezar.
        if (phaseOf(get()) === 'idle' || phaseOf(get()) === 'paused') get().toggle();
        return;
      }
      goTo(i);
      void loadCurrent(true, { manual: true });
    },

    toggle: () => {
      if (inBackground() && !get().wants) return;
      if (!get().current()) {
        const results = useExplore.getState().results;
        if (results.length) get().playList(results, 0, useExplore.getState().note?.title ?? 'Exploración');
        return;
      }
      const phase = phaseOf(get());
      if (phase === 'idle') {
        void loadCurrent(true, { manual: true, start: resumeAt });
        return;
      }
      const wants = phase === 'paused';
      if (wants) {
        settled = null;
        claimPlayer();
      } else {
        releaseAudio('player');
      }
      set({ wants });
      // Mientras se busca en YouTube Music no hay nada que pausar: se respeta al cargarla.
      if (get().resolving) return;
      void (wants ? bridge.player.play() : bridge.player.pause());
    },

    next: (auto = false) => advance(auto),

    previous: () => {
      const { index, state } = get();
      if (state.position > 4 || index <= 0) {
        get().seek(0);
        return;
      }
      goTo(index - 1);
      void loadCurrent(true, { manual: true });
    },

    seek: (seconds) => {
      if (embedded()) {
        resumeAt = 0;
        const { state } = get();
        set({ state: { ...state, position: Math.max(0, Math.min(state.duration || seconds, seconds)) } });
      }
      void bridge.player.seek(seconds);
    },

    setVolume: (volume) => {
      useSettings.getState().set({ volume, muted: volume === 0 ? true : false });
      void bridge.player.setVolume(volume);
      void bridge.player.setMuted(volume === 0);
    },

    toggleMute: () => {
      const muted = !useSettings.getState().muted;
      useSettings.getState().set({ muted });
      void bridge.player.setMuted(muted);
    },

    toggleShuffle: () => {
      const { shuffle, queue, index } = get();
      const own = mineAhead();
      const ids = new Set(own.map((t) => t.id));
      if (!shuffle) {
        unshuffled = queue;
        const upcoming = shuffleList(queue.slice(index + 1).filter((t) => !ids.has(t.id)));
        set({ shuffle: true, queue: [...queue.slice(0, index + 1), ...own, ...upcoming] });
      } else {
        const base = unshuffled ?? queue;
        const order = new Map(base.map((track, i) => [track.id, i]));
        // Se conserva el historial real y la información actual (vídeo resuelto, versión recuperada).
        const upcoming = queue.slice(index + 1).filter((t) => !ids.has(t.id));
        upcoming.sort((a, b) => (order.get(a.id) ?? base.length) - (order.get(b.id) ?? base.length));
        set({ shuffle: false, queue: [...queue.slice(0, index + 1), ...own, ...upcoming] });
        unshuffled = null;
      }
    },

    cycleRepeat: () => set({ repeat: get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off' }),

    startRadio: async (track) => {
      const ui = useUi.getState();
      if (!hasAccounts) {
        ui.toast('La radio usa tu YouTube Music: disponible en la app de escritorio.', 'info');
        return;
      }
      const selection = ++manualSelection;
      const toastId = ui.toast(`Armando radio de “${track.title}”…`, 'loading');
      try {
        let seed = track;
        if (!seed.videoId) {
          const found = await resolveOnYouTube(bridge, track.artist, track.title, undefined, {}, track.durationSec);
          if (selection !== manualSelection) return ui.dismissToast(toastId);
          if (!found?.videoId) throw new Error('No encontré la canción en YouTube Music.');
          seed = { ...track, videoId: found.videoId };
        }
        const radio = await bridge.ytm.radio(seed.videoId!, 30);
        if (selection !== manualSelection) return ui.dismissToast(toastId);
        const tracks = [seed, ...radio.map((t) => ({ ...t, origin: 'ytm-radio' as const, note: `Radio de “${seed.title}”` }))];
        useExplore.getState().showTracks(tracks, `Radio · ${seed.artist} — ${seed.title}`);
        get().playList(tracks, 0, `Radio de ${seed.title}`);
        ui.updateToast(toastId, `Radio lista: ${radio.length} canciones parecidas`, 'success');
      } catch (error) {
        if (selection !== manualSelection) return ui.dismissToast(toastId);
        ui.updateToast(toastId, errorMessage(error), 'error');
      }
    },
  };
});

// Al editar el código, recargar entera: dos copias de este módulo mandarían a la vez sobre el mismo reproductor.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
