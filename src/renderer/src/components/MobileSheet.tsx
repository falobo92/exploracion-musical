import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pause, Play } from '@/components/icons';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { settle, stretch, type Detent, type SheetHeights } from '@/lib/atlasLayout';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';

/** Lo que el armazón sabe del espacio: la hoja solo se mueve si flota sobre el mundo. */
export const PhoneArea = createContext<{ floats: boolean; full: number; half: number }>({ floats: false, full: 0, half: 0 });

const Slot = createContext<HTMLElement | null>(null);

/** Indica si el componente se renderiza dentro de una hoja móvil. */
export const useInSheet = () => Boolean(useContext(Slot));

/** El título de lo que hay en la hoja. Va en su cabecera: se ve en las tres alturas y desde ahí se arrastra. */
export function SheetHead({ children }: { children: ReactNode }) {
  const slot = useContext(Slot);
  return slot ? createPortal(children, slot) : null;
}

/** Nombre, detalle y el botón de escuchar: la misma cabecera para una lista, un país o una ciudad. */
export function SheetTitle({ title, detail, list, disabled, onPlay, aside }: { title: string; detail?: ReactNode; /** La cola que suena si se pulsa: con ella, el botón también pausa. */ list?: string; disabled?: boolean; onPlay?: () => void; aside?: ReactNode }) {
  const mine = usePlayer((s) => Boolean(list) && s.label === list && s.queue.length > 0);
  const playing = usePlayer((s) => mine && s.wants);
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <h1 style={nameWidth(title)} className={cx('sheet-name headline text-ink', title.length > 24 && 'sheet-name-long')}>{title}</h1>
        {detail && <div className="num mt-1 line-clamp-2 text-label text-ink-3">{detail}</div>}
      </div>
      {aside}
      {onPlay && (
        <button type="button" disabled={disabled} aria-label={playing ? 'Pausar' : 'Escuchar'} onClick={() => (mine ? usePlayer.getState().toggle() : onPlay())}
          className="grid size-[52px] shrink-0 place-items-center rounded-full bg-cta text-cta-ink transition-transform active:scale-95 disabled:opacity-50">
          {playing ? <Pause size={21} className="fill-current" /> : <Play size={21} className="ml-0.5 fill-current" />}
        </button>
      )}
    </div>
  );
}

/** Impulso de los últimos toques, en píxeles por milisegundo. */
function pace() {
  let points: Array<{ y: number; at: number }> = [];
  return {
    add: (y: number, at: number) => { points = [...points.filter((p) => at - p.at < 90), { y, at }]; },
    speed: () => {
      const [a, b] = [points[0], points[points.length - 1]];
      return !a || b.at - a.at < 8 ? 0 : (a.y - b.y) / (b.at - a.at);
    },
  };
}

/**
 * La hoja del teléfono: el mundo queda detrás y la lista sube o baja con el dedo. Mientras no esté
 * arriba del todo, arrastrar la lista mueve la hoja; una vez arriba, la lista se desplaza.
 */
