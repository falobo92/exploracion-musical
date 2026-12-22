import { useLayoutEffect, useRef, useState } from 'react';
import { isTouch } from '@/platform/device';

/** En Safari el teclado modifica la parte visible de la página sin cambiar innerHeight. */
export function useViewport() {
  useLayoutEffect(() => {
    if (!isTouch) return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    let frame = 0;
    function sync() {
      frame = 0;
      // No interferir con el zoom de accesibilidad.
      if (vv && Math.abs(vv.scale - 1) > 0.01) return;
      const height = Math.round(vv?.height ?? innerHeight);
      const typing = document.activeElement?.matches('input:not([type=range]), textarea, [contenteditable=true]');
      root.toggleAttribute('data-keyboard', Boolean(typing && innerHeight - height > 90));
      root.style.setProperty('--app-height', height + 'px');
      root.style.setProperty('--app-offset', Math.round(vv?.offsetTop ?? 0) + 'px');
    }
    function measure() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    sync();
    window.addEventListener('resize', measure);
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    document.addEventListener('focusin', measure);
    document.addEventListener('focusout', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      document.removeEventListener('focusin', measure);
      document.removeEventListener('focusout', measure);
    };
  }, []);
}

/** El alto real ya descuenta la zona segura, el reproductor y las pestañas. */
export function useStageSize(mobile: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, set] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !mobile) return;
    const measure = () => set({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mobile]);
  return { ref, ...size };
}
