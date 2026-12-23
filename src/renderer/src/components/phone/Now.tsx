import { useLayoutEffect, useRef, type RefObject, type TouchEvent } from 'react';
import { nameWidth } from '@/lib/nameWidth';
import { ArrowLeft, ChevronDown, Disc3, ExternalLink, ListMusic, LocateFixed, Moon } from 'lucide-react';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { formatAudience, formatViews } from '@/lib/format';
import { pauseHere, useKeepListening } from '@/lib/keepListening';
import { listeningLinks } from '@/lib/listenOutside';
import { flyCover, reducedMotion } from '@/lib/motion';
import { splitTitle } from '@/lib/title';
import { useAsked } from '@/hooks/useShown';
import { useSoundingPlace } from '@/hooks/useSpots';
import { hasAccounts, isDesktop } from '@/platform/bridge';
import { playOnDesk, useDesk } from '@/stores/desk';
import { useExplore } from '@/stores/explore';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { pocketable, usePocket } from '@/stores/pocket';
import { useUi } from '@/stores/ui';
import { HeartButton } from '../HeartButton';
import { Glow } from '../PlayerBar';
import { passQueue, Queue, StageFoot, Transport, useVideo, VideoSlot } from '../SidePanel';
import { TrackInfo } from '../TrackInfo';
import { Artwork, SleevePrint } from '../ui';
import { whyHere } from './Cards';

const close = () => useUi.getState().setPanel(null);

/** El reproductor se cierra bajándolo con el dedo desde la cabecera o la portada. */
function useSwipeDown(panel: RefObject<HTMLElement | null>) {
  const from = useRef<{ x: number; y: number; at: number } | null>(null);
  const settle = (el: HTMLElement, y: string, done?: () => void) => {
    const ms = reducedMotion() ? 0 : 200;
    el.style.transition = `transform ${ms}ms ease-out`;
    el.style.transform = y;
    window.setTimeout(() => {
      done?.();
      el.style.transition = '';
      el.style.transform = '';
    }, ms);
  };
  return {
    onTouchStart: (e: TouchEvent) => { from.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp }; },
    onTouchMove: (e: TouchEvent) => {
      const el = panel.current;
      if (!el || !from.current) return;
      const down = e.touches[0].clientY - from.current.y;
      if (down > 6 && down > Math.abs(e.touches[0].clientX - from.current.x)) el.style.transform = `translate3d(0, ${down}px, 0)`;
    },
    onTouchEnd: (e: TouchEvent) => {
      const el = panel.current;
      const start = from.current;
      from.current = null;
      if (!el?.style.transform || !start) return;
      const down = e.changedTouches[0].clientY - start.y;
      if (down > 130 || (down > 36 && down / Math.max(1, e.timeStamp - start.at) > 0.5)) settle(el, 'translate3d(0, 100%, 0)', close);
      else settle(el, 'translate3d(0, 0, 0)');
    },
  };
}

/** La portada mide lo que dejan libre el título, el porqué y los mandos. */
function useRoomForCover(panel: RefObject<HTMLElement | null>, key: string) {
  useLayoutEffect(() => {
    const [body, main, foot] = ['.now-body', '.now-main', '.now-art .deck-switch'].map((name) => panel.current?.querySelector<HTMLElement>(name));
    if (!body || !main || !foot) return;
    const fit = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(body);
      const taken = main.offsetHeight + foot.offsetHeight + parseFloat(getComputedStyle(foot).marginTop) + parseFloat(paddingTop) + parseFloat(paddingBottom);
      body.style.setProperty('--room', `${Math.floor(body.clientHeight - taken)}px`);
    };
    fit();
    const watch = new ResizeObserver(fit);
    for (const el of [body, main, foot]) watch.observe(el);
    return () => watch.disconnect();
  }, [panel, key]);
}

/** La cola y la salida a la app oficial: una página de iPhone se calla al bloquear la pantalla; YouTube Music, con tu plan, no. */
function Exits({ track, left }: { track: Track; left: number }) {
  const outside = useKeepListening();
  const [music] = listeningLinks(track);
  return (
    <div className="now-exits">
      <button type="button" onClick={() => {
        const queue = document.getElementById('play-queue');
        queue?.focus({ preventScroll: true });
        queue?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'instant' : 'smooth' });
      }}><ListMusic size={18} aria-hidden />Cola{left > 0 && <span className="num text-ink-3">{left}</span>}</button>
      <button type="button" onClick={() => useUi.getState().showInfo(track)}><Disc3 size={18} aria-hidden />Historia</button>
      {pocketable ? (
        <button type="button" aria-haspopup="dialog" onClick={() => usePocket.getState().choose()}><Moon size={17} aria-hidden />Pantalla apagada</button>
      ) : !isDesktop && (
        <a href={outside?.url() ?? music.href} target="_blank" rel="noopener noreferrer" aria-label="Seguir con la pantalla apagada, en YouTube Music"
          onClick={(e) => {
            if (outside) e.currentTarget.href = outside.url();
            pauseHere();
          }}>{outside ? <Moon size={17} aria-hidden /> : <ExternalLink size={17} aria-hidden />}{music.label}</a>
      )}
    </div>
  );
}

