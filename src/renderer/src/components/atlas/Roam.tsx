import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { ChevronRight, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { useListening } from '@/hooks/useAtlas';
import { useIdle } from '@/hooks/useIdle';
import { sceneNote } from '@/data/sceneNotes';
import { cx } from '@/lib/cx';
import { listenTo, openPlaceId } from '@/lib/go';
import { nameWidth } from '@/lib/nameWidth';
import { factsOf, flagOf, ownName, sceneAt } from '@/lib/placeFacts';
import { nextStop, STAY, type Stop } from '@/lib/roam';
import { TASTE } from '@/lib/taste';
import { splitTitle } from '@/lib/title';
import { stylesOf } from '@/lib/tuner';
import { placeById, type Place } from '@/lib/worldGeometry';
import { useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { canTaste, tasteKey, useTaste } from '@/stores/taste';
import { useUi } from '@/stores/ui';
import { Record, Sleeve } from '../Record';
import { Button, IconButton } from '../ui';
import { MixButton, MixPanel, useMixChange } from './Mix';
import { point } from './Places';

/** La parada que viene, ya elegida: mientras suena una se prepara la otra. */
let upcoming: Stop | null = null;

function draw(heard: (code: string) => boolean): Stop {
  const { tuned, roam } = useUi.getState();
  return nextStop({ from: placeById(tuned?.id)?.at, seen: roam?.seen ?? [], heard, mix: useSettings.getState().mix, last: tuned?.style ? { style: tuned.style } : undefined });
}

/** Pasa a la siguiente: la que ya se había visto, la preparada o una nueva. */
export function roamOn(heard: (code: string) => boolean = () => false): void {
  const { roamStep, roamTo } = useUi.getState();
  if (roamStep(1)) return;
  const stop = upcoming ?? draw(heard);
  upcoming = null;
  roamTo(stop.id, stop.style, stop.cross);
}
/** Cambió la mezcla: lo preparado ya no vale. */
export function remix(): void {
  upcoming = null;
  const roam = useUi.getState().roam;
  if (roam) useUi.setState({ roam: { ...roam, stops: roam.stops.slice(0, roam.at + 1) } });
  roamOn();
}

/** Lo que se suma cuando la parada trae una curiosidad: sin eso no da tiempo a leerla. */
const TO_READ = 1500;
/** Cuántas veces se cambia la siguiente si de ella no hay nada que oír. */
const TRIES = 3;

function useRoam() {
  const tuned = useUi((s) => s.tuned);
  const turn = useUi((s) => s.tuneTurn);
  const roam = useUi((s) => s.roam);
  const years = useSettings((s) => s.mix.years);
  const sound = useTaste((s) => s.on);
  const { stats } = useListening();
  const heard = useRef(stats);
  heard.current = stats;
  const next = useCallback(() => roamOn((code) => heard.current.has(code)), []);
  const place = placeById(tuned?.id);
  const at = roam?.stops[roam.at];
  const styles = place ? stylesOf(place) : [];
  const style = tuned?.style ?? styles[0];
  const cross = Boolean(at?.cross && at.id === place?.id && at.style === style);

  useEffect(() => {
    if (!useUi.getState().tuned) next();
    const settings = useSettings.getState();
    // Lo que ya suena no se corta: ahí el sonido del paseo se enciende a mano.
    if (canTaste && settings.roamSound && !usePlayer.getState().wants) useTaste.getState().turn(true);
  }, [next]);

  const shown = useRef(0);
  useEffect(() => {
    if (!place || !style) return;
    // Girando el globo con la mano pasan muchos lugares: suena donde se detiene.
    const wait = shown.current === turn ? 500 : 0;
    shown.current = turn;
    useTaste.getState().visit({ id: place.id, style, cross }, years, wait);
  }, [place, style, cross, years, turn]);

  useEffect(() => {
    if (!place || !sound) return;
    let gone = false;
    // Primero la que se está viendo.
    const timer = window.setTimeout(async () => {
      for (let i = 0; i < TRIES && !gone; i++) {
        const stop = upcoming ?? draw((code) => heard.current.has(code));
        upcoming = stop;
        if (await useTaste.getState().prepare(stop, years) || gone || i === TRIES - 1) return;
        upcoming = null;
      }
    }, 1500);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [place, turn, sound, years]);
  return { place, style, cross, next, turn, auto: Boolean(roam?.auto), first: !roam || roam.at < 1 };
}

/**
 * El tiempo que queda antes de seguir. La raya es el reloj, no un adorno que lo imita:
 * al detenerla se detiene la cuenta y al soltarla sigue por donde iba.
 */
function Wait({ turn, lasts, on, heard, onEnd }: { turn: string; lasts: number; on: boolean; heard: boolean; onEnd: () => void }) {
  const bar = useRef<HTMLSpanElement>(null);
  const clock = useRef<Animation>(undefined);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    const animation = bar.current?.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: lasts, fill: 'forwards' });
    if (!animation) return;
    animation.pause();
    animation.onfinish = () => end.current();
    clock.current = animation;
    return () => {
      animation.onfinish = null;
      animation.cancel();
    };
  }, [turn, lasts]);
  useEffect(() => {
    if (on) clock.current?.play();
    else clock.current?.pause();
  }, [turn, lasts, on]);
  return <span aria-hidden className="roam-wait" data-heard={heard || undefined}><span ref={bar} /></span>;
}

