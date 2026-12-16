/**
 * «Intención» de abrir algo: si el cursor se queda un momento encima, se ejecuta `fn`
 * (para precargar sin gastar en cada pasada del mouse). Solo hay un puntero: un único temporizador.
 */
let timer: ReturnType<typeof setTimeout> | undefined;

export function hoverIntent(fn: () => void, delay = 280) {
  return {
    onPointerEnter: () => {
      clearTimeout(timer);
      timer = setTimeout(fn, delay);
    },
    onPointerLeave: () => clearTimeout(timer),
  };
}
