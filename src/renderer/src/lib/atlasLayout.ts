/** Lo que mide la columna de la izquierda (la misma cuenta que `--column` en la hoja de estilos). */
export const columnWidth = (width: number) => Math.max(360, Math.min(496, width * 0.36 + 12));

export const PHONE_HEADER = 50;

/** El mapa comparte el alto con la lista en vertical y el ancho en horizontal. */
export function phoneLayout(width: number, height: number, results: boolean) {
  const split = width >= 640 && width > height;
  const mapWidth = split ? Math.round(width * 0.43) : width;
  const room = Math.max(0, height - PHONE_HEADER);
  const mapHeight = split ? height : PHONE_HEADER + Math.round(Math.max(0,
    Math.min(results ? 200 : 282, room * (results ? 0.31 : 0.39), room - 265)));
  return { split, mapWidth, mapHeight, fits: mapHeight >= PHONE_HEADER + 144 };
}
