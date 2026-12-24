import type { PassportStop } from '@/lib/passport';

/** Las cuentas de los pasaportes, sin dibujar nada: cuántos caben, de qué tamaño y en qué fecha. */

/** Columna, fila, ancho y alto en casillas. */
export type Cell = [column: number, row: number, wide: number, high: number];

/** Con muchos países, el segundo más oído va en diagonal con el primero: la hoja no pesa de un lado. */
const FULL: Record<number, Cell[]> = {
  4: [[0, 0, 2, 2], [2, 2, 2, 2], [2, 0, 1, 1], [3, 0, 1, 1], [2, 1, 1, 1], [3, 1, 1, 1], [0, 2, 1, 1], [1, 2, 1, 1], [0, 3, 1, 1], [1, 3, 1, 1]],
  5: [[0, 0, 2, 2], [2, 1, 2, 2], [2, 0, 1, 1], [3, 0, 1, 1], [0, 2, 1, 1], [1, 2, 1, 1], [0, 3, 1, 1], [1, 3, 1, 1], [2, 3, 1, 1], [3, 3, 1, 1], [0, 4, 1, 1], [1, 4, 1, 1], [2, 4, 1, 1], [3, 4, 1, 1]],
};
/** Con pocos, sellos más grandes que llenan la misma hoja. */
const FEW: Record<number, Record<number, Array<[number, number]>>> = {
  4: { 1: [[4, 4]], 2: [[4, 2], [4, 2]], 3: [[4, 2], [2, 2], [2, 2]] },
  5: { 1: [[4, 5]], 2: [[4, 3], [4, 2]], 3: [[4, 3], [2, 2], [2, 2]], 4: [[4, 2], [4, 2], [2, 1], [2, 1]], 5: [[4, 2], [2, 2], [2, 2], [2, 1], [2, 1]] },
};

/** Los sellos de una hoja de cuatro columnas, sin huecos y del más oído al que menos. */
export function stampCells(count: number, rows: 4 | 5): Cell[] {
  const full = FULL[rows];
  if (count >= full.length) return full;
  let sizes = FEW[rows][count];
  if (!sizes) {
    // `big` de 2×2 y `wide` de 2×1: los que hacen falta para que el resto, de 1×1, llene la hoja justa.
    const spare = rows * 4 - count;
    const [big, wide] = [Math.floor(spare / 3), spare % 3];
    sizes = Array.from({ length: count }, (_, i) => (i < big ? [2, 2] : i < big + wide ? [2, 1] : [1, 1]));
  }
  const taken = Array.from({ length: rows }, () => [false, false, false, false]);
  return sizes.map(([wide, high]): Cell => {
    for (let row = 0; row + high <= rows; row++) for (let column = 0; column + wide <= 4; column++) {
      const spots = Array.from({ length: wide * high }, (_, i) => [row + Math.floor(i / wide), column + (i % wide)]);
      if (spots.some(([r, k]) => taken[r][k])) continue;
      for (const [r, k] of spots) taken[r][k] = true;
      return [column, row, wide, high];
    }
    throw new Error('No caben los sellos.');
  });
}

const POSTER_ROWS = [1, 2, 3, 3, 3, 4, 4, 4];
export const POSTER_MOST = POSTER_ROWS.reduce((a, b) => a + b);
/** Cuántos nombres van en cada renglón del cartel: nunca menos que en el de arriba. */
export function posterRows(count: number): number[] {
  const wanted = Math.min(count, POSTER_MOST);
  const rows: number[] = [];
  let sum = 0;
  for (const n of POSTER_ROWS) {
    if (sum >= wanted) break;
    rows.push(n);
    sum += n;
  }
  while (sum > wanted) {
    let i = rows.length - 1;
    while (i > 0 && rows[i] <= rows[i - 1]) i--;
    rows[i]--;
    sum--;
  }
  return rows;
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export function dayLabel(time: number, year = true): string {
  const date = new Date(time);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year ? ` ${date.getFullYear()}` : ''}`;
}

/** Los doce meses que terminan en el de hoy: la vuelta del disco. */
export function yearTurn(now: number): { from: number; to: number; months: Array<{ name: string; from: number; to: number }> } {
  const date = new Date(now);
  const edge = (i: number) => new Date(date.getFullYear(), date.getMonth() - 11 + i, 1).getTime();
  const months = Array.from({ length: 12 }, (_, i) => ({ name: MONTHS[new Date(edge(i)).getMonth()], from: edge(i), to: edge(i + 1) }));
  return { from: edge(0), to: edge(12), months };
}

/** «Y 3 más: Perú, Cuba y Fiyi», o los cuatro primeros y puntos. */
export function othersLine(left: Array<Pick<PassportStop, 'name'>>): string {
  if (!left.length) return '';
  const names = left.slice(0, 4).map((stop) => stop.name);
  const list = left.length > 4 ? `${names.join(', ')}…` : names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
  return `Y ${left.length} más: ${list}`;
}

/** Lo que dice la franja de abajo del pasaporte: los países y sus escuchas, en 40 letras por renglón. */
export function machineLines(stops: PassportStop[], years: number[]): [string, string] {
  const cells: string[] = [];
  for (const stop of stops) {
    const next = [...cells, `${stop.code}${stop.plays}`];
    // Un país a medias se leería como otro número.
    if (next.join('<').length > 40) break;
    cells.push(next[next.length - 1]);
  }
  const head = `P<ATLAS<SONICO<<${years.join('<')}<<${stops.length}<${stops.length === 1 ? 'PAIS' : 'PAISES'}`;
  return [head.padEnd(40, '<').slice(0, 40), cells.join('<').padEnd(40, '<')];
}
