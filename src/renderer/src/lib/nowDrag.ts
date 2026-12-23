/**
 * Los gestos del reproductor del teléfono: la cápsula de abajo y la hoja a pantalla completa.
 * Mientras el dedo está apoyado, la pieza es el dedo (sin curva ni resorte); al soltar, decide la distancia o el impulso.
 */
import { animate, motionValue } from 'motion';
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import { reducedMotion } from './motion';

export type Axis = 'x' | 'y';
export interface Sample { t: number; x: number; y: number }

/** Antes de esto no se sabe si es un toque o hacia dónde se arrastra. */
export const SLOP = 10;
/** Distancia (px) o impulso (px/ms) que bastan: en la cápsula, en la portada y al subir o bajar la hoja. */
export const PILL_SWIPE = { distance: 56, speed: 0.35 };
export const COVER_SWIPE = { distance: 72, speed: 0.35 };
export const SHEET_SWIPE = { distance: 80, speed: 0.45 };
/** Cuánto cede lo que no tiene a dónde ir. */
export const BRAKE = 0.25;

export function axisOf(dx: number, dy: number, slop = SLOP): Axis | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
}

export const resist = (distance: number, free: boolean, brake = BRAKE) => (free ? distance : distance * brake);

/**
 * ¿Se completó el gesto hacia donde apunta `sign` (1 o -1)? Vale la distancia o un latigazo,
 * salvo que al soltar ya se estuviera volviendo con fuerza.
 */
export function passed(offset: number, speed: number, sign: 1 | -1, limit: { distance: number; speed: number }): boolean {
  const along = offset * sign;
  const push = speed * sign;
  if (along <= 0 || push < -limit.speed) return false;
  return along > limit.distance || push > limit.speed;
}

/** Deslizar a los lados: hacia la izquierda es la siguiente (1), hacia la derecha la anterior (-1). */
export function swipeStep(dx: number, vx: number, limit: { distance: number; speed: number }): 1 | -1 | 0 {
  if (passed(dx, vx, -1, limit)) return 1;
  return passed(dx, vx, 1, limit) ? -1 : 0;
}

/** Impulso al soltar, en px/ms, con lo de los últimos 100 ms: un dedo que se detuvo ya no lleva impulso. */
export function speedOf(samples: Sample[], window = 100): { vx: number; vy: number } {
  const last = samples.at(-1);
  const first = last && samples.find((s) => last.t - s.t <= window);
  const ms = last && first ? last.t - first.t : 0;
  return ms > 0 ? { vx: (last!.x - first!.x) / ms, vy: (last!.y - first!.y) / ms } : { vx: 0, vy: 0 };
}

interface DragHandlers {
  /** Ya se sabe el eje: desde aquí no es un toque. */
  start?(axis: Axis, dx: number, dy: number): void;
  move(dx: number, dy: number, axis: Axis): void;
  end(dx: number, dy: number, speed: { vx: number; vy: number }, axis: Axis): void;
  /** El sistema se quedó con el gesto: todo vuelve a su sitio. */
  cancel(axis: Axis): void;
}

/**
 * Propiedades para lo que se arrastra. Lo que tenga `data-nodrag` se queda fuera, y un arrastre nunca
 * termina en toque. Los oyentes son pasivos: quien decide qué gesto es de la página es `touch-action`.
 */
export function useDrag(handlers: DragHandlers) {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const dragged = useRef(false);
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => release.current?.(), []);
  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('[data-nodrag]')) return;
      release.current?.();
      dragged.current = false;
      const el = e.currentTarget;
      const { pointerId, clientX, clientY } = e;
      const samples: Sample[] = [{ t: e.timeStamp, x: 0, y: 0 }];
      let axis: Axis | null = null;
      const read = (event: PointerEvent) => {
        const dx = event.clientX - clientX;
        const dy = event.clientY - clientY;
        samples.push({ t: event.timeStamp, x: dx, y: dy });
        if (samples.length > 12) samples.shift();
        return { dx, dy };
      };
      const move = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        const { dx, dy } = read(event);
        if (!axis) {
          axis = axisOf(dx, dy);
          if (!axis) return;
          dragged.current = true;
          // Con ratón, para no perderlo al salir de la pieza. Puede fallar si el puntero ya no existe.
          try { el.setPointerCapture(pointerId); } catch { /* sin captura, los oyentes de la ventana bastan */ }
          latest.current.start?.(axis, dx, dy);
        }
        latest.current.move(dx, dy, axis);
      };
      const stop = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', cancel);
        release.current = null;
      };
      const up = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        stop();
        if (!axis) return;
        const { dx, dy } = read(event);
        latest.current.end(dx, dy, speedOf(samples), axis);
      };
      const cancel = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        stop();
        if (axis) latest.current.cancel(axis);
      };
      addEventListener('pointermove', move, { passive: true });
      addEventListener('pointerup', up, { passive: true });
      addEventListener('pointercancel', cancel, { passive: true });
      release.current = stop;
    },
    onClickCapture(e: MouseEvent) {
      // `detail` 0 es el teclado o un lector de pantalla: eso nunca viene de un arrastre.
      if (!dragged.current || !e.detail) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

/** Cuánto está bajada la hoja, en píxeles: 0 es abierta. La comparten la cápsula, que la sube, y el reproductor. */
export const sheetY = motionValue(typeof window === 'undefined' ? 0 : window.innerHeight);

/** El reproductor se dibuja mientras el dedo lo sube, aunque todavía no esté abierto. */
export const usePeek = create(() => ({ peek: false }));

// funcional: el resorte de la hoja; interrumpible y casi sin rebote.
const SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 0.9 } as const;

/** Lleva algo a su sitio al soltar. Con movimiento reducido, llega sin recorrido. */
export function settle(value: typeof sheetY, to: number, velocity = 0, done?: () => void) {
  if (reducedMotion()) {
    value.jump(to);
    done?.();
    return;
  }
  // funcional: se da por llegado a 2 px, para no esperar la cola invisible del resorte.
  void animate(value, to, { ...SPRING, velocity, restDelta: 2, restSpeed: 40, onComplete: done });
}
