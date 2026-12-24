import { create } from 'zustand';
import { findPreview } from '@/lib/discArt';
import { claimAudio, releaseAudio } from '@/lib/audioFocus';
import { forgetLeft, pauseHere } from '@/lib/keepListening';
import { createPocket, type PocketView } from '@/lib/pocket';
import { bridge, isDesktop } from '@/platform/bridge';
import { usePlayer } from './player';

/** Solo donde el reproductor es el vídeo de la página: el escritorio y la app propia ya siguen sonando. */
export const pocketable = !isDesktop && !bridge.player.queue;

interface PocketStore extends PocketView {
  /** La hoja que pregunta cómo seguir. */
  choosing: boolean;
  choose(): void;
  start(): void;
  /** Cierra la hoja; si sonaban fragmentos, además sale del modo. */
  close(): void;
  toggle(): void;
  next(): void;
  previous(): void;
}

const engine = createPocket({
  audio: () => new Audio(),
  queue: () => usePlayer.getState().queue,
  find: findPreview,
  load: async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Apple respondió ${response.status}`);
    return URL.createObjectURL(await response.blob());
  },
  unload: (url) => URL.revokeObjectURL(url),
  online: () => navigator.onLine !== false,
  session: typeof navigator === 'undefined' ? undefined : (navigator.mediaSession as never),
  metadata: (track, preview) => typeof MediaMetadata === 'undefined' ? null : new MediaMetadata({
    title: preview.title,
    artist: preview.artist,
    album: 'Fragmento de 30 s',
    artwork: preview.art ? [{ src: preview.art, sizes: '600x600', type: 'image/jpeg' }] : track.thumbnail ? [{ src: track.thumbnail }] : [],
  }),
  onChange: (view) => usePocket.setState(view),
});

export const usePocket = create<PocketStore>((set, get) => ({
  ...engine.view(),
  choosing: false,
  choose: () => {
    set({ choosing: true });
    const track = usePlayer.getState().current();
    if (track) void engine.prime(track.id);
  },
  start: () => {
    const track = usePlayer.getState().current();
    if (!track) return;
    // Primero el audio, que necesita el toque; después se calla YouTube. Nunca suenan los dos.
    if (!engine.start(track.id)) return void engine.prime(track.id);
    claimAudio('pocket', () => usePocket.getState().close());
    pauseHere();
    forgetLeft();
    set({ choosing: false });
  },
  close: () => {
    set({ choosing: false });
    releaseAudio('pocket');
    const heard = engine.stop();
    // La cola queda en la que se oía, lista para tocarla entera.
    if (heard) usePlayer.getState().cueAt(usePlayer.getState().queue.findIndex((t) => t.id === heard));
  },
  toggle: () => (get().active ? engine.toggle() : undefined),
  next: () => engine.next(),
  previous: () => engine.previous(),
}));

usePlayer.subscribe((s, before) => {
  if (!usePocket.getState().active) return;
  // Se pidió oír algo entero: los fragmentos se apartan.
  if (s.wants && !before.wants) void engine.stop();
  else if (s.queue !== before.queue) engine.refresh();
});
