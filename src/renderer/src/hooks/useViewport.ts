import { useLayoutEffect, useRef, useState } from 'react';
import { isTouch, inPhoneApp } from '@/platform/device';

/** En Safari el teclado modifica la parte visible de la página sin cambiar innerHeight. */
export function useViewport() {
  useLayoutEffect(() => {
    if (!isTouch && !inPhoneApp) return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    let frame = 0;
    function sync() {
      frame = 0;
      // En una PWA, Safari a veces conserva el alto anterior de visualViewport
      // tras cerrar el teclado. Fuera de la edición manda el alto de CSS.
      // Abierta desde la pantalla de inicio, iOS le resta a la página la barra de estado y la zona de
      // abajo aunque la página las ocupe: quedaba una franja vacía bajo las pestañas.
      const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const tall = innerHeight >= innerWidth;
      const whole = installed ? (tall ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height)) : 0;
      const typing = document.activeElement?.matches('input:not([type=range]):not([readonly]), textarea:not([readonly]), [contenteditable=true]');
      const keyboard = Boolean(typing && vv && Math.abs(vv.scale - 1) < 0.01 && innerHeight - vv.height > 90);
      root.toggleAttribute('data-keyboard', keyboard);
      if (keyboard && vv) {
        root.style.setProperty('--app-height', Math.round(vv.height) + 'px');
        root.style.setProperty('--app-offset', Math.round(vv.offsetTop) + 'px');
      } else {
        if (whole) root.style.setProperty('--app-height', whole + 'px');
        else root.style.removeProperty('--app-height');
        root.style.removeProperty('--app-offset');
        // Al cerrarse el teclado, Safari puede dejar la página corrida hacia arriba.
        if (!typing && (scrollY || (vv && vv.scale === 1 && vv.offsetTop))) scrollTo(0, 0);
      }
    }
    function measure() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    sync();
    window.addEventListener('resize', measure);
    window.addEventListener('pageshow', measure);
    document.addEventListener('visibilitychange', measure);
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    document.addEventListener('focusin', measure);
    document.addEventListener('focusout', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.removeEventListener('pageshow', measure);
      document.removeEventListener('visibilitychange', measure);
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      document.removeEventListener('focusin', measure);
      document.removeEventListener('focusout', measure);
    };
  }, []);
}

/** El alto real, sin el reproductor ni las pestañas, y lo que arriba tapa la barra de estado. */
export function useStageSize(mobile: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, set] = useState({ width: 0, height: 0, safeTop: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !mobile) return;
    const measure = () => {
      // Mientras se escribe, el teclado y la búsqueda tapan el mundo: no se recoloca nada detrás.
      if (el.clientWidth && document.activeElement?.matches('input:not([type=range]), textarea')) return;
      const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
      set((old) => (old.width === el.clientWidth && old.height === el.clientHeight && old.safeTop === safeTop ? old : { width: el.clientWidth, height: el.clientHeight, safeTop }));
    };
    measure();
    const later = () => requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    document.addEventListener('focusout', later);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusout', later);
    };
  }, [mobile]);
  return { ref, ...size };
}
