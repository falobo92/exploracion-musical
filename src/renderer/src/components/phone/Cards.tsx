import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, List, Play, RefreshCw } from 'lucide-react';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { playFrom } from '@/lib/go';
import { flyCover, reducedMotion } from '@/lib/motion';
import { splitTitle } from '@/lib/title';
import { trackTrust, type Asked } from '@/lib/trust';
import { useAsked, useOrder } from '@/hooks/useShown';
import { useCityOf } from '@/hooks/useSpots';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { againLabel, repeatSearch } from '../atlas/Results';
import { HeartButton } from '../HeartButton';
import { trackMenuItems } from '../tracks';
import { Artwork, IconButton, Menu, SleevePrint, Spinner } from '../ui';
import { Unplaced, useStops } from './covers';
import { useRoom } from './Home';
import { SiftButton } from './SiftSheet';

/** Por qué está en la lista, en una frase. Sin motivo guardado no se inventa ninguno. */
export function whyHere(track: Track, asked: Asked): string {
  const trust = trackTrust(track, asked);
  if (track.match?.near) return `Con toques de ${track.match.near}. ${track.match.why[0]}`;
  return track.note || trust.reason || track.about || trust.gap || (track.album ? `Del disco «${track.album}».` : '');
}

const Card = memo(function Card({ track, place, why, state, front, onPlay }: { track: Track; place: string; why: string; state: 'playing' | 'paused' | ''; front: boolean; onPlay: (track: Track) => void }) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const cover = useRef<HTMLSpanElement>(null);
  const favorite = useLibrary((s) => s.favorites.some((f) => f.id === track.id));
  const [name] = splitTitle(track.title);
  const play = () => {
    if (!state) flyCover(cover.current, 'bar');
    onPlay(track);
  };
  return (
    <article className="song-card" data-front={front || undefined} inert={!front} aria-label={`${name}, de ${track.artist}`}>
      <button type="button" className="flex w-full items-center gap-4 text-left" onClick={play}>
        <span className="sr-only">{state === 'playing' ? 'Pausar ' : 'Escuchar '}</span>
        <span ref={cover} className="song-cover"><Artwork src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></span>
        <span className="min-w-0 flex-1">
          <span className={cx('block truncate text-label font-medium', state ? 'text-accent-text' : 'text-place')}>{state === 'playing' ? 'Sonando aquí' : state === 'paused' ? 'En pausa' : place || 'Lugar por confirmar'}</span>
          <span className="mt-0.5 line-clamp-2 text-title leading-[1.15] font-semibold tracking-[-0.025em] [font-stretch:86%]">{name}</span>
          <span className="num mt-1 block truncate text-body text-ink-2">{track.artist}{track.year && <span className="max-[360px]:hidden">, {track.year}</span>}</span>
        </span>
      </button>
      <button type="button" className="song-why" onClick={() => useUi.getState().openDialog('why', 'Por qué está aquí', [track])}><span>{why || 'Ver por qué está aquí'}</span></button>
      <div className="flex min-h-12 items-center">
        <button type="button" className="min-h-11 min-w-0 flex-1 truncate text-left text-body text-ink-2" onClick={() => useUi.getState().showInfo(track)}>Historia<span className="max-[360px]:hidden"> y disco</span></button>
        <span className="card-buttons">
          <HeartButton track={track} favorite={favorite} size={20} />
          <IconButton ref={more} label="Más opciones" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={20} /></IconButton>
        </span>
        {/* La que suena ya tiene su botón en la barra de abajo. */}
        {!state && <button type="button" className="listen-button ml-1.5 !size-12" aria-label="Escuchar" onClick={play}><Play size={19} aria-hidden className="ml-0.5 fill-current" /></button>}
      </div>
      {menu && <Menu anchor={more.current} open onClose={() => setMenu(false)} items={trackMenuItems(track)} />}
    </article>
  );
});