export function MobileSheet({ label, resetKey, className, children }: { label: string; /** Al cambiar, la lista vuelve al principio. */ resetKey?: string; className?: string; children: ReactNode }) {
  const area = useContext(PhoneArea);
  const { floats, full, half } = area;
  const detent = useUi((s) => s.sheet);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [head, setHead] = useState(0);
  const sheet = useRef<HTMLElement>(null);
  const cap = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const peek = Math.min(head + 6, half);
  const at: SheetHeights = { peek, half, full };
  const shown = floats ? at[detent] : full;
  const live = useRef({ at, detent, floats });
  live.current = { at, detent, floats };

  useLayoutEffect(() => {
    const el = cap.current;
    if (!el) return;
    const measure = () => setHead(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // El mundo se centra en lo que la hoja deja libre. Con ella arriba no se ve: conserva el encuadre.
  useLayoutEffect(() => {
    if (floats && head) useUi.getState().setSheetRoom(detent === 'peek' ? peek : half);
    else if (!floats) useUi.getState().setSheetRoom(0);
  }, [floats, head, detent, peek, half]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [resetKey]);

  useEffect(() => {
    const el = sheet.current;
    const list = scroller.current;
    if (!el || !list) return;
    let from: { x: number; y: number; height: number; top: number; cap: boolean } | null = null;
    let mode: 'sheet' | 'list' | null = null;
    let run = pace();
    let height = 0;
    const begin = (x: number, y: number, target: EventTarget | null) => {
      if (!live.current.floats) return;
      from = { x, y, height: live.current.at[live.current.detent], top: list.scrollTop, cap: Boolean(cap.current?.contains(target as Node)) };
      mode = null;
      run = pace();
    };
    /** Devuelve si el gesto es de la hoja. */
    const drag = (x: number, y: number, time: number): boolean => {
      if (!from) return false;
      const up = from.y - y;
      if (!mode) {
        if (Math.hypot(x - from.x, up) < 5) return false;
        const sideways = Math.abs(x - from.x) > Math.abs(up);
        mode = !sideways && (from.cap || (up > 0 ? live.current.detent !== 'full' : from.top <= 0)) ? 'sheet' : 'list';
        if (mode === 'sheet') {
          el.dataset.dragging = '';
          useUi.getState().setSheetMoving(true);
        }
      }
      if (mode !== 'sheet') return false;
      run.add(y, time);
      const { at } = live.current;
      const wanted = from.height + up;
      height = stretch(wanted, at);
      el.style.transform = `translate3d(0, ${at.full - height}px, 0)`;
      // Si llega arriba y el dedo sigue, la lista continúa el gesto.
      if (!from.cap) list.scrollTop = Math.max(0, wanted - at.full);
      return true;
    };
    const end = () => {
      if (mode === 'sheet') {
        const next = settle(height, run.speed(), live.current.at);
        delete el.dataset.dragging;
        // El navegador anima desde donde quedó el dedo.
        void el.offsetHeight;
        el.style.transform = `translate3d(0, ${live.current.at.full - live.current.at[next]}px, 0)`;
        useUi.getState().setSheetMoving(false);
        useUi.getState().setSheet(next);
      }
      from = null;
      mode = null;
    };
    const touchStart = (e: TouchEvent) => (e.touches.length === 1 ? begin(e.touches[0].clientX, e.touches[0].clientY, e.target) : end());
    const touchMove = (e: TouchEvent) => {
      if (drag(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp) && e.cancelable) e.preventDefault();
    };
    // Con ratón (ventana angosta en el computador) se arrastra desde la cabecera.
    const mouseMove = (e: PointerEvent) => void drag(e.clientX, e.clientY, e.timeStamp);
    const mouseUp = () => {
      // Soltar después de arrastrar no es pulsar lo que quedó debajo.
      if (mode === 'sheet') {
        const swallow = (e: MouseEvent) => e.stopPropagation();
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      }
      end();
      window.removeEventListener('pointermove', mouseMove);
    };
    const mouseDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button || !cap.current?.contains(e.target as Node)) return;
      begin(e.clientX, e.clientY, e.target);
      window.addEventListener('pointermove', mouseMove);
      window.addEventListener('pointerup', mouseUp, { once: true });
    };
    el.addEventListener('touchstart', touchStart, { passive: true });
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('pointerdown', mouseDown);
    return () => {
      el.removeEventListener('touchstart', touchStart);
      el.removeEventListener('touchmove', touchMove);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      el.removeEventListener('pointerdown', mouseDown);
      window.removeEventListener('pointermove', mouseMove);
      window.removeEventListener('pointerup', mouseUp);
      useUi.getState().setSheetMoving(false);
    };
  }, []);

  const go = (next: Detent) => useUi.getState().setSheet(next);
  return (
    <section
      ref={sheet}
      aria-label={label}
      data-floats={floats || undefined}
      data-detent={detent}
      className={cx('phone-sheet atlas-column pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col bg-paper', className)}
      style={{ height: full, transform: floats ? `translate3d(0, ${full - shown}px, 0)` : undefined }}
    >
      <div ref={cap} className="sheet-cap shrink-0">
        {floats && (
          <button
            type="button"
            className="sheet-grip"
            aria-label={detent === 'full' ? 'Bajar la lista y ver el mundo' : 'Subir la lista'}
            aria-expanded={detent !== 'peek'}
            onClick={() => go(detent === 'half' ? 'full' : 'half')}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              e.stopPropagation();
              go(e.key === 'ArrowUp' ? (detent === 'peek' ? 'half' : 'full') : detent === 'full' ? 'half' : 'peek');
            }}
          ><span aria-hidden /></button>
        )}
        <div ref={setSlot} />
      </div>
      <div
        ref={scroller}
        data-scroll
        tabIndex={0}
        aria-label={label}
        // Con teclado, lo enfocado bajo el borde de la pantalla sube con la hoja.
        onFocus={(e) => {
          if (floats && detent !== 'full' && e.target !== e.currentTarget && e.target.matches(':focus-visible')
            && e.target.getBoundingClientRect().bottom > (sheet.current?.parentElement?.getBoundingClientRect().bottom ?? Infinity)) go('full');
        }}
        // Con la hoja a medias, lo que queda bajo el borde también se puede alcanzar.
        style={{ paddingBottom: full - shown + 28 }}
        className="min-h-0 flex-1 overflow-y-auto px-[18px] focus-visible:outline-offset-[-3px]"
      >
        <Slot value={slot}>{children}</Slot>
      </div>
    </section>
  );
}
