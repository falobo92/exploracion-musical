import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import { Search, Shuffle } from '@/components/icons';
import { askSurprise } from '@/lib/askFirst';
import { cx } from '@/lib/cx';
import { useKeepListening, useSilencedNotice } from '@/lib/keepListening';
import { reducedMotion } from '@/lib/motion';
import { passed, PILL_SWIPE, resist, settle, SHEET_SWIPE, sheetY, swipeStep, useDrag, usePeek } from '@/lib/nowDrag';
import { openSearch } from '@/lib/openSearch';
import { splitTitle } from '@/lib/title';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { pocketable } from '@/stores/pocket';
import { openMode } from '@/lib/modes';
import { useChannel, type Channel } from '@/stores/channel';
import { labMapOf, useUi } from '@/stores/ui';
import { ChannelButton, channelWord, PlayButton, usePhase, useUpNext } from '../PlayerBar';
import { PocketSheet } from './Pocket';
import { StationHeart } from '../StationHeart';
import { useRadio } from '@/stores/radio';
import { Artwork, SleevePrint } from '../ui';

// funcional: entrada de la cápsula y encogimiento del buscador, entre `--base` y `--slow`.
const GROW = { duration: 0.26, ease: [0.2, 0.8, 0.2, 1] } as const;
// óptico: medio alto de la cápsula; `motion` necesita el radio en el estilo para no deformarlo al encoger.
const ROUND = { borderRadius: 28 };

/** La cápsula: tocar abre el reproductor, a los lados cambia de canción y hacia arriba lo trae con el dedo. */
function Playing() {
  const current = usePlayer((s) => s.queue[s.index])!;
  const hasPrevious = usePlayer((s) => s.index > 0);
  const hasNext = useUpNext(true).why !== 'end';
  const phase = usePhase();
  const position = usePlayer((s) => s.state.position);
  const duration = usePlayer((s) => s.state.duration);
  const outside = useKeepListening();
  useSilencedNotice(outside);
  const waiting = phase === 'finding' || phase === 'loading';
  const pct = duration > 0 && !waiting ? Math.min(100, (position / duration) * 100) : 0;

  const slide = useRef<HTMLButtonElement>(null);
  const x = useRef(0);
  const place = (value: number, ms = 0) => {
    const el = slide.current;
    if (!el) return;
    x.current = value;
    el.style.transition = ms && !reducedMotion() ? `transform ${ms}ms var(--ease), opacity ${ms}ms var(--ease)` : 'none';
    el.style.transform = value ? `translate3d(${value}px, 0, 0)` : '';
    el.style.opacity = value ? String(Math.max(0.2, 1 - Math.abs(value) / el.offsetWidth)) : '';
  };

  // La canción nueva entra por el lado contrario al que salió la anterior.
  const from = useRef(0);
  useLayoutEffect(() => {
    const side = from.current;
    from.current = 0;
    if (!side || reducedMotion()) return place(0);
    place(side * PILL_SWIPE.distance);
    void slide.current?.offsetWidth;
    place(0, 200);
  }, [current.id]);

  const lifting = useRef(false);
  const lower = (velocity = 0) => {
    lifting.current = false;
    settle(sheetY, window.innerHeight, velocity, () => usePeek.setState({ peek: false }));
  };
  const drag = useDrag({
    start: (axis, _dx, dy) => {
      lifting.current = axis === 'y' && dy < 0;
      if (!lifting.current) return;
      sheetY.stop();
      sheetY.jump(window.innerHeight);
      usePeek.setState({ peek: true });
    },
    move: (dx, dy, axis) => {
      if (axis === 'x') place(resist(dx, dx < 0 ? hasNext : hasPrevious));
      else if (lifting.current) sheetY.set(Math.max(0, window.innerHeight + Math.min(0, dy)));
    },
    end: (dx, dy, { vx, vy }, axis) => {
      if (axis === 'x') {
        const step = swipeStep(dx, vx, PILL_SWIPE);
        if (!step || !(step > 0 ? hasNext : hasPrevious)) return place(0, 200);
        from.current = step;
        const player = usePlayer.getState();
        // Siempre cambia de canción: el botón «Anterior» del reproductor es el que primero la reinicia.
        if (step > 0) void player.next();
        else player.jumpTo(player.index - 1);
        // Con la radio, la siguiente puede tardar en llegar: la cápsula no se queda corrida.
        window.setTimeout(() => x.current && place(0, 200), 60);
      } else if (lifting.current) {
        if (!passed(dy, vy, -1, SHEET_SWIPE)) return lower(vy * 1000);
        lifting.current = false;
        useUi.getState().setPanel('now');
        usePeek.setState({ peek: false });
      }
    },
    cancel: (axis) => {
      if (axis === 'x') place(0, 200);
      else if (lifting.current) lower();
    },
  });

  return (
    <motion.div className="phone-pill" data-now style={ROUND} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={GROW} {...drag}>
      <span className="pill-window">
        <button ref={slide} type="button" aria-label={`Abrir reproductor, ${current.title} de ${current.artist}`} onClick={() => useUi.getState().setPanel('now')}>
          <span data-flight="bar" className="size-10 shrink-0 overflow-hidden rounded-sm"><Artwork size="row" src={current.thumbnail} videoId={current.videoId} className="size-full object-cover" fallback={<SleevePrint name={current.artist} id={current.id} />} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body leading-tight font-semibold">{splitTitle(current.title)[0]}</span>
            <span className="block truncate text-note text-ink-2">{current.artist}</span>
          </span>
        </button>
      </span>
      <span data-nodrag className="pill-play"><PlayButton size="md" /></span>
      <span aria-hidden className={cx('pill-progress', waiting && 'loading-line')}><i style={{ width: `${pct}%` }} /></span>
    </motion.div>
  );
}