const EASE = [0.2, 0.8, 0.2, 1] as const;
/** Lo viejo se va entero antes de que llegue lo nuevo, y lo nuevo llega por partes, cuando el mundo ya va de camino. */
const STAGE: Variants = { in: { transition: { delayChildren: 0.3, staggerChildren: 0.08 } }, out: { opacity: 0, y: -8, transition: { duration: 0.2, ease: 'easeIn' } } };
const PART: Variants = { away: { opacity: 0, y: 10 }, in: { opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE } } };
/** El nombre sube desde su propia línea, como un rótulo que cambia. */
const TITLE: Variants = { away: { y: '105%' }, in: { y: 0, transition: { duration: 0.6, ease: EASE } } };
const FLAG: Variants = { away: { clipPath: 'inset(0 100% 0 0)' }, in: { clipPath: 'inset(0 0% 0 0)', transition: { duration: 0.5, ease: EASE } } };
const COVER = { initial: { opacity: 0, scale: 0.94 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 0 }, transition: { duration: 0.42, ease: EASE } };

function Flag({ code, className }: { code: string; className?: string }) {
  const src = flagOf(code);
  return src ? <motion.img variants={FLAG} src={src} alt="" className={cx('roam-flag', className)} /> : null;
}

/** La hora cambia mientras se mira. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const SAID = { idle: '', loading: 'Buscando un fragmento', none: 'Sin un fragmento confirmado de aquí', blocked: '', paused: '', playing: '', ended: '' };

type Hearing = Pick<ReturnType<typeof useTaste.getState>, 'on' | 'status' | 'taste'>;

/** Quién suena, o por qué no suena nadie. Llega de fuera: la parada que se va conserva lo suyo hasta desaparecer. */
function Heard({ on, status, taste }: Hearing) {
  if (status === 'blocked') return <p className="roam-heard text-ink-3">El navegador no dejó sonar. Enciende el sonido otra vez.</p>;
  if (!on) return null;
  return (
    <p className="roam-heard">
      {taste ? <><span className="roam-song"><span className="text-accent-text">{splitTitle(taste.song.title)[0]}</span><span>{taste.song.artist}</span></span>
        <a href={taste.song.page} target="_blank" rel="noopener noreferrer" className="roam-link" aria-label={`${taste.song.title} en Apple Music`}>Apple Music</a></>
        : <span key={status} className="roam-said">{SAID[status]}</span>}
    </p>
  );
}

function Story({ place, style, cross }: { place: Place; style: string; cross: boolean }) {
  const now = useMinute();
  const note = cross ? undefined : sceneNote(place.country, style);
  return (
    <>
      <motion.p variants={PART} className="roam-story">
        {cross ? `Un cruce: ${style.toLowerCase()} buscado donde no es costumbre.` : note ? <>{note.line}. <a href={note.url} target="_blank" rel="noopener noreferrer" className="roam-link" aria-label="Wikipedia, la fuente de este dato">Wikipedia</a></> : null}
      </motion.p>
      <motion.p variants={PART} className="num roam-facts">{factsOf(place.country, now)}</motion.p>
    </>
  );
}

const focusLost = () => !document.activeElement || document.activeElement === document.body;

