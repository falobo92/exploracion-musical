import { useCallback, useLayoutEffect, useRef } from 'react';
import { ChevronRight, Play } from '@/components/icons';
import type { Track } from '@shared/types';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { listenTo, openPlaceId, playFrom } from '@/lib/go';
import { stylesOf } from '@/lib/tuner';
import { placeById } from '@/lib/worldGeometry';
import { useShowcase } from '@/hooks/useShowcase';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { LastSearch, SHOWCASE_TITLE, whereFrom } from '../atlas/Home';
import { Roam } from '../atlas/Roam';
import { SongCard, SongCarousel } from './SongCard';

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

/** Los discos del día: al pasar de tarjeta, el mundo va a su lugar. Lo que suena no cambia hasta que se toca. */
function Records({ tracks, front }: { tracks: Track[]; front: number }) {
  const live = useRef(tracks);
  live.current = tracks;
  const play = useCallback((track: Track) => playFrom(track, live.current, SHOWCASE_TITLE), []);
  return (
    <SongCarousel label={SHOWCASE_TITLE} front={front} count={tracks.length} onFront={(at) => {
      const track = live.current[at];
      if (track) useUi.getState().tuneRecord(track);
    }}>
      {tracks.map((track, i) => <SongCard key={track.id} track={track} place={whereFrom(track)} front={i === front} onPlay={play} />)}
    </SongCarousel>
  );
}

/** El mapa limpio: el mismo panel de abajo, con una sola propuesta. */
export function PhoneRoam() {
  const room = useRoom();
  return <div className="orbit"><div ref={room} className="orbit-panel !px-0"><Roam phone /></div></div>;
}

/** El inicio: gira el mundo y lo que queda al frente se puede escuchar. */
export function PhoneHome() {
  const room = useRoom();
  const tuned = useUi((s) => s.tuned);
  const busy = useExplore((s) => s.status === 'running');
  const record = useUi((s) => s.record);
  const showcase = useShowcase();
  const tracks = record && !showcase.some((t) => t.id === record.id) ? [record, ...showcase] : showcase;
  // Girar hasta un país con disco lo deja delante sin mover el mundo. Quien eligió un estilo quiere el lugar.
  const shown = record ?? (tuned && !tuned.style ? showcase.find((t) => t.countryCode === tuned.id) : undefined);
  const front = shown ? tracks.findIndex((t) => t.id === shown.id) : -1;
  const place = placeById(tuned?.id);
  const styles = place ? stylesOf(place) : [];
  const style = tuned?.style && styles.includes(tuned.style) ? tuned.style : styles[0];
  return (
    <div className="orbit">
      <div ref={room} className="orbit-panel !px-0">
        <LastSearch />
        {front >= 0 ? <Records tracks={tracks} front={front} /> : place && style ? (
          <div className="tuned-place">
            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <button type="button" className="tuned-name" aria-label={`${place.name}, abrir lugar`} onClick={() => openPlaceId(place.id)}><span className="truncate">{place.name}</span><ChevronRight size={16} aria-hidden className="shrink-0" /></button>
                <h2 key={style} style={nameWidth(style)} className={cx('tuned-style headline', style.length > 13 ? 'text-heading' : 'text-display')}>{style}</h2>
              </div>
              <button type="button" disabled={busy} className="listen-button" aria-label={`Escuchar ${style}, ${place.name}`} onClick={() => void listenTo(place.id, style)}><Play size={23} aria-hidden className="ml-0.5 fill-current" /></button>
            </div>
            {/* Con un solo estilo, el título ya lo dice. */}
            {styles.length > 1 && <div role="group" aria-label={`Estilos de ${place.name}`} key={place.id} className="tuned-styles">
              {styles.map((s) => <button key={s} type="button" aria-pressed={s === style} onClick={() => useUi.setState({ record: null, tuned: { id: place.id, style: s } })}>{s}</button>)}
            </div>}
          </div>
        ) : <p className="tuned-place justify-center px-[18px] text-lead text-ink-2">Gira el mundo para sintonizar un lugar.</p>}
      </div>
    </div>
  );
}
