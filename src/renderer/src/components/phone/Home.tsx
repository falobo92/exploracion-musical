import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, Play } from 'lucide-react';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { listenTo, openPlaceId } from '@/lib/go';
import { stylesOf } from '@/lib/tuner';
import { placeById } from '@/lib/worldGeometry';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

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

/** Con una búsqueda hecha, siempre hay cómo volver a ella. */
export function LastSearch() {
  const title = useExplore((s) => s.note?.title);
  const found = useExplore((s) => s.results.length);
  const running = useExplore((s) => s.status === 'running');
  if (!running && !found) return null;
  return (
    <button type="button" data-back-results className="last-search" onClick={() => useUi.getState().setPane('results')}>
      <span className="truncate">{title || 'Tu búsqueda'}</span>
      <span className="num shrink-0 text-ink-3">{running ? 'buscando…' : plural(found, 'canción', 'canciones')}</span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-3" />
    </button>
  );
}

/** El inicio: gira el mundo y lo que queda en la mira se puede escuchar. */
export function PhoneHome() {
  const room = useRoom();
  const tuned = useUi((s) => s.tuned);
  const busy = useExplore((s) => s.status === 'running');
  const place = placeById(tuned?.id);
  const styles = place ? stylesOf(place) : [];
  const style = tuned?.style && styles.includes(tuned.style) ? tuned.style : styles[0];
  return (
    <div className="orbit">
      <div ref={room} className="orbit-panel">
        <LastSearch />
        {place && style ? <>
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2.5 text-[16px] text-ink-2"><i aria-hidden className="tuned-dot" /><span className="truncate">{place.name}</span></span>
            <button type="button" className="flex min-h-11 shrink-0 items-center gap-1 text-[15px] text-ink-2" onClick={() => openPlaceId(place.id)}>Abrir lugar<ChevronRight size={16} aria-hidden /></button>
          </div>
          <div className="flex items-center gap-4">
            <h2 key={style} className={cx('tuned-style display', style.length > 21 ? 'text-[26px]' : style.length > 13 ? 'text-[32px]' : 'text-[44px]')}>{style}</h2>
            <button type="button" disabled={busy} className="listen-button" aria-label={`Escuchar ${style}, ${place.name}`} onClick={() => void listenTo(place.id, style)}><Play size={23} aria-hidden className="ml-0.5 fill-current" /></button>
          </div>
          <div role="group" aria-label={`Estilos de ${place.name}`} key={place.id} className="tuned-styles">
            {styles.map((s) => <button key={s} type="button" aria-pressed={s === style} onClick={() => useUi.setState({ tuned: { id: place.id, style: s } })}>{s}</button>)}
          </div>
        </> : <p className="py-8 text-[16px] text-ink-2">Gira el mundo para sintonizar un lugar.</p>}
      </div>
    </div>
  );
}
