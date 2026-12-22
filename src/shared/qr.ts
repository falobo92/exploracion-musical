/**
 * Un código QR, sin dependencias: modo de bytes, corrección de errores M (se lee aunque falte un 15 %) y
 * versiones 1 a 10 (hasta 213 bytes). Sobra para la dirección que se lee desde el teléfono.
 * Sigue la norma ISO/IEC 18004.
 */

/** Por versión, con corrección M: bytes de corrección por bloque, y bloques [cuántos, bytes de datos]. */
const BLOCKS: Array<[number, Array<[number, number]>]> = [
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [22, [[2, 38], [2, 39]]],
  [22, [[3, 36], [2, 37]]],
  [26, [[4, 43], [1, 44]]],
];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const times = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** Reed-Solomon sobre GF(256). */
function correction(data: number[], length: number): number[] {
  let generator = [1];
  for (let i = 0; i < length; i++) {
    const next = [...generator, 0];
    generator.forEach((c, j) => (next[j + 1] ^= times(c, EXP[i])));
    generator = next;
  }
  const rest = [...data, ...new Array<number>(length).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i];
    if (factor) generator.forEach((c, j) => (rest[i + j] ^= times(c, factor)));
  }
  return rest.slice(data.length);
}

/** Resto de dividir `value` (corrido) por el polinomio: así protege la norma el formato y la versión. */
function check(value: number, polynomial: number, bits: number): number {
  let rest = value << bits;
  for (let i = 31 - Math.clz32(rest); i >= bits; i = 31 - Math.clz32(rest)) rest ^= polynomial << (i - bits);
  return (value << bits) | rest;
}

const MASKS: Array<(y: number, x: number) => boolean> = [
  (y, x) => (y + x) % 2 === 0,
  (y) => y % 2 === 0,
  (_, x) => x % 3 === 0,
  (y, x) => (y + x) % 3 === 0,
  (y, x) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (y, x) => ((y * x) % 2) + ((y * x) % 3) === 0,
  (y, x) => (((y * x) % 2) + ((y * x) % 3)) % 2 === 0,
  (y, x) => (((y + x) % 2) + ((y * x) % 3)) % 2 === 0,
];

/** Cuánto cuesta leer un dibujo: rachas, manchas, falsas esquinas y desequilibrio. Gana la máscara más barata. */
function penalty(grid: boolean[][]): number {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    const text = line.map((on) => (on ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= size; i++) {
      const part = text.slice(i, i + 11);
      if (part === '10111010000' || part === '00001011101') score += 40;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (grid[y][x]) dark++;
      if (y && x && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}

/** El dibujo, fila por fila: `true` es negro. Sin el margen blanco, que hay que dejar alrededor (4 módulos). */
export function qrMatrix(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const version = BLOCKS.findIndex(([, groups], i) => groups.reduce((n, [count, size]) => n + count * size, 0) * 8 >= 4 + (i < 9 ? 8 : 16) + bytes.length * 8) + 1;
  if (!version) throw new Error('Texto demasiado largo para el código QR.');
  const [eccLength, groups] = BLOCKS[version - 1];
  const capacity = groups.reduce((n, [count, size]) => n + count * size, 0);

  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // Los bloques van entrelazados: una mancha estropea un poco de cada uno, no uno entero.
  const blocks: number[][] = [];
  let at = 0;
  for (const [count, size] of groups) for (let i = 0; i < count; i++) blocks.push(data.slice(at, (at += size)));
  const ecc = blocks.map((block) => correction(block, eccLength));
  const interleave = (list: number[][]) => Array.from({ length: Math.max(...list.map((b) => b.length)) }, (_, i) => list.flatMap((b) => (i < b.length ? [b[i]] : []))).flat();
  const stream = [...interleave(blocks), ...interleave(ecc)].flatMap((b) => Array.from({ length: 8 }, (_, i) => Boolean((b >> (7 - i)) & 1)));

  const size = version * 4 + 17;
  const base = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
  const set = (y: number, x: number, on: boolean) => {
    if (y >= 0 && x >= 0 && y < size && x < size) base[y][x] = on;
  };
  for (const [cy, cx] of [[3, 3], [3, size - 4], [size - 4, 3]]) {
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const ring = Math.max(Math.abs(y), Math.abs(x));
        set(cy + y, cx + x, ring !== 2 && ring !== 4);
      }
    }
  }
  for (const cy of ALIGN[version - 1]) {
    for (const cx of ALIGN[version - 1]) {
      if (base[cy][cx] !== null) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cy + y, cx + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    base[6][i] ??= i % 2 === 0;
    base[i][6] ??= i % 2 === 0;
  }
  if (version >= 7) {
    const info = check(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const on = Boolean((info >> i) & 1);
      set(Math.floor(i / 3), size - 11 + (i % 3), on);
      set(size - 11 + (i % 3), Math.floor(i / 3), on);
    }
  }
  const format = (grid: Array<Array<boolean | null>>, mask: number) => {
    // Corrección M = 00.
    const info = check(mask, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const on = Boolean((info >> i) & 1);
      if (i < 6) grid[i][8] = on;
      else if (i < 8) grid[i + 1][8] = on;
      else if (i === 8) grid[8][7] = on;
      else grid[8][14 - i] = on;
      if (i < 8) grid[8][size - 1 - i] = on;
      else grid[size - 15 + i][8] = on;
    }
    grid[size - 8][8] = true;
  };
  format(base, 0);

  let best: boolean[][] | null = null;
  let cheapest = Infinity;
  MASKS.forEach((flip, mask) => {
    const grid = base.map((row) => [...row]);
    let next = 0;
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let i = 0; i < size; i++) {
        const y = up ? size - 1 - i : i;
        for (const x of [right, right - 1]) if (base[y][x] === null) grid[y][x] = (stream[next++] ?? false) !== flip(y, x);
      }
    }
    format(grid, mask);
    const score = penalty(grid as boolean[][]);
    if (score < cheapest) {
      cheapest = score;
      best = grid as boolean[][];
    }
  });
  return best!;
}

/** El mismo dibujo como trazado SVG, en unidades de un módulo. */
export function qrPath(matrix: boolean[][]): string {
  return matrix.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
}
