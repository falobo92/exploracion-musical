import { create } from 'zustand';
import type { PlayerState, Track } from '@shared/types';
import { shuffle as shuffleList } from '@shared/text';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { resolveOnYouTube } from '@/lib/discovery';
import { trackUrl } from '@/lib/export';
import { useLibrary } from './library';
import { useSettings } from './settings';
import { useExplore } from './explore';
import { useUi } from './ui';

export type RepeatMode = 'off' | 'all' | 'one';

interface PlayerStore {
  queue: Track[];
  index: number;
  label: string;
  shuffle: boolean;
  repeat: RepeatMode;
  state: PlayerState;
  resolving: boolean;
  init(): () => void;
  current(): Track | null;
  playList(tracks: Track[], start?: number, label?: string): void;
  playTrack(track: Track, context?: Track[], label?: string): void;
  enqueue(tracks: Track[], position?: 'next' | 'end'): void;
  removeAt(index: number): void;
  move(from: number, to: number): void;
  clearUpcoming(): void;
  jumpTo(index: number): void;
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
/** Pistas para las que ya se probó otra versión (id de pista → vídeos que fallaron). */
const failedVersions = new Map<string, Set<string>>();
let recoveredFor: string | null = null;

/** Copia el videoId resuelto a todos los lugares donde vive la pista. */
function propagate(id: string, patch: Partial<Track>) {
  useExplore.getState().patchTrack(id, patch);
  useLibrary.getState().patchTrack(id, patch);
}

export const usePlayer = create<PlayerStore>((set, get) => {
  async function loadCurrent(autoplay = true): Promise<void> {
    const token = ++loadToken;
    const track = get().current();
    if (!track) {
      await bridge.player.stop();
      return;
    }
    recordedFor = null;
    let videoId = track.videoId;
    if (!videoId) {
      if (!isDesktop) {
        useUi.getState().toast('Esta pista se abre en YouTube Music (modo navegador).', 'info');
        void bridge.system.openExternal(trackUrl(track));
        return;
      }
      set({ resolving: true });
      try {
        const found = await resolveOnYouTube(bridge, track.artist, track.title);
        if (token !== loadToken) return;
        if (!found?.videoId) throw new Error(`No encontré “${track.title}” en YouTube Music.`);
        videoId = found.videoId;
        const patch: Partial<Track> = { videoId, kind: found.kind, thumbnail: track.thumbnail ?? found.thumbnail, durationSec: track.durationSec ?? found.durationSec };
        set({ queue: get().queue.map((t, i) => (i === get().index ? { ...t, ...patch } : t)) });
        propagate(track.id, patch);
      } catch (error) {
        if (token !== loadToken) return;
        useUi.getState().toast(errorMessage(error), 'error');
        set({ resolving: false });
        if (++consecutiveErrors < 5) void get().next(true);
        return;
      } finally {
        if (token === loadToken) set({ resolving: false });
      }
    }
    document.title = `${track.title} · ${track.artist} — Atlas Sónico`;
    await bridge.player.load(videoId, { autoplay, kind: track.kind }).catch((error) => {
      useUi.getState().toast(errorMessage(error), 'error');
    });
  }

  /** Un vídeo no se puede reproducir: primero otra versión de la MISMA canción; si no hay, la siguiente. */
  async function recover(track: Track, reason?: string): Promise<void> {
    const token = loadToken;
    const failed = failedVersions.get(track.id) ?? new Set<string>();
    if (track.videoId) failed.add(track.videoId);
    failedVersions.set(track.id, failed);
    const why = reason ? ` (${reason.replace(/\.$/, '')})` : '';
    if (isDesktop && failed.size <= 2) {
      const alternative = await resolveOnYouTube(bridge, track.artist, track.title, failed).catch(() => null);
      if (token !== loadToken || get().current()?.id !== track.id) return;
      if (alternative?.videoId) {
        useUi.getState().toast(`“${track.title}” no se pudo reproducir${why}. Pruebo otra versión.`, 'info');
        const patch: Partial<Track> = { videoId: alternative.videoId, kind: alternative.kind };
        set({ queue: get().queue.map((t, i) => (i === get().index ? { ...t, ...patch } : t)) });
        propagate(track.id, patch);
        void loadCurrent(get().state.status !== 'paused');
        return;
      }
    }
    useUi.getState().toast(`No se pudo reproducir “${track.title}”${why}. Paso a la siguiente.`, 'error');
    if (++consecutiveErrors < 5) setTimeout(() => token === loadToken && void get().next(true), 900);
  }

  return {
    queue: [],
    index: -1,
    label: '',
    shuffle: false,
    repeat: 'off',
    state: IDLE,
    resolving: false,

    init: () => {
      const { volume, muted } = useSettings.getState();
      void bridge.player.setVolume(volume);
      void bridge.player.setMuted(muted);
      const offState = bridge.player.onState((state) => {
        const current = get().current();
        set({ state });
        if (!current || state.videoId !== current.videoId) return;
        if (state.status === 'playing') consecutiveErrors = 0;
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
          recoveredFor = `${current.id}:${state.videoId}`;
          void recover(current, state.error);
        }
      });
      const offCommand = bridge.player.onCommand((command) => {
        if (command === 'ended') void get().next(true);
        if (command === 'next') void get().next();
        if (command === 'previous') get().previous();
        if (command === 'toggle') get().toggle();
      });
      return () => {
        offState();
        offCommand();
      };
    },

    current: () => get().queue[get().index] ?? null,

    playList: (tracks, start = 0, label = '') => {
      if (tracks.length === 0) return;
      unshuffled = null;
      consecutiveErrors = 0;
      let queue = [...tracks];
      let index = Math.max(0, Math.min(start, tracks.length - 1));
      if (get().shuffle) {
        unshuffled = queue;
        const first = queue[index];
        queue = [first, ...shuffleList(queue.filter((_, i) => i !== index))];
        index = 0;
      }
      set({ queue, index, label });
      void loadCurrent();
    },

    playTrack: (track, context, label) => {
      const current = get().current();
      if (current?.id === track.id) {
        get().toggle();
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
        set({ index: existing });
      } else {
        queue.splice(get().index + 1, 0, track);
        set({ queue, index: get().index + 1 });
      }
      void loadCurrent();
    },

    enqueue: (tracks, position = 'end') => {
      const queue = [...get().queue];
      const fresh = tracks.filter((t) => !queue.slice(get().index + 1).some((q) => q.id === t.id));
      if (position === 'next') queue.splice(get().index + 1, 0, ...fresh);
      else queue.push(...fresh);
      set({ queue });
      if (get().index < 0) {
        set({ index: 0 });
        void loadCurrent();
      }
      useUi.getState().toast(
        fresh.length === 1 ? `“${fresh[0].title}” ${position === 'next' ? 'sonará a continuación' : 'añadida a la cola'}` : `${fresh.length} canciones añadidas a la cola`,
        'success',
      );
    },

    removeAt: (i) => {
      const { queue, index } = get();
      if (i === index) return;
      set({ queue: queue.filter((_, k) => k !== i), index: i < index ? index - 1 : index });
    },

    move: (from, to) => {
      const queue = [...get().queue];
      const [item] = queue.splice(from, 1);
      queue.splice(to, 0, item);
      const currentId = get().current()?.id;
      set({ queue, index: queue.findIndex((t) => t.id === currentId) });
    },

    clearUpcoming: () => set({ queue: get().queue.slice(0, get().index + 1) }),

    jumpTo: (i) => {
      if (i < 0 || i >= get().queue.length) return;
      set({ index: i });
      void loadCurrent();
    },

    toggle: () => {
      const { state } = get();
      if (!get().current()) {
        const results = useExplore.getState().results;
        if (results.length) get().playList(results, 0, useExplore.getState().note?.title ?? 'Exploración');
        return;
      }
      if (state.status === 'playing' || state.status === 'buffering') void bridge.player.pause();
      else if (state.status === 'ended' || state.status === 'idle' || state.status === 'error') void loadCurrent();
      else void bridge.player.play();
    },

    next: async (auto = false) => {
      const { queue, index, repeat } = get();
      if (auto && repeat === 'one' && get().current()) {
        void loadCurrent();
        return;
      }
      if (index + 1 < queue.length) {
        set({ index: index + 1 });
        void loadCurrent();
        return;
      }
      if (repeat === 'all' && queue.length) {
        set({ index: 0 });
        void loadCurrent();
        return;
      }
      const last = get().current();
      if (auto && last?.videoId && isDesktop && useSettings.getState().continueWithRadio) {
        try {
          const radio = await bridge.ytm.radio(last.videoId, 20);
          const known = new Set(queue.map((t) => t.videoId));
          const fresh = radio.filter((t) => !known.has(t.videoId)).map((t) => ({ ...t, origin: 'ytm-radio' as const, note: `Radio de “${last.title}”` }));
          if (fresh.length) {
            set({ queue: [...get().queue, ...fresh], index: index + 1 });
            useUi.getState().toast('La cola terminó: sigo con la radio de YouTube Music', 'info');
            void loadCurrent();
            return;
          }
        } catch {
          // sin radio: nos detenemos
        }
      }
      if (!auto) useUi.getState().toast('No hay más canciones en la cola', 'info');
    },

    previous: () => {
      const { index, state } = get();
      if (state.position > 4 || index <= 0) {
        void bridge.player.seek(0);
        return;
      }
      set({ index: index - 1 });
      void loadCurrent();
    },

    seek: (seconds) => void bridge.player.seek(seconds),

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
      const current = get().current();
      if (!shuffle) {
        unshuffled = queue;
        const upcoming = shuffleList(queue.slice(index + 1));
        set({ shuffle: true, queue: [...queue.slice(0, index + 1), ...upcoming] });
      } else {
        const base = unshuffled ?? queue;
        const extras = queue.filter((t) => !base.some((b) => b.id === t.id));
        const restored = [...base, ...extras];
        set({ shuffle: false, queue: restored, index: current ? restored.findIndex((t) => t.id === current.id) : index });
        unshuffled = null;
      }
    },

    cycleRepeat: () => set({ repeat: get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off' }),

    startRadio: async (track) => {
      const ui = useUi.getState();
      if (!isDesktop) {
        ui.toast('La radio usa tu YouTube Music: disponible en la app de escritorio.', 'info');
        return;
      }
      const toastId = ui.toast(`Armando radio de “${track.title}”…`, 'loading');
      try {
        let seed = track;
        if (!seed.videoId) {
          const found = await resolveOnYouTube(bridge, track.artist, track.title);
          if (!found?.videoId) throw new Error('No encontré la canción en YouTube Music.');
          seed = { ...track, videoId: found.videoId };
        }
        const radio = await bridge.ytm.radio(seed.videoId!, 30);
        const tracks = [seed, ...radio.map((t) => ({ ...t, origin: 'ytm-radio' as const, note: `Radio de “${seed.title}”` }))];
        useExplore.getState().showTracks(tracks, `Radio · ${seed.artist} — ${seed.title}`);
        get().playList(tracks, 0, `Radio de ${seed.title}`);
        ui.updateToast(toastId, `Radio lista: ${radio.length} canciones parecidas`, 'success');
      } catch (error) {
        ui.updateToast(toastId, errorMessage(error), 'error');
      }
    },
  };
});
