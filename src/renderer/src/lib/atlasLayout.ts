/** Lo que mide la columna de la izquierda (la misma cuenta que `--column` en la hoja de estilos). */
export const columnWidth = (width: number) => Math.max(360, Math.min(496, width * 0.36 + 12)) + Math.max(0, Math.min(144, (width - 1440) * 0.32));

/** Lo que mide el panel de la derecha del escritorio. */
export const PANEL_WIDTH = 440;

/** Desde este ancho caben la columna, el globo entero y un panel a la derecha. Más angosto, el panel tapa la columna y no el mundo. */
export const ROOMY = 1100;

/** El buscador del teléfono con su margen, sin contar la barra de estado. */
export const PHONE_HEADER = 60;

/** Las tres alturas de la hoja del teléfono: solo el título, media pantalla o la lista entera. */
export type Detent = 'peek' | 'half' | 'full';
export const DETENTS: Detent[] = ['peek', 'half', 'full'];
export type SheetHeights = Record<Detent, number>;

/**
 * En vertical el mundo ocupa toda la pantalla y la lista flota encima, en una hoja que se arrastra.
 * En horizontal no hay alto para las dos cosas: van lado a lado.
 */
export function phoneLayout(width: number, height: number, top: number) {
  const split = width >= 640 && width > height;
  const full = Math.max(0, height - top);
  // Media pantalla, siempre que arriba quede mundo suficiente para reconocer un país.
  const half = Math.round(Math.min(height * 0.53, Math.max(0, full - 150)));
  // Con el teclado abierto o una ventana muy baja, solo cabe la lista.
  const floats = !split && half >= 200;
  return { split, mapWidth: split ? Math.round(width * 0.43) : width, floats, full, half: floats ? half : full };
}

/**
 * Radio del mundo entero en el espacio libre del teléfono. A media pantalla asoma un poco por detrás del
 * buscador y de la hoja; con la hoja abajo llena el alto y se sale por los lados, en vez de flotar en el vacío.
 */
export function phoneDisc(width: number, height: number): number {
  const wide = Math.max(width * 0.456, Math.min(height * 0.47, width * 0.62));
  return Math.max(72, Math.min(height * 0.551, wide));
}

/** Con el mundo de protagonista (inicio y tarjetas) se sale de la pantalla por los lados: se mira una región, no una bolita. */
export const vastDisc = (width: number, height: number): number => Math.max(phoneDisc(width, height), Math.min(width * 0.86, height * 0.74));

/** Qué altura toma la hoja al soltarla: la más cercana a donde la llevaba el impulso (px/ms, hacia arriba positivo). */
export function settle(height: number, speed: number, at: SheetHeights): Detent {
  const aim = height + speed * 180;
  return DETENTS.reduce((best, d) => (Math.abs(at[d] - aim) < Math.abs(at[best] - aim) ? d : best));
}

/** Más allá de los topes la hoja cede, pero cada vez menos. */
export function stretch(height: number, at: SheetHeights): number {
  if (height > at.full) return at.full + (height - at.full) * 0.12;
  return height < at.peek ? at.peek - (at.peek - height) * 0.25 : height;
}