/** Los resultados, de a una canción: al pasar la tarjeta, el mundo va a su lugar. Lo que suena no cambia hasta que se toca. */
export function PhoneCards() {
  const room = useRoom();
  const order = useOrder();
  const asked = useAsked();
  const all = useExplore((s) => s.results.length);
  const note = useExplore((s) => s.note);
  const running = useExplore((s) => s.status === 'running');
  const progress = useExplore((s) => s.progress);
  const title = note?.title ?? 'Exploración';
  const card = useUi((s) => s.card);
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const wants = usePlayer((s) => s.wants);
  const cache = useLibrary((s) => s.artistCountry);
  const cityOf = useCityOf(order);
  const leftOut = note?.leftOut?.length ?? 0;
  /** La última página no es una canción, sino cómo seguir. */
  const [ending, setEnding] = useState(false);
  const { unplaced } = useStops(order, cityOf);
  const found = order.findIndex((t) => t.id === card);
  const front = ending ? order.length : Math.max(0, found);
  const scroller = useRef<HTMLDivElement>(null);
  const live = useRef({ order, front, title });
  live.current = { order, front, title };
  const atEnd = useRef(ending);
  atEnd.current = ending;

  const places = useMemo(() => new Map(order.map((t) => {
    const country = countryByCode(countryOfTrack(t, cache))?.name;
    const city = cityOf(t);
    return [t.id, country ? `${city ? `${cityName(city.name)}, ` : ''}${country}${t.countryUnchecked ? '?' : ''}` : ''];
  })), [order, cache, cityOf]);
  const whys = useMemo(() => new Map(order.map((t) => [t.id, whyHere(t, asked)])), [order, asked]);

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

  const step = () => {
    const el = scroller.current;
    const [a, b] = [el?.children[0] as HTMLElement | undefined, el?.children[1] as HTMLElement | undefined];
    return a && b ? b.offsetLeft - a.offsetLeft : el?.clientWidth || 1;
  };
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const left = front * step();
    if (Math.abs(el.scrollLeft - left) > 2) el.scrollTo({ left, behavior: placed.current && !reducedMotion() ? 'smooth' : 'instant' });
    placed.current = true;
  }, [front, order.length]);

  // Al detenerse el dedo, la tarjeta que quedó delante manda.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let timer = 0;
    let touching = false;
    const settle = () => {
      if (touching) return;
      const { order, front } = live.current;
      const at = Math.max(0, Math.min(order.length, Math.round(el.scrollLeft / step())));
      if (at === front) return;
      const track = order[at];
      setEnding(!track);
      if (!track) return;
      useUi.getState().setCard(track.id);
    };
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 130);
    };
    const down = () => { touching = true; };
    const up = () => { touching = false; wait(); };
    el.addEventListener('scroll', wait, { passive: true });
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('scroll', wait);
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, []);

  // Tocar algo en el mapa trae su tarjeta también desde el final de la lista.
  const turn = useUi((s) => s.cardTurn);
  useEffect(() => setEnding(false), [turn]);

  const play = useCallback((track: Track) => playFrom(track, live.current.order, live.current.title), []);

  const only = order.length < all;
  return (
    <div className="orbit">
      <div ref={room} className="orbit-panel !px-0">
        <Unplaced tracks={unplaced} front={ending ? null : card} />
        <div className="flex items-center justify-between gap-3 px-[18px]">
          <span className="num flex min-w-0 items-center gap-2 text-body text-ink-2" aria-live="polite">
            {!order.length ? <><Spinner size={13} /><span className="truncate">{progress || 'Buscando…'}</span></>
              : front < order.length ? <><span className="shrink-0">{front + 1} de {order.length}{only && <span className="text-ink-3"> ({all} en total)</span>}</span>{running && <Spinner size={13} />}</>
              : <span>Fin de la lista</span>}
          </span>
          {running && !order.length ? <button type="button" className="min-h-11 shrink-0 text-body text-ink-2" onClick={() => useExplore.getState().cancel()}>Detener</button>
            : <span className="flex shrink-0 gap-5">
              <SiftButton className="flex min-h-11 items-center gap-1.5 text-body text-ink-2" />
              <button type="button" className="flex min-h-11 items-center gap-1.5 text-body text-ink-2" aria-label="Ver lista" onClick={() => useUi.getState().setListing(true)}><List size={17} aria-hidden />Lista</button>
            </span>}
        </div>
        <div ref={scroller} className="song-cards" role="group" aria-roledescription="carrusel" aria-label={title} tabIndex={0} onClick={(e) => {
          // Las que asoman a los lados se traen con un toque.
          if (e.target !== e.currentTarget) return;
          e.currentTarget.scrollBy({ left: (e.clientX > e.currentTarget.clientWidth / 2 ? 1 : -1) * step(), behavior: reducedMotion() ? 'instant' : 'smooth' });
        }} onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
          e.preventDefault();
          e.stopPropagation();
          scroller.current?.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * step(), behavior: 'smooth' });
        }}>
          {order.map((track, i) => (
            <Card key={track.id} track={track} place={places.get(track.id) ?? ''} why={whys.get(track.id) ?? ''} front={i === front}
              state={track.id === current ? (wants ? 'playing' : 'paused') : ''} onPlay={play} />
          ))}
          {!order.length && <div className="song-card" aria-hidden><span className="flex items-center gap-3.5"><i className="size-[72px] rounded-xl bg-sunken" /><span className="flex-1"><i className="block h-3.5 w-3/5 rounded bg-sunken" /><i className="mt-3 block h-3 w-2/5 rounded bg-sunken" /></span></span><i className="loading-line mt-6 block h-1 rounded-full bg-sunken" /></div>}
          {order.length > 0 && !running && (
            <div className="song-card !justify-center gap-1" data-front={ending || undefined} inert={!ending}>
              <p className="mb-1 text-lead font-semibold tracking-[-0.02em]">¿Seguimos?</p>
              <button type="button" className="flex min-h-11 items-center gap-3 text-left text-body" onClick={() => repeatSearch()}><RefreshCw size={17} aria-hidden className="text-ink-3" />{againLabel(note)}</button>
              <button type="button" className="flex min-h-11 items-center gap-3 text-left text-body" onClick={() => useUi.getState().setListing(true)}><List size={17} aria-hidden className="text-ink-3" />{leftOut ? `Ver la lista y las ${leftOut} que quedaron fuera` : 'Ver la lista completa'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
