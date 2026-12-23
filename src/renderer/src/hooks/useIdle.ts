import { useEffect, useState } from 'react';

const AFTER = 5000;

/**
 * Nadie toca nada desde hace un rato. El toque que despierta la pantalla solo la despierta, como en un televisor:
 * ni pulsa lo que hay debajo ni agarra el globo. Lo que lleva `data-awake` sigue a la vista y responde a la primera.
 */
export function useIdle(on: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!on) return setIdle(false);
    let timer = 0;
    let asleep = false;
    let swallow = false;
    let last = { x: 0, y: 0 };
    const sleep = () => {
      // Con el teclado en un botón, apagarlo dejaría el foco en algo que no se ve.
      if (document.activeElement?.matches(':is(a, button, input):focus-visible')) return wake();
      asleep = true;
      setIdle(true);
    };
    const wake = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sleep, AFTER);
      if (!asleep) return;
      asleep = false;
      setIdle(false);
    };
    const move = (e: PointerEvent) => {
      // Al cambiar lo que hay debajo, algunos navegadores avisan un movimiento que no hubo.
      if (e.pointerType === 'mouse' && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 4) return;
      last = { x: e.clientX, y: e.clientY };
      wake();
    };
    const down = (e: PointerEvent) => {
      swallow = asleep && e.pointerType !== 'mouse' && !(e.target as Element | null)?.closest?.('[data-awake]');
      wake();
      if (swallow) e.stopPropagation();
    };
    const click = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    wake();
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', wake, true);
    window.addEventListener('wheel', wake, { capture: true, passive: true });
    window.addEventListener('focusin', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', wake, true);
      window.removeEventListener('wheel', wake, { capture: true });
      window.removeEventListener('focusin', wake);
    };
  }, [on]);
  return idle;
}
