import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { reducedMotion } from '@/lib/motion';
import type { Phase } from '@/lib/playback';
import { Artwork } from './ui';

/** 33⅓ vueltas por minuto. */
const TURN_MS = 1800;

const motors = new WeakMap<Element, { animation: Animation; rate: number }>();

/** Gira mientras `on`, y arranca y frena con inercia, como un plato. */
function useSpin(on: boolean) {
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
      const animation = el.animate([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], { duration: TURN_MS, iterations: Infinity });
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
  }, [on]);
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
        <div className="vinyl-label">{label ?? <Artwork src={src} videoId={videoId} className="size-full object-cover" />}</div>
      </div>
      <div className="vinyl-sheen" />
      {children}
      <span className="vinyl-spindle" />
    </div>
  );
}

/** La carpeta: la portada entera, con el canto y la boca por donde sale el disco. */
export function Sleeve({ src, videoId, alt, className, children }: { src?: string; videoId?: string; alt: string; className?: string; children?: ReactNode }) {
  const initials = alt.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <div className={cx('sleeve', className)}>
      <Artwork src={src} videoId={videoId} className="size-full object-cover" fallback={<span className="grid size-full place-items-center text-[12.5px] font-medium text-ink-3">{initials}</span>} />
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
  /** Funda genérica, sin portada: lo que lleva escrito la etiqueta. */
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
      <Vinyl src={src} videoId={videoId} spinning={spinning} label={blank && <span className="die-label">{blank}</span>} />
      <div data-flight={flight} className="absolute inset-0">
        {blank ? (
          <div aria-hidden className="sleeve die-cut"><span>{blank}</span></div>
        ) : (
          <Sleeve src={src} videoId={videoId} alt={alt}>{children}</Sleeve>
        )}
      </div>
    </div>
  );
}

/** Radios del surco, en un disco de 100: de la orilla a la etiqueta. */
const LEAD_IN = 48;
const LEAD_OUT = 22.5;

/**
 * El tocadiscos del panel. Lo que suena se lee en el propio disco: el surco recorrido queda
 * encendido y el brazo va donde va la canción.
 */
export function Turntable({ src, videoId, alt, phase, progress }: { src?: string; videoId?: string; alt: string; phase: Phase; progress: number }) {
  const out = phase === 'playing' || phase === 'paused';
  const p = Math.min(1, Math.max(0, progress || 0));
  const needle = LEAD_IN - p * (LEAD_IN - LEAD_OUT);
  return (
    <div className="deck" data-out={out} data-phase={phase}>
      <div className="deck-disc">
        <Vinyl src={src} videoId={videoId} spinning={phase === 'playing'}>
          {out && (
            <svg viewBox="-50 -50 100 100" className="absolute inset-0 size-full -rotate-90">
              <circle r={(LEAD_IN + needle) / 2} fill="none" stroke="var(--accent)" strokeOpacity={0.2} strokeWidth={LEAD_IN - needle} />
              <circle r={needle} fill="none" stroke="var(--accent)" strokeWidth={0.7} />
            </svg>
          )}
        </Vinyl>
      </div>
      <div data-flight="panel" className="deck-sleeve">
        <Sleeve src={src} videoId={videoId} alt={alt} />
      </div>
      {/* El ángulo sale de dónde está el pivote respecto del disco: 92° en la orilla, 117° en la etiqueta. */}
      <div aria-hidden className="deck-arm" style={{ transform: `rotate(${out ? 92 + p * 25.5 : 82}deg)` }}>
        <span />
      </div>
    </div>
  );
}
