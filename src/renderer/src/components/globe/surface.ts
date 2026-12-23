/**
 * Los lienzos 2D del globo se preparan en cada pintado, a partir de lo que tienen de verdad.
 * iOS puede devolver un contexto a su estado inicial (al purgar memoria en segundo plano) sin que
 * cambie ningún tamaño: la escala de la pantalla se perdía y los nombres salían a la mitad, corridos
 * arriba a la izquierda, sobre una Tierra bien puesta.
 */

export const pixelRatio = () => Math.min(2, window.devicePixelRatio || 1);

/** El contexto listo para dibujar en píxeles CSS. Solo reserva memoria si el tamaño cambió. */
export function surface(canvas: HTMLCanvasElement, width: number, height: number, ratio: number): CanvasRenderingContext2D | null {
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}
