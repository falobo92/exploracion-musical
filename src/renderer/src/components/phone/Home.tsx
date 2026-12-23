import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, Pause, Play } from 'lucide-react';
import type { Track } from '@shared/types';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { listenTo, openPlaceId, playFrom } from '@/lib/go';
import { flyCover } from '@/lib/motion';
import { phaseOf } from '@/lib/playback';
import { splitTitle } from '@/lib/title';
import { stylesOf } from '@/lib/tuner';
import { placeById } from '@/lib/worldGeometry';
import { useShowcase } from '@/hooks/useShowcase';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { LastSearch, SHOWCASE_TITLE, whereFrom } from '../atlas/Home';
import { Artwork, SleevePrint } from '../ui';

/** Lo que mide el panel de abajo: el mundo se centra en lo que queda libre. */
export function useRoom() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => useUi.getState().setSheetRoom(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

/** Un disco del globo, sintonizado: su carátula, de dónde es y el botón para escucharlo. */
function Tuned({ track }: { track: Track }) {
  const cover = useRef<HTMLButtonElement>(null);
  const order = useShowcase();
  const phase = usePlayer(phaseOf);
  const mine = usePlayer((s) => s.queue[s.index]?.id === track.id);
  const on = mine && phase !== 'paused' && phase !== 'idle';
  const [name] = splitTitle(track.title);
  return (
    <div key={track.id} className="tuned-record">
      <button ref={cover} type="button" className="tuned-cover" aria-label={`Historia y disco de ${name}`} onClick={() => useUi.getState().showInfo(track)}>
        <Artwork src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-medium text-place">{whereFrom(track)}</p>
        <h2 style={nameWidth(name)} className="headline mt-0.5 line-clamp-2 text-heading [--w-most:84%]">{name}</h2>
        <p className="mt-1 truncate text-body text-ink-2">{track.artist}</p>
      </div>
      <button type="button" className="listen-button" aria-label={`${on ? 'Pausar' : 'Escuchar'} ${name}, de ${track.artist}`} onClick={() => {
        if (!mine) flyCover(cover.current, 'bar');
        playFrom(track, order, SHOWCASE_TITLE);
      }}>{on ? <Pause size={22} aria-hidden className="fill-current" /> : <Play size={23} aria-hidden className="ml-0.5 fill-current" />}</button>
    </div>
  );
}

/** El inicio: gira el mundo y lo que queda en la mira se puede escuchar. */
export function PhoneHome() {
  const room = useRoom();
  const tuned = useUi((s) => s.tuned);
  const busy = useExplore((s) => s.status === 'running');
  const record = useUi((s) => s.record);
  const place = placeById(tuned?.id);
  const styles = place ? stylesOf(place) : [];
  const style = tuned?.style && styles.includes(tuned.style) ? tuned.style : styles[0];
  return (
    <div className="orbit">
      <div ref={room} className="orbit-panel">
        <LastSearch />
        {record ? <Tuned track={record} /> : place && style ? <>
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2.5 text-lead text-ink-2"><i aria-hidden className="tuned-dot" /><span className="truncate">{place.name}</span></span>
            <button type="button" className="flex min-h-11 shrink-0 items-center gap-1 text-body text-ink-2" onClick={() => openPlaceId(place.id)}>Abrir lugar<ChevronRight size={16} aria-hidden /></button>
          </div>
          <div className="flex items-center gap-4">
            <h2 key={style} style={nameWidth(style)} className={cx('tuned-style headline', style.length > 21 ? 'text-heading' : style.length > 13 ? 'text-display' : 'text-hero')}>{style}</h2>
            <button type="button" disabled={busy} className="listen-button" aria-label={`Escuchar ${style}, ${place.name}`} onClick={() => void listenTo(place.id, style)}><Play size={23} aria-hidden className="ml-0.5 fill-current" /></button>
          </div>
          <div role="group" aria-label={`Estilos de ${place.name}`} key={place.id} className="tuned-styles">
            {styles.map((s) => <button key={s} type="button" aria-pressed={s === style} onClick={() => useUi.setState({ tuned: { id: place.id, style: s } })}>{s}</button>)}
          </div>
        </> : <p className="py-8 text-lead text-ink-2">Gira el mundo para sintonizar un lugar.</p>}
      </div>
    </div>
  );
}
