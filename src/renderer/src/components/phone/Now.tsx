import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { nameWidth } from '@/lib/nameWidth';
import { ArrowLeft, ChevronDown, Disc3, Earth, ExternalLink, Image, ListMusic, Moon, Share2, SquarePlay } from '@/components/icons';
import { cityName } from '@shared/cities';
import type { Track } from '@shared/types';
import { formatAudience, formatViews } from '@/lib/format';
import { pauseHere, useKeepListening } from '@/lib/keepListening';
import { listeningLinks } from '@/lib/listenOutside';
import { flyCover, reducedMotion } from '@/lib/motion';
import { BRAKE, COVER_SWIPE, passed, resist, settle, SHEET_SWIPE, sheetY, swipeStep, useDrag, usePeek } from '@/lib/nowDrag';
import { splitTitle } from '@/lib/title';
import { useAsked } from '@/hooks/useShown';
import { useSoundingPlace } from '@/hooks/useSpots';
import { bridge, hasAccounts, isDesktop } from '@/platform/bridge';
import { playOnDesk, useDesk } from '@/stores/desk';
import { useExplore } from '@/stores/explore';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { pocketable, usePocket } from '@/stores/pocket';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { HeartButton } from '../HeartButton';
import { Glow, useUpNext } from '../PlayerBar';
import { passQueue, Queue, Transport, usePlaybackNote, useVideo, useVideoChoice, VideoSlot } from '../SidePanel';
import { TrackInfo } from '../TrackInfo';
import { Artwork, SleevePrint } from '../ui';
import { whyHere } from './Cards';

/** El vídeo de YouTube se dibuja encima de la página: mientras la hoja se mueve, se retira. */
const hideVideo = () => void (document.querySelector('.now-video') && bridge.player.setVideoRect(null));
/** El hueco vuelve a medirse al final de una animación; aquí se le avisa que la hoja ya está quieta. */
const showVideo = () => void document.querySelector('.phone-now')?.dispatchEvent(new Event('animationend'));

const restore = (velocity = 0) => settle(sheetY, 0, velocity, showVideo);
const dismiss = (velocity = 0) => {
  hideVideo();
  settle(sheetY, window.innerHeight, velocity, () => useUi.getState().setPanel(null));
};

/** La hoja sigue al dedo al bajarla; hacia arriba apenas cede. Sirve también para atraparla en pleno recorrido. */
function sheetGesture() {
  let base = 0;
  return {
    start: () => {
      sheetY.stop();
      base = sheetY.get();
      hideVideo();
    },
    move: (dy: number) => sheetY.set(base + dy > 0 ? base + dy : (base + dy) * BRAKE),
    end: (dy: number, vy: number) => (passed(dy, vy, 1, SHEET_SWIPE) ? dismiss(vy * 1000) : restore(vy * 1000)),
  };
}

/** Desde la cabecera, el reproductor se cierra bajándolo. */
function useHeaderDrag() {
  const [sheet] = useState(sheetGesture);
  return useDrag({
    start: (axis) => axis === 'y' && sheet.start(),
    move: (_dx, dy, axis) => axis === 'y' && sheet.move(dy),
    end: (_dx, dy, { vy }, axis) => axis === 'y' && sheet.end(dy, vy),
    cancel: (axis) => axis === 'y' && restore(),
  });
}

/** Lo que separa una portada de la siguiente al pasarlas. */
const COVER_GAP = 32;