function More({ track }: { track: Track }) {
  const label = usePlayer((s) => s.label);
  const deskOnline = useDesk((s) => s.online);
  const [, spotify] = listeningLinks(track);
  const facts = [
    track.album,
    track.bpm ? `${track.bpm} BPM${track.bpmSource === 'ai' ? ' (est.)' : ''}` : undefined,
    track.views !== undefined ? `${formatViews(track.views)} reproducciones` : undefined,
    track.audience ? `artista con ${formatAudience(track.audience)}` : undefined,
  ].filter(Boolean).join(', ');
  return (
    <section className="now-more" aria-label="Más de esta canción">
      {label && <p>Desde <span className="text-ink-2">{label}</span></p>}
      {facts && <p className="num">{facts}</p>}
      {track.instruments?.length ? <p>{track.instruments.join(', ')} ({track.instrumentsSource === 'verified' ? 'créditos de MusicBrainz' : 'estimados por tu IA'})</p> : null}
      <div>
        {hasAccounts && <button type="button" onClick={() => void usePlayer.getState().startRadio(track)}>Radio parecida</button>}
        <button type="button" onClick={passQueue}>Pasar como lista</button>
        <a href={spotify.href} target="_blank" rel="noopener noreferrer" onClick={pauseHere}>{spotify.label === 'Spotify' ? 'Abrir en Spotify' : spotify.label}</a>
        {deskOnline && <button type="button" onClick={() => void playOnDesk()}>Seguir en el computador</button>}
      </div>
    </section>
  );
}

/** Suena ahora, a pantalla completa: la portada, por qué está aquí y los mandos. */
export function PhoneNow() {
  const panel = useUi((s) => s.panel);
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const left = usePlayer((s) => Math.max(0, s.queue.length - s.index - 1));
  const favorite = useLibrary((s) => (track ? s.favorites.some((f) => f.id === track.id) : false));
  const listed = useExplore((s) => Boolean(track && s.results.some((t) => t.id === track.id)));
  const asked = useAsked();
  const here = useSoundingPlace();
  const video = useVideo(track);
  const aside = useRef<HTMLElement>(null);
  const swipe = useSwipeDown(aside);
  useRoomForCover(aside, `${panel}:${track ? 1 : 0}:${video}`);
  const open = Boolean(panel);
  useLayoutEffect(() => {
    const el = aside.current;
    if (!open || !el) return;
    const previous = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    flyCover(document.querySelector('[data-flight="bar"]'), 'panel');
    return () => {
      previous?.focus({ preventScroll: true });
      if (useUi.getState().panel === null) flyCover(el.querySelector('[data-flight="panel"]'), 'bar');
    };
  }, [open]);
  if (!panel) return null;
  const why = track ? whyHere(track, listed ? asked : {}) : '';
  const place = here && `${here.city ? `${cityName(here.city.name)}, ` : ''}${here.country}${here.sure ? '' : '?'}`;
  return (
    <aside ref={aside} data-slide data-video={video || undefined} aria-label="Suena ahora" className="phone-now animate-slide-in">
      <Glow src={track?.thumbnail} videoId={track?.videoId} at="520px 420px at 50% 60px" />
      <header className="now-top" {...swipe}>
        {panel === 'info' ? <>
          <button type="button" className="round-button" aria-label="Volver a lo que suena" onClick={() => (track ? useUi.getState().setPanel('now') : close())}><ArrowLeft size={20} aria-hidden /></button>
          <h2 className="min-w-0 flex-1 truncate text-lead font-semibold">Historia y disco</h2>
        </> : <>
          <button type="button" className="round-button" aria-label="Cerrar reproductor" onClick={close}><ChevronDown size={22} aria-hidden /></button>
          <span className="min-w-0 flex-1">
            {place && <span className="flex items-center gap-2 text-lead font-semibold"><i aria-hidden className="tuned-dot" /><span className="truncate">{place}</span></span>}
            {track?.style && <span className="block truncate text-label text-ink-2">{track.style}</span>}
          </span>
          {here && <button type="button" className="round-button" aria-label={`Ver ${place} en el mundo`} onClick={() => {
            close();
            useUi.getState().showSounding();
          }}><LocateFixed size={19} aria-hidden /></button>}
        </>}
      </header>
      {panel === 'info' ? <div data-scroll id="side-content" key="info" className="now-body"><TrackInfo /></div>
        : !track ? <p className="p-6 text-lead text-ink-2">Cuando suene algo, aquí verás la portada, de dónde viene y qué sigue.</p>
        : <>
          {/* Con vídeo, el hueco va fijo: YouTube lo dibuja encima y no puede desplazarse. */}
          {video && <div className="now-video"><VideoSlot videoId={track.videoId} thumbnail={track.thumbnail} /><StageFoot current={track} video /></div>}
          <div data-scroll id="side-content" key="now" className="now-body">
            <div className="now-first">
            {!video && (
              <div className="now-art" {...swipe}>
                <div data-flight="panel" className="now-cover"><Artwork key={track.id} src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></div>
                <StageFoot current={track} video={false} />
              </div>
            )}
            <div className="now-main">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <h2 style={nameWidth(splitTitle(track.title)[0])} className="now-title headline">{splitTitle(track.title)[0]}</h2>
                  <p className="num mt-1 truncate text-lead text-ink-2">{[track.artist, track.year].filter(Boolean).join(', ')}</p>
                </div>
                <HeartButton key={track.id} track={track} favorite={favorite} size={23} />
              </div>
              {why && (
                <button type="button" className="now-why" onClick={() => useUi.getState().openDialog('why', 'Por qué está aquí', [track])}><span>{why}</span></button>
              )}
              <Transport />
              <Exits track={track} left={left} />
            </div>
            </div>
            <div className="now-rest">
              <Queue />
              <More track={track} />
            </div>
          </div>
        </>}
    </aside>
  );
}