/** Una emisora o un disco del museo: la misma cápsula, sin nada que arrastrar. */
function ChannelPill({ channel }: { channel: Channel }) {
  const word = channelWord(channel);
  const station = useRadio((s) => s.active);
  const line = channel.status === 'error' ? word : [channel.detail, word].filter(Boolean).join(', ');
  return (
    <div className="phone-pill" data-now style={ROUND}>
      <span className="pill-window">
        <button type="button" onClick={() => openMode(channel.kind === 'radio' ? 'radio' : 'archaeology')}>
          <span className={cx('size-10 shrink-0 overflow-hidden', channel.kind === 'archive' ? 'rounded-full' : 'rounded-sm')}><Artwork size="row" src={channel.image} className="size-full object-cover" fallback={<SleevePrint name={channel.title} />} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body leading-tight font-semibold">{channel.title}</span>
            <span className="block truncate text-note text-ink-2">{line}</span>
            <span className="sr-only">Abrir {channel.kind === 'radio' ? 'la radio' : 'el museo'}</span>
          </span>
        </button>
      </span>
      {/* En pantallas angostas dejaría el nombre sin sitio; queda en la lista del modo. */}
      {channel.kind === 'radio' && station && <StationHeart station={station} className="self-center max-[359px]:hidden" />}
      <span className="pill-play"><ChannelButton channel={channel} size="md" /></span>
    </div>
  );
}

/** La barra: con silencio, «Al azar» y el buscador; con música, el reproductor y el buscador hecho lupa. */
export function PhoneDock() {
  const channel = useChannel();
  const hush = useUi((s) => Boolean(labMapOf(s).hush));
  const queued = usePlayer((s) => Boolean(s.queue[s.index]));
  const playing = !hush && (queued || Boolean(channel));
  const busy = useExplore((s) => s.status === 'running');
  return (
    <div className="phone-dock">
      <AnimatePresence initial={false}>
        {playing && !channel && <Playing key="playing" />}
      </AnimatePresence>
      {playing && channel && <ChannelPill channel={channel} />}
      {!playing && (
        <button type="button" className="phone-pill" data-round aria-label="Al azar" disabled={busy} onClick={() => askSurprise()}><Shuffle size={20} aria-hidden /></button>
      )}
      {/* Un solo botón en los dos estados: la lupa no se mueve del extremo derecho. */}
      <motion.button type="button" layout layoutDependency={playing} transition={GROW} style={ROUND} className="phone-pill" data-seek={playing ? 'lens' : 'field'}
        aria-label={playing ? 'Buscar' : undefined} onClick={() => openSearch()}
      >
        {!playing && <motion.span layout="position" className="pill-hint">Sonido, país o época</motion.span>}
        <motion.span layout="position" layoutDependency={playing} transition={GROW} className="pill-lens"><Search size={20} aria-hidden /></motion.span>
      </motion.button>
      {pocketable && <PocketSheet />}
    </div>
  );
}
