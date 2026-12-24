import type { RadioStation } from '@shared/radioBrowser';
import { claimAudio, releaseAudio } from './audioFocus';

/**
 * Controlador único de radio en vivo: reutiliza un solo elemento `<audio>` y se coordina
 * con el resto de fuentes de Atlas Sónico mediante `audioFocus` (`'radio'`).
 */

export type RadioPlayStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

/** Una emisora que no contesta en este rato no va a contestar. */
const PATIENCE = 12_000;

export interface RadioPlaybackState {
  active: RadioStation | null;
  status: RadioPlayStatus;
  error: string | null;
}

export interface LiveAudioElement {
  src: string;
  preload?: string;
  volume?: number;
  muted?: boolean;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface LiveRadioDeps {
  createAudio?: () => LiveAudioElement;
  onChange?: (state: RadioPlaybackState) => void;
  /** De 0 a 1, el de la app. */
  volume?: () => number;
}

const isHttpsUrl = (raw: string): boolean => {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
};

export interface LiveRadioController {
  state(): RadioPlaybackState;
  play(station: RadioStation): void;
  /** Calla sin soltar la emisora. En directo no hay dónde seguir: al volver, se sintoniza de nuevo. */
  pause(): void;
  stop(): void;
  setVolume(volume: number): void;
  subscribe(listener: (state: RadioPlaybackState) => void): () => void;
}

export function createLiveRadio(deps: LiveRadioDeps = {}): LiveRadioController {
  const createAudio = deps.createAudio ?? (() => new Audio());
  const listeners = new Set<(state: RadioPlaybackState) => void>();
  if (deps.onChange) listeners.add(deps.onChange);

  let audio: LiveAudioElement | null = null;
  let playAttempt = 0;
  let patience: ReturnType<typeof setTimeout> | undefined;
  let current: RadioPlaybackState = {
    active: null,
    status: 'idle',
    error: null,
  };

  const emit = (next: RadioPlaybackState) => {
    current = next;
    for (const listener of listeners) listener(current);
  };

  const quiet = () => {
    playAttempt += 1;
    clearTimeout(patience);
    if (audio) {
      try {
        audio.pause();
        audio.src = '';
      } catch {
        // Algunos entornos simulados rechazan reasignar src al limpiar.
      }
    }
    releaseAudio('radio');
  };

  const pause = () => {
    if (!current.active) return;
    // Primero el estado: vaciar la fuente dispara un «error» que no lo es.
    emit({ active: current.active, status: 'paused', error: null });
    quiet();
  };

  const setVolume = (volume: number) => {
    if (!audio) return;
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.muted = volume <= 0;
  };

  const stop = () => {
    quiet();
    if (current.active !== null || current.status !== 'idle' || current.error !== null) {
      emit({ active: null, status: 'idle', error: null });
    }
  };

  const ensureAudio = (): LiveAudioElement => {
    if (audio) return audio;
    const el = createAudio();
    if ('preload' in el) el.preload = 'none';
    el.addEventListener('playing', () => {
      if (!current.active || current.status === 'paused') return;
      clearTimeout(patience);
      emit({ active: current.active, status: 'playing', error: null });
    });
    el.addEventListener('error', () => {
      if (!current.active || current.status === 'paused') return;
      const name = current.active.name;
      clearTimeout(patience);
      releaseAudio('radio');
      emit({
        active: current.active,
        status: 'error',
        error: `No se pudo sintonizar «${name}». Prueba con otra emisora.`,
      });
    });
    el.addEventListener('ended', () => {
      if (!current.active) return;
      stop();
    });
    audio = el;
    return el;
  };

  const play = (station: RadioStation) => {
    if (!isHttpsUrl(station.url)) {
      stop();
      emit({
        active: station,
        status: 'error',
        error: `«${station.name}» no usa HTTPS y no puede reproducirse aquí.`,
      });
      return;
    }

    // Reclama el turno de audio primero para callar YouTube, fragmentos o archivo antes de emitir.
    claimAudio('radio', stop);
    const attempt = ++playAttempt;
    const el = ensureAudio();
    emit({ active: station, status: 'loading', error: null });
    clearTimeout(patience);
    patience = setTimeout(() => {
      if (attempt !== playAttempt || current.status !== 'loading') return;
      quiet();
      emit({ active: station, status: 'error', error: `«${station.name}» no responde.` });
    }, PATIENCE);
    if (deps.volume) setVolume(deps.volume());

    try {
      el.src = station.url;
      const promise = el.play();
      if (promise && typeof promise.then === 'function') {
        promise.then(
          () => {
            if (attempt !== playAttempt) return;
            if (current.active?.id === station.id && current.status === 'loading') {
              clearTimeout(patience);
              emit({ active: station, status: 'playing', error: null });
            }
          },
          () => {
            if (attempt !== playAttempt) return;
            clearTimeout(patience);
            releaseAudio('radio');
            emit({
              active: station,
              status: 'error',
              error: `El navegador no pudo reproducir «${station.name}». Inténtalo de nuevo o elige otra emisora.`,
            });
          },
        );
      }
    } catch {
      if (attempt !== playAttempt) return;
      releaseAudio('radio');
      emit({
        active: station,
        status: 'error',
        error: `No se pudo iniciar «${station.name}». Inténtalo de nuevo.`,
      });
    }
  };

  return {
    state: () => current,
    play,
    pause,
    stop,
    setVolume,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
