import { useEffect, useRef, useState } from 'react';
import type { Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { isTouch } from '@/platform/device';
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

const lists = new Map<string, { at: number; id: Promise<string | null> }>();
function passList(ids: string[]): Promise<string | null> {
  const key = ids.join();
  const known = lists.get(key);
  if (known && Date.now() - known.at < FRESH) return known.id;
  const id = (bridge.ytm.passList?.(ids) ?? Promise.resolve(null)).catch(() => null);
  lists.set(key, { at: Date.now(), id });
  // Lo que falló se puede volver a pedir.
  void id.then((found) => { if (!found) lists.delete(key); });
  return id;
}

/** Solo en la página: el escritorio y la app propia ya siguen sonando solos. */
export const canPassQueue = Boolean(bridge.ytm.passList);

/** El enlace ya preparado, para que un solo toque abra la app (iOS no la abre si hay que esperar). */
export function useKeepListening(): { url: () => string; songs: number } | null {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const started = usePlayer((s) => s.wants || s.state.position > 0);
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
  const list = ready?.key === key ? ready.list : null;
  return { songs: list ? ids.length : 1, url: () => outsideUrl(current, list, usePlayer.getState().state.position) };
}

/** Que no suenen las dos a la vez. El enlace lo abre el propio toque: así iOS abre la app. */
export function pauseHere(): void {
  if (usePlayer.getState().wants) usePlayer.getState().toggle();
}

const LEFT = 'atlas.leftPlaying';
/** Al volver después de más tiempo ya nadie espera que siga sonando. */
const RECENT = 6 * 3600_000;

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
