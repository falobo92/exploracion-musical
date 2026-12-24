import { create } from 'zustand';
import { createArchiveAudio, type ArchiveAudioView, type ArchiveTrackRef } from '@/lib/archiveAudio';
import { claimAudio, releaseAudio } from '@/lib/audioFocus';
import { silence } from '@/lib/silence';
import { pauseHere } from '@/lib/keepListening';
import { bridge } from '@/platform/bridge';
import { usePlayer } from './player';
import { usePocket } from './pocket';
import { useSettings } from './settings';
import { useTaste } from './taste';

interface ArchiveAudioStore extends ArchiveAudioView {
  /** La sala de la que sale: al terminar un disco sigue el próximo. */
  list: ArchiveTrackRef[];
  play(item: ArchiveTrackRef, list?: ArchiveTrackRef[]): Promise<void>;
  step(by: 1 | -1): Promise<void>;
  pause(): void;
  toggle(): Promise<void>;
  seek(seconds: number): void;
  stop(): void;
}

const currentVolume = () => {
  const { volume, muted } = useSettings.getState();
  return muted ? 0 : volume / 100;
};

const engine = createArchiveAudio({
  createAudio: () => Object.assign(new Audio(), { preload: 'auto' }),
  resolveItem: async (id) => (bridge.archive?.item ? bridge.archive.item(id) : null),
  volume: currentVolume,
  claim: (stop) => claimAudio('archive', stop),
  release: () => releaseAudio('archive'),
  pauseOthers: () => {
    if (useTaste.getState().on) useTaste.getState().leave(false);
    if (usePocket.getState().active) usePocket.getState().close();
    if (usePlayer.getState().wants) pauseHere();
  },
  onChange: (view) => useArchiveAudio.setState({ error: undefined, ...view }),
  silence,
  onDone: () => {
    const { list, item } = useArchiveAudio.getState();
    // El último no da la vuelta: el silencio también es un final.
    if (list.findIndex((x) => x.id === item?.id) < list.length - 1) void useArchiveAudio.getState().step(1);
  },
});

export const useArchiveAudio = create<ArchiveAudioStore>((set, get) => ({
  ...engine.view(),
  list: [],
  play: (item, list) => {
    set({ list: list ?? (get().list.some((x) => x.id === item.id) ? get().list : [item]) });
    return engine.play(item);
  },
  step: async (by) => {
    const { list, item } = get();
    if (!list.length) return;
    const at = list.findIndex((x) => x.id === item?.id);
    await engine.play(list[(at + by + list.length) % list.length]);
  },
  pause: () => engine.pause(),
  toggle: () => engine.toggle(),
  seek: (seconds) => engine.seek(seconds),
  stop: () => engine.stop(),
}));

usePlayer.subscribe((state, before) => {
  if (state.wants && !before.wants && useArchiveAudio.getState().status !== 'idle') {
    engine.stop();
  }
});
usePocket.subscribe((state, before) => {
  if (state.active && !before.active && useArchiveAudio.getState().status !== 'idle') {
    engine.stop();
  }
});
useTaste.subscribe((state, before) => {
  if (state.on && !before.on && useArchiveAudio.getState().status !== 'idle') {
    engine.stop();
  }
});
useSettings.subscribe((state, before) => {
  if (state.volume !== before.volume || state.muted !== before.muted) {
    engine.setVolume(currentVolume());
  }
});

// Evita que un elemento <audio> del módulo anterior siga sonando tras recargar en desarrollo.
import.meta.hot?.dispose(() => {
  engine.kill();
});
