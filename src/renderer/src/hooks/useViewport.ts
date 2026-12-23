import { useLayoutEffect, useRef, useState } from 'react';
import { isTouch, inPhoneApp } from '@/platform/device';

/**
 * Abierta desde la pantalla de inicio, iOS 26 entrega la página más corta que la pantalla, en lo que mide
 * la barra de estado, y corta lo que se dibuje más abajo (WebKit 313800). Devuelve cuánto falta: esa franja
 * ya aparta las pestañas de la barra de inicio, así que se descuenta del margen inferior.
 */
export function missingStrip(): number {
  if ((navigator as Navigator & { standalone?: boolean }).standalone !== true) return 0;
  const tall = innerHeight >= innerWidth;
  const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
  // Una ventana que no ocupa el ancho (iPad dividido) o un teclado no son esta franja.
  if (Math.abs(innerWidth - (tall ? short : long)) > 1) return 0;
  const missing = Math.round((tall ? long : short) - innerHeight);
  return missing > 0 && missing <= 100 ? missing : 0;
}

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
      const typing = document.activeElement?.matches('input:not([type=range]):not([readonly]), textarea:not([readonly]), [contenteditable=true]');
      const keyboard = Boolean(typing && vv && Math.abs(vv.scale - 1) < 0.01 && innerHeight - vv.height > 90);
      root.toggleAttribute('data-keyboard', keyboard);
      if (!keyboard) {
        const missing = missingStrip();
        root.toggleAttribute('data-short', missing > 0);
        root.style.setProperty('--missing', missing + 'px');
      }
      if (keyboard && vv) {
        root.style.setProperty('--app-height', Math.round(vv.height) + 'px');
        root.style.setProperty('--app-offset', Math.round(vv.offsetTop) + 'px');
      } else {
        root.style.removeProperty('--app-height');
        root.style.removeProperty('--app-offset');
        // Al cerrarse el teclado, Safari puede dejar la página corrida hacia arriba.
        if (!typing && (scrollY || (vv && vv.scale === 1 && vv.offsetTop))) scrollTo(0, 0);
      }
    }
    function measure() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    sync();
    // iOS puede entregar la pantalla entera un momento después de abrir, a veces sin avisar con `resize`.
    const grown = new ResizeObserver(measure);
    const app = document.getElementById('root');
    if (app) grown.observe(app);
    window.addEventListener('resize', measure);
    window.addEventListener('pageshow', measure);
    document.addEventListener('visibilitychange', measure);
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    document.addEventListener('focusin', measure);
    document.addEventListener('focusout', measure);
    return () => {
      cancelAnimationFrame(frame);
      grown.disconnect();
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
