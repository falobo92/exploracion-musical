import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Ellipsis, Pause, Play } from '@/components/icons';
import type { Track } from '@shared/types';
import { cx } from '@/lib/cx';
import { flyCover, reducedMotion } from '@/lib/motion';
import { splitTitle } from '@/lib/title';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { trackMenuItems } from '../tracks';
import { Artwork, IconButton, Menu, SleevePrint } from '../ui';

export type CardState = 'playing' | 'paused' | '';

/** Si la canción de la tarjeta es la que está puesta, y si suena. */
export function useCardState(id: string): CardState {
  return usePlayer((s) => (s.queue[s.index]?.id === id ? (s.wants ? 'playing' : 'paused') : ''));
}

/**
 * La fila de tarjetas del inicio y de los resultados: de a una, con la siguiente asomando.
 * Cuando el dedo se detiene, la que quedó delante manda (`onFront`); pasar tarjetas no cambia lo que suena.
 */
export function SongCarousel({ label, front, count, onFront, children }: {
  label: string;
  front: number;
  /** Cuántas páginas hay: si cambia, la del frente vuelve a ponerse en su sitio. */
  count: number;
  onFront: (index: number) => void;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const live = useRef({ front, onFront });
  live.current = { front, onFront };
  /** El recorrido lo pidió la app, no el dedo: mientras dure, no elige nada. */
  const led = useRef(false);
  const placed = useRef(false);

  const step = () => {
    const el = scroller.current;
    const [a, b] = [el?.children[0] as HTMLElement | undefined, el?.children[1] as HTMLElement | undefined];
    return a && b ? b.offsetLeft - a.offsetLeft : el?.clientWidth || 1;
  };
  const move = (by: number) => {
    led.current = false;
    scroller.current?.scrollBy({ left: by * step(), behavior: reducedMotion() ? 'instant' : 'smooth' });
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const left = front * step();
    if (Math.abs(el.scrollLeft - left) > 2) {
      led.current = true;
      el.scrollTo({ left, behavior: placed.current && !reducedMotion() ? 'smooth' : 'instant' });
    }
    placed.current = true;
  }, [front, count]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let timer = 0;
    let touching = false;
    const settle = () => {
      if (touching) return;
      const at = Math.max(0, Math.min(el.children.length - 1, Math.round(el.scrollLeft / step())));
      if (at === live.current.front) led.current = false;
      else if (!led.current) live.current.onFront(at);
    };
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 130);
    };
    const down = () => { touching = true; led.current = false; };
    const up = () => { touching = false; wait(); };
    const wheel = () => { led.current = false; };
    el.addEventListener('scroll', wait, { passive: true });
    el.addEventListener('wheel', wheel, { passive: true });
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('scroll', wait);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, []);

  return (
    <div ref={scroller} className="song-cards" role="group" aria-roledescription="carrusel" aria-label={label} tabIndex={0} onClick={(e) => {
      // Las que asoman a los lados se traen con un toque.
      if (e.target !== e.currentTarget) return;
      move(e.clientX > e.currentTarget.clientWidth / 2 ? 1 : -1);
    }} onKeyDown={(e) => {
      if (e.target !== e.currentTarget || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopPropagation();
      move(e.key === 'ArrowRight' ? 1 : -1);
    }}>
      {children}
    </div>
  );
}

/**
 * Una canción, baja y apaisada: el mundo se queda con la pantalla. Una acción por zona: la carátula y el texto
 * abren la historia, el botón redondo reproduce, y lo demás está en el menú.
 */
export const SongCard = memo(function SongCard({ track, place, front, onPlay }: { track: Track; place: string; front: boolean; onPlay: (track: Track) => void }) {
  const state = useCardState(track.id);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const cover = useRef<HTMLSpanElement>(null);
  const [name] = splitTitle(track.title);
  const where = state === 'playing' ? 'Sonando aquí' : state === 'paused' ? 'En pausa' : place || 'Lugar por confirmar';
  const playing = state === 'playing';
  return (
    <article className="song-card" data-front={front || undefined} inert={!front} aria-label={`${name}, de ${track.artist}. ${where}`}>
      <button type="button" className="song-open" onClick={() => useUi.getState().showInfo(track)}>
        <span ref={cover} className="song-cover"><Artwork size="card" src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></span>
        <span className="min-w-0 flex-1">
          <span className={cx('block truncate text-label font-medium', state ? 'text-accent-text' : 'text-place')}>{where}</span>
          <span className="song-name">{name}</span>
          <span className="num mt-0.5 flex text-label text-ink-2">
            <span className="truncate">{track.artist}</span>{track.year && <span className="song-year shrink-0">, {track.year}</span>}
          </span>
        </span>
        <span className="sr-only">. Historia y disco</span>
      </button>
      <span className="song-side">
        <IconButton ref={more} size="lg" className="!text-ink-3" label={`Más opciones de ${name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={18} /></IconButton>
        <button type="button" className="listen-button song-play" data-on={playing || undefined} aria-label={`${playing ? 'Pausar' : 'Escuchar'} ${name}, de ${track.artist}`} onClick={() => {
          if (!state) flyCover(cover.current, 'bar');
          onPlay(track);
        }}>{playing ? <Pause size={19} aria-hidden className="fill-current" /> : <Play size={19} aria-hidden className="ml-0.5 fill-current" />}</button>
      </span>
      {menu && <Menu anchor={more.current} open onClose={() => setMenu(false)} items={trackMenuItems(track)} />}
    </article>
  );
});
