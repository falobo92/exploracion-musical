import { useState } from 'react';

/** Quien pide menos movimiento no ve giros ni viajes. */
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

let flying: HTMLElement | null = null;

/**
 * La portada viaja hasta la barra o hasta el panel. Es una copia que vuela por encima: no detiene
 * ni tapa nada, y la canción ya está pedida cuando sale.
 */
export function flyCover(from: Element | null | undefined, to: 'bar' | 'panel') {
  const image = from?.querySelector('img');
  if (!from || !image?.complete || !image.naturalWidth || !from.animate || reducedMotion()) return;
  const start = from.getBoundingClientRect();
  if (!start.width) return;
  // En el siguiente cuadro el destino ya está dibujado.
  requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(`[data-flight="${to}"]`);
    if (!target || target.contains(from)) return;
    const end = target.getBoundingClientRect();
    // Si el panel aún está entrando, se apunta a donde va a quedar.
    // El escritorio entra por el lado y el teléfono desde abajo: se descuentan los dos desplazamientos.
    const sliding = target.closest('[data-slide]');
    const shift = new DOMMatrixReadOnly(sliding ? getComputedStyle(sliding).transform : 'none');
    const x = end.left - shift.m41;
    const y = end.top - shift.m42;
    if (!end.width || y > innerHeight || y + end.height < 0) return;

    flying?.remove();
    const ghost = document.createElement('div');
    flying = ghost;
    ghost.className = 'flight';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.cssText = `left:${x}px;top:${y}px;width:${end.width}px;height:${end.height}px;background-image:url("${image.currentSrc.replace(/"/g, '%22')}")`;
    document.body.appendChild(ghost);
    target.style.opacity = '0';
    const dx = start.left - x;
    const dy = start.top - y;
    const scale = start.width / end.width;
    const land = () => {
      target.style.opacity = '';
      ghost.remove();
    };
    ghost.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
        { transform: `translate(${dx * 0.42}px, ${dy * 0.42 - 26}px) scale(${scale * 0.45 + 0.6}) rotate(-4deg)`, offset: 0.5 },
        { transform: 'none' },
      ],
      { duration: 520, easing: 'cubic-bezier(0.35, 0.1, 0.15, 1)' },
    ).onfinish = land;
    // Con la ventana tapada la animación no avanza: la portada no puede quedar escondida.
    setTimeout(land, 900);
  });
}

/** La entrada según se avance (desde la derecha) o se vuelva (desde la izquierda). */
export function useEnter(depth: number): string {
  const [last, setLast] = useState({ depth, back: false });
  if (last.depth !== depth) setLast({ depth, back: depth < last.depth });
  return last.back ? 'animate-enter-back' : 'animate-enter-next';
}

/** Lo que la barra sigue a la vista al dejar de desplazar. */
const SCROLL_REST = 700;

/** Señala lo que se está desplazando, en toda la app: solo entonces se ve su barra. */
export function markScrolling(): () => void {
  const resting = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  const mark = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    clearTimeout(resting.get(el));
    el.toggleAttribute('data-scrolling', true);
    resting.set(el, setTimeout(() => el.removeAttribute('data-scrolling'), SCROLL_REST));
  };
  document.addEventListener('scroll', mark, { capture: true, passive: true });
  return () => document.removeEventListener('scroll', mark, { capture: true });
}
