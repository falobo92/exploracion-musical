import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, RefreshCw } from '@/components/icons';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { playFrom } from '@/lib/go';
import { trackTrust, type Asked } from '@/lib/trust';
import { cx } from '@/lib/cx';
import { useOrder } from '@/hooks/useShown';
import { useCityOf } from '@/hooks/useSpots';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { againLabel, repeatSearch } from '../atlas/Results';
import { Spinner } from '../ui';
import { Unplaced, useStops } from './covers';
import { useRoom } from './Home';
import { SiftButton } from './SiftSheet';
import { SongCard, SongCarousel } from './SongCard';

/** Por qué está en la lista, en una frase. Sin motivo guardado no se inventa ninguno. */
export function whyHere(track: Track, asked: Asked): string {
  const trust = trackTrust(track, asked);
  if (track.match?.near) return `Con toques de ${track.match.near}. ${track.match.why[0]}`;
  return track.note || trust.reason || track.about || trust.gap || (track.album ? `Del disco «${track.album}».` : '');
}

/** Los resultados, de a una canción: al pasar la tarjeta, el mundo va a su lugar. Lo que suena no cambia hasta que se toca. */
export function PhoneCards() {
  const room = useRoom();
  const order = useOrder();
  const all = useExplore((s) => s.results.length);
  const note = useExplore((s) => s.note);
  const running = useExplore((s) => s.status === 'running');
  const progress = useExplore((s) => s.progress);
  const title = note?.title ?? 'Exploración';
  const card = useUi((s) => s.card);
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const cache = useLibrary((s) => s.artistCountry);
  const cityOf = useCityOf(order);
  const leftOut = note?.leftOut?.length ?? 0;
  /** La última página no es una canción, sino cómo seguir. */
  const [ending, setEnding] = useState(false);
  const { unplaced } = useStops(order, cityOf);
  const found = order.findIndex((t) => t.id === card);
  const front = ending ? order.length : Math.max(0, found);
  const live = useRef({ order, title });
  live.current = { order, title };
  const atEnd = useRef(ending);
  atEnd.current = ending;

  const places = useMemo(() => new Map(order.map((t) => {
    const country = countryByCode(countryOfTrack(t, cache))?.name;
    const city = cityOf(t);
    return [t.id, country ? `${city ? `${cityName(city.name)}, ` : ''}${country}${t.countryUnchecked ? '?' : ''}` : ''];
  })), [order, cache, cityOf]);

  // La tarjeta del frente: la que suena, o la primera. Mientras llegan más, no cambia sola.
  useEffect(() => {
    if (!order.length || found >= 0) return;
    const playing = order.find((t) => t.id === usePlayer.getState().current()?.id);
    useUi.getState().setCard((playing ?? order[0]).id);
  }, [order, found]);
  const before = useRef(current);
  useEffect(() => {
    if (before.current === current) return;
    const last = before.current;
    before.current = current;
    if (!current || atEnd.current || !order.some((t) => t.id === current)) return;
    // Al pasar a la siguiente, la tarjeta acompaña solo si estaba en la que sonaba: a quien mira otra no se le quita.
    const { card } = useUi.getState();
    if (card === current || card === last) useUi.getState().setCard(current, true);
  }, [current, order]);

  // Tocar algo en el mapa trae su tarjeta también desde el final de la lista.
  const turn = useUi((s) => s.cardTurn);
  useEffect(() => setEnding(false), [turn]);

  const play = useCallback((track: Track) => playFrom(track, live.current.order, live.current.title), []);

  const onFront = (at: number) => {
    const track = order[at];
    setEnding(!track);
    if (track) useUi.getState().setCard(track.id);
  };

  const only = order.length < all;
  return (
    <div className="orbit">
      <div ref={room} className="orbit-panel !px-0">
        <Unplaced tracks={unplaced} front={ending ? null : card} />
        <div className="flex items-center justify-between gap-3 px-[18px]">
          <span className="num flex min-w-0 items-center gap-2 text-body text-ink-2" aria-live="polite">
            {!order.length ? <><Spinner size={13} /><span className="truncate">{progress || 'Buscando…'}</span></>
              : front < order.length ? <><span className="shrink-0">{front + 1} de {order.length}{only && <span className="text-ink-3 max-[360px]:hidden"> ({all} en total)</span>}</span>{running && <Spinner size={13} />}</>
              : <span>Fin de la lista</span>}
          </span>
          {running && !order.length ? <button type="button" className="min-h-11 shrink-0 text-body text-ink-2" onClick={() => useExplore.getState().cancel()}>Detener</button>
            : <span className={cx('flex shrink-0 gap-5', front >= order.length && 'invisible')}>
              <SiftButton className="flex min-h-11 items-center gap-1.5 text-body text-ink-2" />
              <button type="button" className="flex min-h-11 items-center gap-1.5 text-body text-ink-2" aria-label="Ver lista" onClick={() => useUi.getState().setListing(true)}><List size={17} aria-hidden />Lista</button>
            </span>}
        </div>
        <SongCarousel label={title} front={front} count={order.length + (running ? 0 : 1)} onFront={onFront}>
          {order.map((track, i) => (
            <SongCard key={track.id} track={track} place={places.get(track.id) ?? ''} front={i === front} onPlay={play} />
          ))}
          {!order.length && <div className="song-card" aria-hidden><i className="song-cover" /><span className="flex-1"><i className="block h-3.5 w-3/5 rounded bg-sunken" /><i className="mt-3 block h-3 w-2/5 rounded bg-sunken" /><i className="loading-line mt-4 block h-1 rounded-full bg-sunken" /></span></div>}
          {order.length > 0 && !running && (
            <div className="song-card song-end" data-front={ending || undefined} inert={!ending} role="group" aria-label="¿Seguimos?">
              <button type="button" onClick={() => repeatSearch()}><RefreshCw size={17} aria-hidden /><span>{againLabel(note)}</span></button>
              <button type="button" onClick={() => useUi.getState().setListing(true)}><List size={17} aria-hidden /><span>{leftOut ? `Ver la lista y las ${leftOut} que quedaron fuera` : 'Ver la lista completa'}</span></button>
            </div>
          )}
        </SongCarousel>
      </div>
    </div>
  );
}
