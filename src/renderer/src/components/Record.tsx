import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { CoverSize } from '@/lib/cover';
import { cx } from '@/lib/cx';
import { onSpindle, useDiscCentre } from '@/lib/discCentre';
import { reducedMotion } from '@/lib/motion';
import { Artwork, SleevePrint } from './ui';

/** 33⅓ vueltas por minuto. */
const TURN_MS = 1800;

const motors = new WeakMap<Element, { animation: Animation; rate: number }>();

/** Gira mientras `on`, y arranca y frena con inercia, como un plato. */
function useSpin(on: boolean, turn = TURN_MS) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    const appearing = first.current;
    first.current = false;
    const el = ref.current;
    if (!el?.animate || reducedMotion()) return;
    let motor = motors.get(el);
    if (!motor) {
      if (!on) return;
      const animation = el.animate([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], { duration: turn, iterations: Infinity });
      // Si aparece ya sonando, va a su velocidad.
      motor = { animation, rate: appearing ? 1 : 0 };
      animation.playbackRate = motor.rate;
      motors.set(el, motor);
    }
    const spin = motor;
    const from = spin.rate;
    const to = on ? 1 : 0;
    const span = (on ? 900 : 1700) * Math.abs(to - from);
    const started = performance.now();
    let frame = 0;
    if (on) spin.animation.play();
    const step = (now: number) => {
      const k = span ? Math.min(1, Math.max(0, now - started) / span) : 1;
      spin.rate = from + (to - from) * (on ? k * k * (3 - 2 * k) : 1 - (1 - k) ** 2);
      spin.animation.updatePlaybackRate(spin.rate);
      if (k < 1) frame = requestAnimationFrame(step);
      else if (!on) spin.animation.pause();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [on, turn]);
  return ref;
}

interface VinylProps {
  src?: string;
  videoId?: string;
  spinning?: boolean;
  /** Lo que lleva la etiqueta, si no es la portada. */
  label?: ReactNode;
  className?: string;
  /** Capa fija sobre el disco: lo que no gira con él. */
  children?: ReactNode;
}

/** El disco: los surcos y la etiqueta giran; la luz de la lámpara se queda quieta. */
export function Vinyl({ src, videoId, spinning = false, label, className, children }: VinylProps) {
  const spin = useSpin(spinning);
  return (
    <div aria-hidden className={cx('vinyl', className)}>
      <div ref={spin} className="vinyl-spin">
        <div className="vinyl-label">{label ?? <Artwork src={src} videoId={videoId} size="card" className="size-full object-cover" />}</div>
      </div>
      <div className="vinyl-sheen" />
      {children}
      <span className="vinyl-spindle" />
    </div>
  );
}

/** La foto de un disco con su agujero en el eje: rara vez viene centrada, y girando por la mitad de la foto se bambolea. */
export function DiscPhoto({ src, size, fallback }: { src?: string; size: CoverSize; fallback?: ReactNode }) {
  const centre = useDiscCentre(src);
  // óptico: la foto trae un borde de mesa; un poco más grande, el canto del disco llega al del círculo.
  return <div className="disc-photo" style={onSpindle(centre, 1.06)}><Artwork src={src} size={size} className="size-full object-cover" fallback={fallback} /></div>;
}

/** Un disco de 78 vueltas: la foto del archivo es el disco de verdad, así que gira ella. */
export function Shellac({ src, name, spinning }: { src?: string; name: string; spinning: boolean }) {
  // 60 000 ms entre 78 vueltas.
  const spin = useSpin(spinning, 769);
  return (
    <div aria-hidden className="shellac">
      <div ref={spin} className="size-full"><DiscPhoto src={src} size="full" fallback={<SleevePrint name={name} />} /></div>
      <span className="shellac-shine" />
    </div>
  );
}

/**
 * El disco de un ítem del archivo, ocupando el hueco que le den. Con foto de etiqueta gira ella; una portada va entera
 * en su funda con un vinilo detrás, que asoma por la derecha `out` veces su ancho: quien lo usa le reserva ese sitio.
 */
export function Disc({ art, src, videoId, name, spinning, out = DISC_OUT }: { art: 'label' | 'cover'; src?: string; videoId?: string; name: string; spinning: boolean; out?: number }) {
  if (art === 'label') return <Shellac src={src} name={name} spinning={spinning} />;
  return <div className="disc-cover"><Record src={src} videoId={videoId} alt={name} out={out} spinning={spinning} /></div>;
}

/** Lo que hace falta para que la etiqueta del vinilo llegue a verse fuera de la funda: sin ella no se nota que gira. */
export const DISC_OUT = 0.42;

/** La carpeta: la portada entera, con el canto y la boca por donde sale el disco. */
export function Sleeve({ src, videoId, alt, size = 'card', className, children }: { src?: string; videoId?: string; alt: string; size?: CoverSize; className?: string; children?: ReactNode }) {
  return (
    <div className={cx('sleeve', className)}>
      <Artwork src={src} videoId={videoId} size={size} className="size-full object-cover" fallback={<SleevePrint name={alt} id={videoId} />} />
      {children}
    </div>
  );
}

interface RecordProps {
  src?: string;
  videoId?: string;
  alt: string;
  /** Sin medida, ocupa el ancho que haya. */
  size?: number;
  /** Sin portada propia: lo que va impreso en la funda y en la etiqueta. */
  blank?: ReactNode;
  /** Cuánto asoma el disco (fracción de la carpeta); 0 lo guarda. */
  out?: number;
  spinning?: boolean;
  /** Destino del viaje de la portada. */
  flight?: 'bar' | 'panel';
  className?: string;
  children?: ReactNode;
}

/** Una carpeta de la que asoma su vinilo. */
export function Record({ src, videoId, alt, size, blank, out = 0, spinning, flight, className, children }: RecordProps) {
  return (
    <div className={cx('record', !size && 'aspect-square w-full', className)} data-out={out > 0 || undefined} style={{ width: size, height: size, '--out': `${out * 100}%` } as CSSProperties}>
      <Vinyl src={src} videoId={videoId} spinning={spinning} label={blank} />
      <div data-flight={flight} className="absolute inset-0">
        {blank ? (
          <div aria-hidden className="sleeve">{blank}</div>
        ) : (
          <Sleeve src={src} videoId={videoId} alt={alt} size={size && size <= 96 ? 'row' : 'full'}>{children}</Sleeve>
        )}
      </div>
    </div>
  );
}
