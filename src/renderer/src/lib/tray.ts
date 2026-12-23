/** Lo que mide cada carátula de la bandeja y lo que la separa. */
const GAP = 6;
export const PAD = 10;
/** La línea con el nombre de la canción señalada. */
export const FOOT = 46;
/** Entre la pila y su bandeja. */
export const BRIDGE = 10;

interface Box { left: number; top: number; right: number; bottom: number }

export interface Tray { cell: number; gap: number; columns: number; width: number; height: number; left: number; top: number; side: 'left' | 'right' }

/** Entre cuadrada y apaisada, la que deja menos huecos en la última fila: una carátula suelta parece un error. */
function evenColumns(count: number): number {
  const holes = (columns: number) => Math.ceil(count / columns) * columns - count;
  let best = Math.ceil(Math.sqrt(count * 1.7));
  for (let columns = best - 1; columns >= Math.max(3, Math.floor(Math.sqrt(count))); columns--) if (holes(columns) < holes(best)) best = columns;
  return best;
}

/** La mayor que cabe en ese ancho y ese alto. Cuantas más carátulas, más chicas. */
function fit(count: number, wide: number, tall: number) {
  for (const cell of [76, 64, 56, 46, 38, 30]) {
    const fits = Math.max(1, Math.floor((wide - PAD * 2 + GAP) / (cell + GAP)));
    const columns = Math.min(count, fits, evenColumns(count));
    const rows = Math.ceil(count / columns);
    const size = { cell, gap: GAP, columns, width: columns * (cell + GAP) - GAP + PAD * 2, height: rows * (cell + GAP) - GAP + PAD * 2 + FOOT };
    // Ni gigante con pocas ni un muro que tape el mundo con muchas.
    if (cell === 30 || (size.height <= Math.min(tall, 380) && size.width <= Math.min(wide, 460))) return size;
  }
  throw new Error('Sin medidas para la bandeja');
}

/**
 * Dónde se despliega una pila para que se vean todas sus carátulas, sin salirse del mapa. De los dos lados gana el
 * que las muestra más grandes y, si da igual, el que tapa menos pilas vecinas: a esas también se quiere llegar.
 * `left` y `top` van medidos desde la pila.
 */
export function layTray(count: number, pin: Box, room: Box, others: Box[] = []): Tray {
  const trays = (['right', 'left'] as const).map((side) => {
    const wide = side === 'right' ? room.right - pin.right - BRIDGE : pin.left - room.left - BRIDGE;
    const size = fit(count, wide, room.bottom - room.top);
    const left = side === 'right' ? pin.right + BRIDGE : pin.left - BRIDGE - size.width;
    const top = Math.max(room.top, Math.min(room.bottom - size.height, (pin.top + pin.bottom - size.height) / 2));
    const over = others.filter((o) => o.left < left + size.width && o.right > left && o.top < top + size.height && o.bottom > top).length;
    return { tray: { ...size, side, left: left - pin.left, top: top - pin.top }, over, spare: wide - size.width };
  });
  const [a, b] = trays;
  if (Math.min(a.spare, b.spare) < 0) return (a.spare >= b.spare ? a : b).tray;
  return (b.tray.cell - a.tray.cell || a.over - b.over || b.spare - a.spare) > 0 ? b.tray : a.tray;
}