/** El mapa limpio: el mundo va de un lugar a otro y de cada uno se ofrece un estilo. Nada más compite con eso. */
export function Roam({ phone = false }: { phone?: boolean }) {
  const { place, style, cross, auto, next, turn, first } = useRoam();
  const hearing = useTaste();
  const { on: sound } = hearing;
  // Al girar el globo, lo que se sabe todavía puede ser de la parada anterior: no se le atribuye a esta.
  const [status, taste] = hearing.of === (place && style ? tasteKey({ id: place.id, style }) : '') ? [hearing.status, hearing.taste] : [hearing.on ? 'loading' as const : hearing.status, null];
  const busy = useExplore((s) => s.status === 'running');
  const [mixing, setMixing] = useState(false);
  const [reading, setReading] = useState(false);
  // Con algo abierto encima, o con el puntero leyendo la propuesta, no se la cambia.
  const covered = useUi((s) => s.overlays > 0 || s.commandOpen || s.searching || Boolean(s.dialog) || (phone && s.panel !== null)) || mixing;
  const idle = useIdle(auto && !covered);
  useMixChange(mixing, remix);
  const listening = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const mixButton = useRef<HTMLButtonElement>(null);
  const shown = Boolean(place && style);
  useEffect(() => {
    // El botón que trajo hasta aquí ya no está. Sin esto, el teclado y el lector empezarían de cero.
    if (shown && focusLost()) panel.current?.focus({ preventScroll: true });
  }, [shown]);
  useEffect(() => {
    return () => {
      if (listening.current) return;
      useTaste.getState().leave();
      requestAnimationFrame(() => { if (focusLost()) document.querySelector<HTMLElement>('[aria-label="Limpiar el mapa"], [aria-label="Menú"]')?.focus({ preventScroll: true }); });
    };
  }, []);
  const closeMix = useCallback(() => {
    setMixing(false);
    mixButton.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!mixing) return;
    // Escape cierra lo de encima. Sin atajarlo aquí, el atajo general saldría del mapa limpio entero.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeMix();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mixing, closeMix]);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-roam-idle', idle);
    return () => document.documentElement.removeAttribute('data-roam-idle');
  }, [idle]);

  if (!place || !style) return null;
  const setAuto = (on: boolean) => {
    useUi.getState().setRoamAuto(on);
    if (on) useTaste.getState().resume();
    else useTaste.getState().pause();
  };
  const listen = async () => {
    // El fragmento acompaña la espera y se aparta en cuanto suena la primera entera.
    listening.current = true;
    await listenTo(place.id, style, { years: useSettings.getState().mix.years, cross }).catch(() => undefined);
    listening.current = false;
    if (useTaste.getState().on && !useUi.getState().roam) useTaste.getState().leave();
  };
  const whole = () => taste && usePlayer.getState().playList([taste.track], 0, style);
  const playing = status === 'playing';
  const lasts = sound && status !== 'none' ? TASTE : STAY + (sceneNote(place.country, style) ? TO_READ : 0);
  const ready = !sound || playing || status === 'ended' || status === 'none';
  const key = `${place.id}|${style}`;
  const wait = <Wait turn={`${turn}|${key}|${taste?.song.url ?? ''}`} lasts={lasts} on={auto && ready && !covered && (!reading || idle)} heard={playing || status === 'ended'} onEnd={next} />;
  const cover = sound && taste;
  const speaker = sound ? <Volume2 size={phone ? 20 : 17} aria-hidden className={cx(playing && 'text-accent-text')} /> : <VolumeX size={phone ? 20 : 17} aria-hidden />;
  const name = sceneAt(cross ? '' : style, place.name);
  const own = place.region ? undefined : ownName(place.country);

  // Vive fuera de la parada, que se vuelve a montar: un aviso recién nacido no se lee. Avanzando solo, calla.
  const said = <p className="sr-only" aria-live="polite">{auto ? '' : `${style}, ${name}`}</p>;

  const walk = (
    <>
      {canTaste && (phone
        ? <IconButton size="lg" label="Fragmentos de 10 segundos" aria-pressed={sound} onClick={() => useTaste.getState().turn(!sound)}>{speaker}</IconButton>
        : <Button size="lg" aria-pressed={sound} aria-label={sound ? 'Con sonido' : 'Oír 10 segundos'} icon={speaker} onClick={() => useTaste.getState().turn(!sound)}><span className="max-[1180px]:hidden">{sound ? 'Con sonido' : 'Oír 10 segundos'}</span></Button>)}
      <IconButton size="lg" label="Propuesta anterior" disabled={first} onClick={() => useUi.getState().roamStep(-1)}><SkipBack size={18} className="fill-current" /></IconButton>
      <IconButton size="lg" label={auto ? 'Detener el paseo' : 'Seguir el paseo'} onClick={() => setAuto(!auto)}>{auto ? <Pause size={19} className="fill-current" /> : <Play size={19} className="fill-current" />}</IconButton>
      <IconButton size="lg" label="Propuesta siguiente" onClick={next}><SkipForward size={18} className="fill-current" /></IconButton>
    </>
  );
  const listenButton = <Button variant="primary" size="lg" disabled={busy} aria-label={`Escuchar ${style}, ${place.name}`} className={phone ? 'ml-auto' : ''} onClick={() => void listen()}>Escuchar</Button>;
  const title = (
    <div className="roam-title"><motion.h2 variants={TITLE} style={nameWidth(style)} className={cx('headline text-ink', phone ? (style.length > 17 ? 'text-title' : style.length > 10 ? 'text-heading' : 'text-display') : 'text-page')}>{style}</motion.h2></div>
  );

  if (phone) return (
    <section ref={panel} tabIndex={-1} aria-label="Mapa limpio" className="roam-phone">
      {said}
      {wait}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={key} variants={STAGE} initial="away" animate="in" exit="out" className="roam-stop">
          <div className="flex items-center gap-3.5">
            <div className="roam-art" data-heard={playing || undefined}>
              <AnimatePresence mode="wait" initial={false}>
                {cover ? <motion.button key={taste.song.url} type="button" {...COVER} aria-label={`Escuchar entera ${taste.song.title}`} className="size-full" onClick={whole}><Sleeve src={taste.song.art} alt={taste.song.title} /></motion.button>
                  : <motion.div key="bandera" exit={{ opacity: 0 }} className="w-full"><Flag code={place.country} className="w-full" /></motion.div>}
              </AnimatePresence>
            </div>
            <div className="min-w-0 flex-1">
              <motion.button variants={PART} type="button" className="tuned-name" aria-label={`${name}, abrir lugar`} onClick={() => openPlaceId(place.id)}>
                {cover && <Flag code={place.country} className="h-3.5" />}<span className="truncate">{name}</span><ChevronRight size={16} aria-hidden className="shrink-0" />
              </motion.button>
              {title}
              <Heard on={sound} status={status} taste={taste} />
            </div>
          </div>
          <Story place={place} style={style} cross={cross} />
        </motion.div>
      </AnimatePresence>
      <div className="roam-controls -ml-2.5 flex items-center">{walk}{listenButton}</div>
    </section>
  );
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Mapa limpio"
      className="roam"
      onPointerEnter={() => setReading(true)}
      onPointerLeave={() => setReading(false)}
      onFocus={(e) => setReading(e.target !== e.currentTarget && e.target.matches(':focus-visible'))}
      onBlur={() => setReading(false)}
    >
      {said}
      <div className="flex items-center justify-between gap-4">
        <h1 className="sr-only">Mapa limpio</h1>
        <MixButton ref={mixButton} open={mixing} onClick={() => setMixing(!mixing)} />
        <IconButton className="roam-close" data-awake label={mixing ? 'Cerrar la mezcla' : 'Volver a lo que tenías (Esc)'} onClick={() => (mixing ? closeMix() : useUi.getState().leaveRoam())}><X size={18} /></IconButton>
      </div>
      {mixing ? <div className="mt-6 animate-rise"><MixPanel onGo={closeMix} /></div> : <>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={key} variants={STAGE} initial="away" animate="in" exit="out" className="roam-stop">
            {sound && (
              <div className="roam-art" data-heard={playing || undefined}>
                <AnimatePresence>
                  {cover && <motion.button key={taste.song.url} type="button" {...COVER} aria-label={`Escuchar entera ${taste.song.title}`} title="Escuchar entera" onClick={whole}><Record src={taste.song.art} alt={taste.song.title} size={176} out={0.34} spinning={playing} /></motion.button>}
                </AnimatePresence>
              </div>
            )}
            <motion.button variants={PART} type="button" className="roam-place" {...point(place.id)} onClick={() => openPlaceId(place.id)}>
              <Flag code={place.country} className="h-6" /><span>{name}</span>{own && <span className="roam-own">{own}</span>}<ChevronRight size={18} aria-hidden />
            </motion.button>
            {title}
            <Heard on={sound} status={status} taste={taste} />
            <Story place={place} style={style} cross={cross} />
          </motion.div>
        </AnimatePresence>
        <div className="roam-controls mt-6 flex flex-wrap items-center gap-1.5">{listenButton}{walk}</div>
      </>}
      {/* Sigue montada con la mezcla abierta: al cerrarla, la cuenta continúa por donde iba. */}
      <div hidden={mixing}>{wait}</div>
    </section>
  );
}
