/** La letra de las imágenes. Lo que mide se recibe de fuera (`Width`): así se prueba sin pantalla. */

export type Ctx = CanvasRenderingContext2D;

export interface Type {
  size: number;
  weight?: number;
  /** Ancho de Archivo, de 62 a 125. */
  w?: number;
  /** Interletrado, en partes del cuerpo. */
  track?: number;
  color?: string;
  align?: CanvasTextAlign;
}
export type Width = (text: string, type: Type) => number;

/** El canvas solo admite anchos con nombre. */
const STRETCH: Array<[number, string]> = [[62, 'extra-condensed'], [75, 'condensed'], [87, 'semi-condensed'], [100, 'normal'], [112, 'semi-expanded'], [125, 'expanded']];
export const WIDTHS = STRETCH.map(([w]) => w);
const FAMILY = '"Archivo Variable", Archivo, system-ui, sans-serif';

/** Los cuerpos grandes van más prietos. */
const trackAt = (size: number) => (size >= 44 ? -0.026 : 0);

export function font(c: Ctx, { size, weight = 500, w = 100, track = trackAt(size) }: Type): void {
  const stretch = STRETCH.reduce((a, b) => (Math.abs(b[0] - w) < Math.abs(a[0] - w) ? b : a))[1];
  // El ancho va dentro de `font`, y no en `fontStretch`: Safari no conoce esa propiedad.
  c.font = `${stretch} ${weight} ${size}px ${FAMILY}`;
  c.letterSpacing = `${(track * size).toFixed(2)}px`;
}

export const widthIn = (c: Ctx): Width => (text, type) => {
  font(c, type);
  return c.measureText(text).width;
};

export function write(c: Ctx, text: string, x: number, y: number, type: Type): void {
  font(c, type);
  c.textAlign = type.align ?? 'left';
  c.textBaseline = 'alphabetic';
  if (type.color) c.fillStyle = type.color;
  c.fillText(text, x, y);
  c.textAlign = 'left';
}

/** El cuerpo con el que el texto mide justo `room`. */
export const fit = (width: Width, text: string, type: Type, room: number, max = Infinity): number => Math.min(max, (type.size * room) / (width(text, type) || 1));

/** Recorta por el final, con puntos suspensivos, hasta que quepa. */
export function clip(text: string, type: Type, room: number, width: Width): string {
  if (width(text, type) <= room) return text;
  const letters = [...text];
  while (letters.length && width(`${letters.join('').trimEnd()}…`, type) > room) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** Parte en renglones por palabras; una palabra más ancha que el renglón se corta donde llegue. */
export function wrapLines(text: string, type: Type, room: number, width: Width): string[] {
  const lines: string[] = [];
  let line = '';
  // Solo los espacios normales: el duro está para que no se parta ahí.
  for (let word of text.split(/[ \t\n]+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (width(joined, type) <= room) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    while (width(word, type) > room && [...word].length > 1) {
      const letters = [...word];
      let n = letters.length - 1;
      while (n > 1 && width(letters.slice(0, n).join(''), type) > room) n--;
      lines.push(letters.slice(0, n).join(''));
      word = letters.slice(n).join('');
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Un renglón: primero se angosta, luego se achica hasta `least` y, si aún no cabe, acaba en puntos. */
export function oneLine(text: string, type: Type, room: number, width: Width, least = 0.78): { text: string; type: Type } {
  const from = type.w ?? 100;
  let last = type;
  // El interletrado se queda como está al achicar: si cambiara a medio camino, lo medido ya no valdría.
  for (const w of [from, ...WIDTHS.filter((v) => v < from).reverse()]) {
    last = { ...type, w };
    if (width(text, last) <= room) return { text, type: last };
  }
  last = { ...last, track: type.track ?? trackAt(type.size) };
  const exact = fit(width, text, last, room);
  // Al medir de nuevo, un pelo de redondeo lo daría por largo y lo cortaría.
  if (exact >= type.size * least) return { text, type: { ...last, size: exact * 0.995 } };
  last = { ...last, size: type.size * least };
  return { text: clip(text, last, room, width), type: last };
}

/** Estas escrituras parten entre letras sin perder nada. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/;

/**
 * Un nombre grande en los menos renglones posibles. `sizes` dice el cuerpo mayor con uno, con dos, con tres…:
 * se queda con el primero que no obligue a encoger más de un 40 %, y el último acaba en puntos si hace falta.
 */
export function bigTitle(text: string, type: Type, room: number, sizes: number[], width: Width): { lines: string[]; type: Type } {
  const from = type.w ?? 100;
  // Se angosta hasta donde aún se lee cómodo; más estrecho, solo en el último intento.
  const widths = [from, ...WIDTHS.filter((v) => v < from && v >= 75).reverse()];
  for (const [i, max] of sizes.entries()) {
    const last = i === sizes.length - 1;
    for (const share of last ? [1, 0.9, 0.8, 0.7, 0.62] : [1, 0.9, 0.8, 0.7]) {
      for (const w of widths) {
        const style = { ...type, w, size: max * share };
        const whole = UNSPACED.test(text) || text.split(/\s+/).every((word) => width(word, style) <= room);
        const lines = whole ? wrapLines(text, style, room, width) : [];
        if (whole && lines.length <= i + 1) return { lines, type: style };
      }
    }
  }
  const style = { ...type, w: 62, size: sizes[sizes.length - 1] * 0.62 };
  const lines = wrapLines(text, style, room, width);
  if (lines.length <= sizes.length) return { lines, type: style };
  return { lines: [...lines.slice(0, sizes.length - 1), clip(lines.slice(sizes.length - 1).join(' '), style, room, width)], type: style };
}

/** El árabe, el devanagari y otras escrituras enlazan sus letras: sueltas sobre un arco no se leen. */
export const canCurve = (text: string): boolean => !/[\u0590-\u10ff\u1780-\u17ff]/.test(text);

/** Texto sobre un arco. `at` es el ángulo del centro; `flip`, para leerlo por abajo. Devuelve cuánto ocupa. */
export function arc(c: Ctx, text: string, cx: number, cy: number, r: number, at: number, type: Type, flip = false, from: 'center' | 'start' = 'center'): number {
  font(c, type);
  if (type.color) c.fillStyle = type.color;
  c.textBaseline = 'alphabetic';
  const total = c.measureText(text).width;
  const dir = flip ? -1 : 1;
  const start = at - (from === 'center' ? (dir * total) / r / 2 : 0);
  const letters = [...text];
  let before = 0;
  letters.forEach((letter, i) => {
    // Medir el tramo, y no cada letra, conserva el ajuste entre pares.
    const upto = c.measureText(letters.slice(0, i + 1).join('')).width;
    const mid = start + (dir * (before + upto)) / 2 / r;
    c.save();
    c.translate(cx + Math.cos(mid) * r, cy + Math.sin(mid) * r);
    c.rotate(mid + (dir * Math.PI) / 2);
    c.fillText(letter, (before - upto) / 2, 0);
    c.restore();
    before = upto;
  });
  return total / r;
}
/** Lo mismo, sin pasar de `most` radianes. */
export function arcWithin(c: Ctx, text: string, cx: number, cy: number, r: number, at: number, type: Type, most: number, flip = false): void {
  if (!canCurve(text)) return;
  const line = oneLine(text, type, r * most, widthIn(c), 0.72);
  arc(c, line.text, cx, cy, r, at, line.type, flip);
}
