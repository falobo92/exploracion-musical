/** Lo que mide la columna de la izquierda (la misma cuenta que `--column` en la hoja de estilos). */
export const columnWidth = (width: number) => Math.max(360, Math.min(496, width * 0.36 + 12));
/** Alto del globo en el teléfono, por encima de la lista. */
export const phoneGlobe = (height: number, results: boolean) => Math.min(370, Math.round(height * (results ? 0.3 : 0.37)));
