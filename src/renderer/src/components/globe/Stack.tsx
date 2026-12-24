import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Track } from '@shared/types';
import { cx } from '@/lib/cx';
import { splitTitle } from '@/lib/title';
import { layTray, type Tray } from '@/lib/tray';
import { Artwork, SleevePrint } from '../ui';

/** El mouse que solo pasa de largo no abre nada; el que va hacia la bandeja tiene tiempo de llegar. */
const OPEN = 110;
const CLOSE = 220;

/**
 * Una pila de discos en el globo. Al pasar el mouse, todas sus carátulas salen a una bandeja, también las de los
 * pines vecinos que quedaron detrás: el número del sello es lo que se despliega.
 */
export function Stack({ tracks, behind, front, playing, room, onOpen, children }: {
  tracks: Track[];
  /** Las canciones de un pin que este tapa, por su clave. */
  behind: (key: string) => Track[];
  front: string | null;
  playing?: string;
  /** Lo que ocupan los paneles alrededor del globo. */
  room: { left: number; right: number; top: number; bottom: number };
  onOpen: (track: Track) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [open, setOpen] = useState<{ tray: Tray; tracks: Track[] } | null>(null);
  const [seen, setSeen] = useState<Track | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const focusPin = () => box.current?.querySelector<HTMLElement>('.disc-pin')?.focus({ preventScroll: true });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const later = (ms: number, run: () => void) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(run, ms);
  };
  const show = () => {
    const pin = box.current?.closest<HTMLElement>('[data-pin]');
    const globe = box.current?.closest('[data-globe]')?.getBoundingClientRect();
    if (!pin || !globe) return;
    const all = [...tracks, ...(pin.dataset.hides ?? '').split('\n').filter(Boolean).flatMap(behind)];
    if (all.length < 2) return;
    const edges = { left: globe.left + room.left + 8, top: globe.top + room.top + 4, right: globe.right - room.right - 12, bottom: globe.bottom - room.bottom - 8 };
    const others = [...document.querySelectorAll<HTMLElement>('[data-globe] [data-pin]')].filter((el) => el !== pin && el.style.visibility !== 'hidden').map((el) => el.getBoundingClientRect());
    const startAt = Math.max(0, all.findIndex((t) => t.id === front));
    setActiveIndex(startAt);
    setSeen(all[startAt]);
    setOpen({ tray: layTray(all.length, pin.getBoundingClientRect(), edges, others), tracks: all });
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(null);
  };
  const moveActive = (delta: number) => {
    if (!open || !open.tracks.length) return;
    const next = (activeIndex + delta + open.tracks.length) % open.tracks.length;
    setActiveIndex(next);
    setSeen(open.tracks[next]);
    box.current?.querySelectorAll<HTMLButtonElement>('.disc-tray-cover')[next]?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      hide();
      focusPin();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const tray = open?.tray;
  return (
    <div
      ref={box}
      className="size-full"
      onPointerEnter={(e) => e.pointerType === 'mouse' && later(OPEN, () => !open && show())}
      onPointerLeave={(e) => e.pointerType === 'mouse' && later(CLOSE, hide)}
      // Al arrastrar el mundo desde un disco, la bandeja estorba.
      onPointerDown={(e) => !(e.target as Element).closest('.disc-tray') && hide()}
      onFocus={(e) => e.target.matches('.disc-pin:focus-visible') && show()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hide();
      }}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          moveActive(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          moveActive(-1);
        } else if (e.key === 'Enter' && (e.target as HTMLElement).classList.contains('disc-tray-cover')) {
          e.preventDefault();
          e.stopPropagation();
          const chosen = open.tracks[activeIndex];
          if (chosen) {
            hide();
            onOpen(chosen);
          }
        }
      }}
    >
      {children}
      {open && tray && (
        <div role="listbox" aria-label="Discos en esta pila" className="disc-tray" data-side={tray.side} style={{ left: tray.left, top: tray.top, width: tray.width, height: tray.height }}>
          <div className="disc-tray-grid" style={{ gridTemplateColumns: `repeat(${tray.columns}, ${tray.cell}px)`, gap: tray.gap }}>
            {open.tracks.map((track, i) => (
              <button key={track.id} type="button" role="option" aria-selected={i === activeIndex} tabIndex={i === activeIndex ? 0 : -1} className={cx('disc-tray-cover', track.id === playing && 'is-playing', track.id === front && 'is-front')} style={{ height: tray.cell, '--n': Math.min(i, 14) } as CSSProperties}
                aria-label={`${splitTitle(track.title)[0]}, de ${track.artist}. Abrir el disco`}
                onPointerEnter={() => {
                  setActiveIndex(i);
                  setSeen(track);
                }}
                onFocus={() => {
                  setActiveIndex(i);
                  setSeen(track);
                }}
                onClick={() => {
                  hide();
                  onOpen(track);
                }}>
                <Artwork size={tray.cell > 44 ? 'row' : 'pin'} src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} />
              </button>
            ))}
          </div>
          {seen && <p className="disc-tray-name"><b>{splitTitle(seen.title)[0]}</b><span>{seen.artist}</span></p>}
        </div>
      )}
    </div>
  );
}
