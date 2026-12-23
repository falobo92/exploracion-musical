import { useEffect, useRef, useState } from 'react';
import type { Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { isTouch } from '@/platform/device';
import { phaseOf } from '@/lib/playback';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

/**
 * iOS calla el vídeo de una página al salir de ella o bloquear la pantalla, y YouTube no permite
 * evitarlo. Su propia app sí sigue sonando: aquí se le pasa la cola entera, por la canción que suena.
 */

/** Cuántas canciones admite una lista de paso. */
const MAX = 50;
/** Las listas de paso duran poco: pasado este rato se pide otra. */
const FRESH = 3 * 3600_000;
const VIDEO = /^[\w-]{11}$/;

/** La cola tal como la verá la otra app: hasta 50, siempre con la que suena dentro. */
export function queueToPass(queue: Track[], index: number): { ids: string[]; current?: string } {
  const current = queue[index]?.videoId;
  if (!current || !VIDEO.test(current)) return { ids: [] };
  const from = queue.length <= MAX ? 0 : Math.min(index, queue.length - MAX);
  return { ids: [...new Set(queue.slice(from, from + MAX).flatMap((t) => (t.videoId && VIDEO.test(t.videoId) ? t.videoId : [])))], current };
}

export function outsideUrl(current: string, list: string | null | undefined, seconds = 0): string {
  const url = new URL('https://music.youtube.com/watch');
  url.searchParams.set('v', current);
  if (list) url.searchParams.set('list', list);
  if (seconds > 10) url.searchParams.set('t', String(Math.floor(seconds)));
  return url.href;
}

/** `list`: ya resuelta, para quien abre una hoja y toca antes de un segundo. */
const lists = new Map<string, { at: number; id: Promise<string | null>; list?: string | null }>();
function passList(ids: string[]): Promise<string | null> {
  const key = ids.join();
  const known = lists.get(key);
  if (known && Date.now() - known.at < FRESH) return known.id;
  const id = (bridge.ytm.passList?.(ids) ?? Promise.resolve(null)).catch(() => null);
  const entry: { at: number; id: Promise<string | null>; list?: string | null } = { at: Date.now(), id };
  lists.set(key, entry);
  // Lo que falló se puede volver a pedir.
  void id.then((found) => {
    if (found) entry.list = found;
    else lists.delete(key);
  });
  return id;
}

/** Solo en la página: el escritorio y la app propia ya siguen sonando solos. */
export const canPassQueue = Boolean(bridge.ytm.passList);

/**
 * El enlace ya preparado, para que un solo toque abra la app (iOS no la abre si hay que esperar).
 * `at`: otra canción de la cola que la del reproductor, la que se oye en fragmentos.
 */
export function useKeepListening(at?: number): { url: () => string; songs: number; passed: () => void } | null {
  const queue = usePlayer((s) => s.queue);
  const playing = usePlayer((s) => s.index);
  const index = at ?? playing;
  const started = usePlayer((s) => s.wants || s.state.position > 0) || at !== undefined;
  const { ids, current } = queueToPass(queue, index);
  const key = ids.join();
  const [ready, setReady] = useState<{ key: string; list: string | null }>();
  useEffect(() => {
    if (!canPassQueue || !started || !key) return;
    let alive = true;
    // La cola suele cambiar varias veces seguidas mientras llega una búsqueda.
    const timer = setTimeout(() => void passList(key.split(',')).then((list) => alive && setReady({ key, list })), 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, started]);
  if (!canPassQueue || !current) return null;
  const list = ready?.key === key ? ready.list : (lists.get(key)?.list ?? null);
  const seconds = () => (index === usePlayer.getState().index ? usePlayer.getState().state.position : 0);
  return {
    songs: list ? ids.length : 1,
    url: () => outsideUrl(current, list, seconds()),
    // Con una sola canción no hay por dónde estimar.
    passed: () => { if (list) rememberPassed(queue, index, seconds()); },
  };
}

const PASSED = 'atlas.passedQueue';
/** Lo que dura una canción de la que no se sabe cuánto dura. */
const USUAL = 210;

export interface Passed {
  at: number;
  position: number;
  songs: { id: string; title: string; seconds?: number }[];
}

export function passedFrom(queue: Track[], index: number, position: number, at: number): Passed {
  const songs = queue.slice(index).filter((t) => t.videoId && VIDEO.test(t.videoId)).slice(0, MAX);
  return { at, position, songs: songs.map((t) => ({ id: t.id, title: t.title, seconds: t.durationSec })) };
}

/** Por cuál iría la otra app si no se detuvo. `null`: sigue en la primera o la lista ya habría terminado. */
export function estimateSong(passed: Passed, now: number): Passed['songs'][number] | null {
  let left = passed.position + (now - passed.at) / 1000;
  for (const [i, song] of passed.songs.entries()) {
    left -= song.seconds || USUAL;
    if (left < 0) return i ? song : null;
  }
  return null;
}

function rememberPassed(queue: Track[], index: number, position: number): void {
  try {
    localStorage.setItem(PASSED, JSON.stringify(passedFrom(queue, index, position, Date.now())));
  } catch {
    // Sin almacenamiento no habrá estimación al volver.
  }
}

/** La estimación se ofrece una sola vez, y no si se vuelve enseguida. */
function takePassed(): Passed | null {
  try {
    const passed = JSON.parse(localStorage.getItem(PASSED) ?? 'null') as Passed | null;
    if (!passed?.songs?.length || Date.now() - passed.at < 20_000) return null;
    localStorage.removeItem(PASSED);
    return Date.now() - passed.at > RECENT ? null : passed;
  } catch {
    return null;
  }
}

const short = (title: string) => (title.length > 24 ? `${title.slice(0, 23).trimEnd()}…` : title);

/** Nunca salta solo: solo ofrece, y lo dice como cálculo. */
function offerFrom(passed: Passed): boolean {
  const song = estimateSong(passed, Date.now());
  const index = song ? usePlayer.getState().queue.findIndex((t) => t.id === song.id) : -1;
  if (!song || index < 0) return false;
  useUi.getState().toast(`Por el tiempo que pasó, calculo que en YouTube Music vas por «${song.title}».`, 'info', {
    duration: 15_000,
    action: {
      label: `Seguir desde «${short(song.title)}»`,
      run: () => {
        const player = usePlayer.getState();
        const at = player.queue.findIndex((t) => t.id === song.id);
        if (at === player.index) player.toggle();
        else player.jumpTo(at);
      },
    },
  });
  return true;
}

/** Que no suenen las dos a la vez. El enlace lo abre el propio toque: así iOS abre la app. */
export function pauseHere(): void {
  const player = usePlayer.getState();
  if (!player.wants) return;
  // Sobre una detenida, `toggle` la volvería a cargar.
  if (phaseOf(player) === 'idle') usePlayer.setState({ wants: false });
  else player.toggle();
}

const LEFT = 'atlas.leftPlaying';
/** Al volver después de más tiempo ya nadie espera que siga sonando. */
const RECENT = 6 * 3600_000;

/** Al pasar a fragmentos, lo que se guardó al salir deja de valer. */
export function forgetLeft(): void {
  localStorage.removeItem(LEFT);
}

let told = false;
/**
 * Al volver y encontrar la música callada, dice por qué y cómo evitarlo. Se guarda cuándo se salió porque iOS
 * suele descargar la página entera mientras tanto.
 */
export function useSilencedNotice(link: ReturnType<typeof useKeepListening>): void {
  const now = useRef(link);
  now.current = link;
  useEffect(() => {
    if (!canPassQueue || !isTouch) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      const passed = takePassed();
      if (passed) {
        localStorage.removeItem(LEFT);
        timer = setTimeout(() => { if (usePlayer.getState().state.status !== 'playing') offerFrom(passed); }, 1500);
        return;
      }
      const left = Number(localStorage.getItem(LEFT));
      localStorage.removeItem(LEFT);
      if (told || !left || Date.now() - left < 3000 || Date.now() - left > RECENT) return;
      timer = setTimeout(() => {
        if (!now.current || usePlayer.getState().state.status === 'playing') return;
        told = true;
        useUi.getState().toast('El teléfono calla las páginas al bloquearse. En la app de YouTube Music tu cola sigue sonando.', 'info', {
          duration: 12_000,
          action: { label: 'Seguir ahí', run: () => { if (now.current) window.open(now.current.url(), '_blank', 'noopener'); } },
        });
      }, 1500);
    };
    const change = () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'hidden') back();
      else if (usePlayer.getState().wants && usePlayer.getState().state.status === 'playing') localStorage.setItem(LEFT, String(Date.now()));
    };
    back();
    document.addEventListener('visibilitychange', change);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', change);
    };
  }, []);
}
