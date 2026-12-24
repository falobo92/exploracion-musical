import type { ArchiveArt, ArchiveItem } from '@shared/archiveOrg';

export interface ArchiveAudioElement {
  src: string;
  currentTime: number;
  readonly duration: number;
  volume: number;
  muted: boolean;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface ArchiveTrackRef {
  /** De dónde es la música, si consta. */
  countryCode?: string;
  id: string;
  title: string;
  artist: string;
  year?: number;
  label?: string;
  imageUrl?: string;
  /** Qué es `imageUrl`; si falta, se deduce del id. */
  art?: ArchiveArt;
  detailsUrl?: string;
  streamUrl?: string;
}

export type ArchiveAudioStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export interface ArchiveAudioView {
  status: ArchiveAudioStatus;
  item: ArchiveTrackRef | null;
  position: number;
  duration: number;
  error?: string;
}

export interface ArchiveAudioDeps {
  createAudio(): ArchiveAudioElement;
  resolveItem(id: string): Promise<ArchiveItem | null>;
  volume(): number;
  claim(stop: () => void): void;
  release(): void;
  pauseOthers?(): void;
  onChange(view: ArchiveAudioView): void;
  /** Un sonido mudo: Safari solo deja sonar lo que empezó dentro del toque, y la dirección del disco llega después. */
  silence?(): string;
  /** El disco llegó a su fin. */
  onDone?(): void;
}

/** Lo que puede tardar en empezar a sonar un disco antes de decirlo. */
const PATIENCE = 20_000;

const IDLE: ArchiveAudioView = { status: 'idle', item: null, position: 0, duration: 0 };

/**
 * Motor de audio único para reproducciones MP3 directas de Internet Archive.
 * Reutiliza un solo elemento `<audio>` y se coordina con el árbitro global `audioFocus`.
 */
export function createArchiveAudio(deps: ArchiveAudioDeps) {
  let audio: ArchiveAudioElement | null = null;
  let view: ArchiveAudioView = IDLE;
  let token = 0;

  const emit = (patch: Partial<ArchiveAudioView>) => {
    view = { ...view, ...patch };
    deps.onChange(view);
  };

  const onTimeUpdate = () => {
    if (!audio || view.status === 'idle') return;
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : view.duration;
    emit({ position: audio.currentTime || 0, duration });
  };

  const onEnded = () => {
    if (view.status !== 'playing') return;
    token++;
    deps.release();
    emit({ status: 'ended', position: view.duration });
    deps.onDone?.();
  };

  const onError = () => {
    // Mientras se busca su dirección, lo que hay puesto es el silencio.
    if (!audio?.src || view.status === 'idle' || view.status === 'loading') return;
    token++;
    deps.release();
    emit({ status: 'error', error: 'No se pudo reproducir el archivo de audio de Internet Archive.' });
  };

  const onLoadedMetadata = () => {
    if (!audio) return;
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : view.duration;
    emit({ duration });
  };

  const ensureAudio = (): ArchiveAudioElement => {
    if (audio) return audio;
    audio = deps.createAudio();
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    return audio;
  };

  const clearSrc = () => {
    if (!audio) return;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };

  const stop = () => {
    token++;
    clearSrc();
    deps.release();
    view = IDLE;
    deps.onChange(view);
  };

  const applyVolume = (vol: number) => {
    if (!audio) return;
    const clamped = Math.min(1, Math.max(0, vol));
    audio.volume = clamped;
    audio.muted = clamped === 0;
  };

  const play = async (item: ArchiveTrackRef): Promise<void> => {
    // Si ya está cargado el mismo elemento en pausa, reanuda sin volver a consultar metadata.
    if (view.item?.id === item.id && view.status === 'paused' && audio?.src) {
      const mine = ++token;
      deps.claim(stop);
      deps.pauseOthers?.();
      applyVolume(deps.volume());
      try {
        await audio.play();
        // Se pasó a otro disco antes de que respondiera: el turno ya es suyo.
        if (mine !== token) return;
        emit({ status: 'playing', error: undefined });
      } catch {
        if (mine !== token) return;
        deps.release();
        emit({ status: 'error', error: 'El navegador bloqueó la reproducción. Pulsa Escuchar de nuevo.' });
      }
      return;
    }

    const myToken = ++token;
    deps.claim(stop);
    deps.pauseOthers?.();
    emit({ status: 'loading', item, position: 0, duration: 0, error: undefined });

    let streamUrl = item.streamUrl;
    let resolvedDuration = 0;
    let nextItem = item;
    if (!streamUrl) {
      if (deps.silence) {
        const el = ensureAudio();
        el.pause();
        el.src = deps.silence();
        void el.play().catch(() => undefined);
      }
      let full: ArchiveItem | null = null;
      try {
        full = await deps.resolveItem(item.id);
      } catch {
        if (myToken !== token) return;
        deps.release();
        emit({ status: 'error', error: 'No se pudo consultar el registro en Internet Archive.' });
        return;
      }
      if (myToken !== token) return;
      if (!full?.streamUrl) {
        deps.release();
        emit({ status: 'error', error: 'Este registro de Internet Archive no tiene audio MP3 reproducible.' });
        return;
      }
      streamUrl = full.streamUrl;
      resolvedDuration = full.durationSec ?? 0;
      nextItem = {
        ...item,
        streamUrl,
        imageUrl: item.imageUrl ?? full.imageUrl,
        detailsUrl: item.detailsUrl ?? full.detailsUrl,
        label: item.label ?? full.label,
        year: item.year ?? full.year,
      };
    }

    const el = ensureAudio();
    el.pause();
    el.src = streamUrl;
    el.currentTime = 0;
    applyVolume(deps.volume());
    emit({ item: nextItem, duration: resolvedDuration });

    const late = setTimeout(() => {
      if (myToken !== token) return;
      token++;
      clearSrc();
      deps.release();
      emit({ status: 'error', error: 'El archivo tarda demasiado. Vuelve a intentarlo.' });
    }, PATIENCE);
    try {
      await el.play();
      if (myToken !== token) return;
      emit({ status: 'playing', error: undefined });
    } catch {
      if (myToken !== token) return;
      deps.release();
      emit({ status: 'error', error: 'No se pudo iniciar la reproducción del stream MP3.' });
    } finally {
      clearTimeout(late);
    }
  };

  const pause = () => {
    if (view.status === 'loading') {
      // Aún no hay nada que retomar: se deja de esperar y pulsar otra vez empieza de nuevo.
      token++;
      clearSrc();
      deps.release();
      return emit({ status: 'paused' });
    }
    if (!audio || view.status !== 'playing') return;
    audio.pause();
    emit({ status: 'paused' });
  };

  const toggle = async () => {
    if (!view.item) return;
    if (view.status === 'playing' || view.status === 'loading') pause();
    else if (view.status === 'paused' || view.status === 'ended' || view.status === 'error') {
      await play(view.status === 'ended' ? { ...view.item, streamUrl: view.item.streamUrl } : view.item);
    }
  };

  const seek = (seconds: number) => {
    if (!audio || !Number.isFinite(seconds)) return;
    const max = view.duration > 0 ? view.duration : Math.max(0, seconds);
    const next = Math.min(max, Math.max(0, seconds));
    audio.currentTime = next;
    emit({ position: next });
  };

  const kill = () => {
    token++;
    if (audio) {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      clearSrc();
      audio = null;
    }
    deps.release();
    view = IDLE;
  };

  return {
    play,
    pause,
    toggle,
    seek,
    stop,
    setVolume: applyVolume,
    view: () => view,
    kill,
  };
}