/** La portada: a los lados cambia de canción, hacia abajo cierra y hacia arriba sube la página. */
function CoverDeck({ track }: { track: Track }) {
  const previous = usePlayer((s) => s.queue[s.index - 1]);
  const next = useUpNext(true);
  const hasNext = next.why !== 'end';
  const x = useMotionValue(0);
  // Las vecinas solo se ven mientras la portada se mueve.
  const beside = useTransform(x, [-24, 0, 24], [1, 0, 1]);
  const slide = useRef<HTMLDivElement>(null);
  const pending = useRef(0);
  useLayoutEffect(() => {
    const side = pending.current;
    pending.current = 0;
    // La que asomaba es ahora la del centro: parte de donde estaba y termina de llegar.
    if (side && !reducedMotion() && slide.current) {
      x.jump(x.get() + side * (slide.current.offsetWidth + COVER_GAP));
      settle(x, 0);
    } else x.jump(0);
  }, [track.id, x]);

  const [sheet] = useState(sheetGesture);
  const scroll = useRef<{ body: HTMLElement; from: number; on: boolean } | null>(null);
  const glide = useRef<{ stop(): void } | null>(null);
  const drag = useDrag({
    start: (axis, _dx, dy) => {
      glide.current?.stop();
      const body = slide.current?.closest<HTMLElement>('.now-body');
      // `touch-action: none` deja el gesto entero aquí; subir por la página se hace a mano.
      scroll.current = axis === 'y' && body ? { body, from: body.scrollTop, on: body.scrollTop > 0 || dy < 0 } : null;
      if (axis === 'x') x.stop();
      else if (!scroll.current?.on) sheet.start();
    },
    move: (dx, dy, axis) => {
      if (axis === 'x') x.set(resist(dx, dx < 0 ? hasNext : Boolean(previous)));
      else if (scroll.current?.on) scroll.current.body.scrollTop = scroll.current.from - dy;
      else sheet.move(dy);
    },
    end: (dx, dy, { vx, vy }, axis) => {
      if (axis === 'x') {
        const step = swipeStep(dx, vx, COVER_SWIPE);
        if (!step || !(step > 0 ? hasNext : previous)) return settle(x, 0, vx * 1000);
        pending.current = step;
        const player = usePlayer.getState();
        if (step > 0) void player.next();
        else player.jumpTo(player.index - 1);
        // Con la radio, la siguiente puede tardar: la portada no se queda corrida.
        window.setTimeout(() => {
          if (!pending.current) return;
          pending.current = 0;
          settle(x, 0);
        }, 60);
      } else if (scroll.current?.on) {
        const { body } = scroll.current;
        if (reducedMotion()) return;
        glide.current = animate(body.scrollTop, body.scrollTop, {
          type: 'inertia', velocity: -vy * 1000, min: 0, max: body.scrollHeight - body.clientHeight,
          onUpdate: (top) => { body.scrollTop = top; },
        });
      } else sheet.end(dy, vy);
    },
    cancel: (axis) => {
      if (axis === 'x') settle(x, 0);
      else if (!scroll.current?.on) restore();
    },
  });

  const neighbour = (song: Track, side: 'previous' | 'next') => (
    <motion.div key={side} aria-hidden className="now-cover" data-side={side} style={{ opacity: beside }}>
      <Artwork key={song.id} size="card" src={song.thumbnail} videoId={song.videoId} className="size-full object-cover" fallback={<SleevePrint name={song.artist} id={song.id} />} />
    </motion.div>
  );

  return (
    <motion.div ref={slide} className="now-slide" style={{ x }} {...drag}>
      {previous && neighbour(previous, 'previous')}
      <div data-flight="panel" className="now-cover"><Artwork key={track.id} size="full" song={track} src={track.thumbnail} videoId={track.videoId} className="size-full object-cover" fallback={<SleevePrint name={track.artist} id={track.id} />} /></div>
      {next.track && neighbour(next.track, 'next')}
    </motion.div>
  );
}

/** La portada mide lo que dejan libre el título, el porqué y los mandos. */
function useRoomForCover(panel: RefObject<HTMLElement | null>, key: string) {
  useLayoutEffect(() => {
    const [body, main] = ['.now-body', '.now-main'].map((name) => panel.current?.querySelector<HTMLElement>(name));
    if (!body || !main || !body.querySelector('.now-art')) return;
    const fit = () => {
      const { paddingTop, paddingBottom } = getComputedStyle(body);
      const taken = main.offsetHeight + parseFloat(paddingTop) + parseFloat(paddingBottom);
      body.style.setProperty('--room', `${Math.floor(body.clientHeight - taken)}px`);
    };
    fit();
    const watch = new ResizeObserver(fit);
    for (const el of [body, main]) watch.observe(el);
    return () => watch.disconnect();
  }, [panel, key]);
}

/**
 * Cuatro salidas, cada una con su palabra. La de la pantalla apagada: una página de iPhone se calla al
 * bloquearla; YouTube Music, con tu plan, no. Por eso es un enlace de verdad, abierto con un toque.
 */
