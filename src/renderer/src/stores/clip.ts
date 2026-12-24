import { create } from 'zustand';
import { claimAudio, releaseAudio } from '@/lib/audioFocus';
import { pauseHere } from '@/lib/keepListening';
import { silence } from '@/lib/silence';
import { useSettings } from './settings';

/**
 * Un fragmento suelto (30 s de Apple) que suena sin pasar por el reproductor: ni la barra ni la cola dicen cuál es.
 * Es lo que necesita «Ciego al mapa».
 */
interface ClipStore {
  url: string | null;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  /** De 0 a 1. */
  progress: number;
  play(url: string): void;
  toggle(): void;
  /** Dentro de un toque: deja al navegador dispuesto a sonar cuando llegue la dirección. */
  unlock(): void;
  stop(): void;
}

let audio: HTMLAudioElement | null = null;
const loud = () => {
  const { volume, muted } = useSettings.getState();
  return muted ? 0 : volume / 100;
};

function element(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'auto';
  // El silencio que desbloquea también avisa: solo cuenta lo del fragmento.
  const own = () => audio!.src === useClip.getState().url;
  audio.addEventListener('playing', () => own() && useClip.setState({ status: 'playing' }));
  audio.addEventListener('ended', () => {
    if (!own()) return;
    releaseAudio('clip');
    useClip.setState({ status: 'ended', progress: 1 });
  });
  audio.addEventListener('error', () => own() && useClip.setState({ status: 'error' }));
  audio.addEventListener('timeupdate', () => own() && useClip.setState({ progress: audio!.duration > 0 ? audio!.currentTime / audio!.duration : 0 }));
  return audio;
}

function start() {
  const el = element();
  pauseHere();
  claimAudio('clip', () => {
    el.pause();
    useClip.setState({ status: 'paused' });
  });
  const volume = loud();
  el.volume = volume;
  el.muted = volume <= 0;
  useClip.setState({ status: 'loading' });
  el.play().catch((error: unknown) => {
    if ((error as Error)?.name === 'AbortError') return;
    releaseAudio('clip');
    // Sin permiso del navegador queda en pausa: el botón sigue ahí.
    useClip.setState({ status: (error as Error)?.name === 'NotAllowedError' ? 'paused' : 'error' });
  });
}

export const useClip = create<ClipStore>((set, get) => ({
  url: null,
  status: 'idle',
  progress: 0,
  play: (url) => {
    set({ url, progress: 0 });
    element().src = url;
    start();
  },
  toggle: () => {
    const { status, url } = get();
    if (!url) return;
    if (status === 'playing' || status === 'loading') {
      element().pause();
      releaseAudio('clip');
      set({ status: 'paused' });
    } else if (status === 'error') get().play(url);
    else start();
  },
  unlock: () => {
    const el = element();
    el.src = silence();
    void el.play().catch(() => undefined);
  },
  stop: () => {
    audio?.pause();
    releaseAudio('clip');
    set({ url: null, status: 'idle', progress: 0 });
  },
}));

useSettings.subscribe((state, before) => {
  if (!audio || (state.volume === before.volume && state.muted === before.muted)) return;
  audio.volume = loud();
  audio.muted = loud() <= 0;
});

import.meta.hot?.dispose(() => useClip.getState().stop());