function Exits({ track, left }: { track: Track; left: number }) {
  const outside = useKeepListening();
  const [music] = listeningLinks(track);
  return (
    <div className="now-exits">
      <button type="button" onClick={() => {
        const queue = document.getElementById('play-queue');
        queue?.focus({ preventScroll: true });
        queue?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'instant' : 'smooth' });
      }}><ListMusic size={20} aria-hidden />Cola{left > 0 && <span className="num now-count">{left}<span className="sr-only"> por sonar</span></span>}</button>
      <button type="button" onClick={() => useUi.getState().showInfo(track)}><Disc3 size={20} aria-hidden />Historia</button>
      <button type="button" aria-haspopup="dialog" onClick={() => useUi.getState().openDialog('share', 'Compartir', [track])}><Share2 size={20} aria-hidden />Compartir</button>
      {pocketable ? (
        <button type="button" aria-label="Sin pantalla: seguir con ella apagada" aria-haspopup="dialog" onClick={() => usePocket.getState().choose()}><Moon size={20} aria-hidden />Sin pantalla</button>
      ) : !isDesktop && (
        <a href={outside?.url() ?? music.href} target="_blank" rel="noopener noreferrer" aria-label="Sin pantalla: seguir con ella apagada, en YouTube Music"
          onClick={(e) => {
            if (outside) e.currentTarget.href = outside.url();
            pauseHere();
          }}>{outside ? <Moon size={20} aria-hidden /> : <ExternalLink size={20} aria-hidden />}Sin pantalla</a>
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
  const choice = useVideoChoice(track);
  const note = usePlaybackNote();
  // Al subirlo con el dedo desde la cápsula ya se dibuja, todavía sin abrir.
  const peek = usePeek((s) => s.peek);
  const aside = useRef<HTMLElement>(null);
  const header = useHeaderDrag();
  const open = Boolean(panel);
  // De dónde se abrió la historia: atrás vuelve al reproductor o a la tarjeta, no siempre a lo que suena.
  const before = useRef<typeof panel>(null);
  useLayoutEffect(() => {
    if (panel !== 'info') before.current = panel;
  }, [panel]);
  const shown = open || peek;
  useRoomForCover(aside, `${panel}:${shown}:${track ? 1 : 0}:${video}`);
  useLayoutEffect(() => {
    const el = aside.current;
    if (!open || !el) return;
    const previous = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    // Si el dedo ya lo trajo a medio camino, la portada no vuela: ya está llegando.
    const fresh = sheetY.get() >= window.innerHeight - 1;
    settle(sheetY, 0, sheetY.getVelocity(), showVideo);
    if (fresh) flyCover(document.querySelector('[data-flight="bar"]'), 'panel');
    return () => {
      previous?.focus({ preventScroll: true });
      if (useUi.getState().panel !== null) return;
      // Cerrado de golpe (Escape, ver en el mundo): la portada vuelve volando y la hoja queda abajo.
      if (sheetY.get() === 0) flyCover(el.querySelector('[data-flight="panel"]'), 'bar');
      sheetY.jump(window.innerHeight);
    };
  }, [open]);
  // Mientras se mueve es una hoja: esquinas redondas y el mundo en penumbra. Abierta, llena la pantalla.
  const corner = useTransform(sheetY, [0, 60], [0, 24]);
  const dusk = useTransform(sheetY, (y) => 0.6 * Math.max(0, 1 - y / window.innerHeight));
  if (!shown) return null;
  const why = track ? whyHere(track, listed ? asked : {}) : '';
  const place = here && `${here.city ? `${cityName(here.city.name)}, ` : ''}${here.country}${here.sure ? '' : '?'}`;
  return (
    <>
    <motion.div aria-hidden className="now-dusk" style={{ opacity: dusk }} />
    <motion.aside ref={aside} style={{ y: sheetY, borderTopLeftRadius: corner, borderTopRightRadius: corner }} data-slide data-video={video || undefined} aria-label="Suena ahora" className="phone-now">
      <Glow src={track?.thumbnail} videoId={track?.videoId} at="520px 420px at 50% 60px" />
      <header className="now-top" {...header}>
        {panel === 'info' ? <>
          <button type="button" className="round-button" aria-label={before.current ? 'Volver a lo que suena' : 'Volver al mundo'} onClick={() => (before.current && track ? useUi.getState().setPanel('now') : dismiss())}><ArrowLeft size={20} aria-hidden /></button>
          <h2 className="min-w-0 flex-1 truncate text-lead font-semibold">Historia y disco</h2>
        </> : <>
          <button type="button" className="round-button" aria-label="Cerrar reproductor" onClick={() => dismiss()}><ChevronDown size={22} aria-hidden /></button>
          <span className="min-w-0 flex-1">
            {place && <span className="block truncate text-lead font-semibold">{place}</span>}
            {(note || track?.style) && <span className="block truncate text-label text-ink-2" aria-live="polite">{note || track?.style}</span>}
          </span>
          {/* Un botón que dice lo que hará: el conmutador de dos palabras gastaba una fila entera. */}
          {choice && <button type="button" className="round-button" aria-label={video ? 'Ver la portada' : 'Ver el vídeo'} onClick={() => useSettings.getState().set({ showVideo: !video })}>{video ? <Image size={19} aria-hidden /> : <SquarePlay size={19} aria-hidden />}</button>}
          {here && <button type="button" className="round-button" aria-label={`Ver ${place} en el mundo`} onClick={() => {
            useUi.getState().setPanel(null);
            useUi.getState().showSounding();
          }}><Earth size={20} aria-hidden /></button>}
        </>}
      </header>
      {panel === 'info' ? <div data-scroll id="side-content" key="info" className="now-body"><TrackInfo /></div>
        : !track ? <p className="p-6 text-lead text-ink-2">Cuando suene algo, aquí verás la portada, de dónde viene y qué sigue.</p>
        : <>
          {/* Con vídeo, el hueco va fijo: YouTube lo dibuja encima y no puede desplazarse. */}
          {video && <div className="now-video"><VideoSlot videoId={track.videoId} thumbnail={track.thumbnail} /></div>}
          <div data-scroll id="side-content" key="now" className="now-body">
            <div className="now-first">
            {!video && (
              <div className="now-art"><CoverDeck track={track} /></div>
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
    </motion.aside>
    </>
  );
}
