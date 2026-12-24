import { fade, grain, logo, ring, silhouette, type Tones } from './kit';
import { arcWithin, bigTitle, canCurve, oneLine, widthIn, write, type Ctx, type Type } from './text';

/** El radio con que se dibuja la galleta: quien la quiera de otro tamaño, que escale el lienzo. */
export const LABEL_R = 482;

export interface LabelPrint {
  title: string;
  artist: string;
  code?: string;
  year?: string;
  length?: string;
  style?: string;
  /** «Adís Abeba, Etiopía». */
  place: string;
}

/** Una línea que se angosta o se corta antes que salirse. */
export function line(c: Ctx, text: string | undefined, x: number, y: number, type: Type, room: number, least?: number): void {
  if (!text) return;
  // El árabe y las demás escrituras que enlazan sus letras se ven más pequeñas con el mismo cuerpo.
  const size = type.size * (canCurve(text) ? 1 : 1.3);
  const fitted = oneLine(text, { ...type, size }, room, widthIn(c), least);
  write(c, fitted.text, x, y, fitted.type);
}

/** La galleta de un vinilo, a dos tintas y centrada en el origen: arriba el país, abajo los nombres. */
export function drawLabelFace(c: Ctx, song: LabelPrint, t: Tones): void {
  const { ink } = t;
  const r = LABEL_R;
  const upper = r - 74;
  c.fillStyle = t.bright;
  c.fillRect(-r, -r, r * 2, r * 2);
  c.fillStyle = ink;
  c.fillRect(-r, -r, r * 2, upper);
  c.save();
  c.beginPath();
  c.rect(-r, -r, r * 2, upper);
  c.clip();
  for (let q = 20; q < 760; q += 15) ring(c, 0, -238, q, fade(t.bright, 0.28), 2);
  const shape = silhouette(song.code, -185, -384, 370, 286);
  if (shape) {
    c.fillStyle = t.bright;
    c.fill(shape.path, 'evenodd');
    c.save();
    c.clip(shape.path, 'evenodd');
    for (let q = 9; q < 500; q += 9.5) ring(c, 0, -238, q, ink, 2.6);
    c.restore();
    c.strokeStyle = t.bright;
    c.lineWidth = 3;
    c.stroke(shape.path);
  } else logo(c, 0, -238, 236, t.bright, ink);
  c.restore();
  arcWithin(c, 'Atlas Sónico', 0, 0, r - 62, -Math.PI / 2, { size: 44, weight: 680, w: 112, track: 0.02, color: t.pale }, 2);
  const number: Type = { size: 58, weight: 680, color: ink };
  if (song.year) write(c, song.year, -r + 84, 22, number);
  if (song.length) write(c, song.length, r - 84, 22, { ...number, align: 'right' });
  const title = bigTitle(song.title, { size: 118, weight: 680, w: 112, color: ink, align: 'center' }, 780, [118, 70], widthIn(c));
  const two = title.lines.length > 1;
  title.lines.forEach((text, i) => write(c, text, 0, two ? 138 + i * title.type.size * 1.02 : 168, title.type));
  const artist = two ? 138 + title.type.size * 1.02 + 58 : 238;
  line(c, song.artist, 0, artist, { size: two ? 44 : 50, weight: 560, color: ink, align: 'center' }, 700, 0.55);
  line(c, song.style, 0, artist + (two ? 48 : 58), { size: two ? 32 : 36, weight: 500, color: ink, align: 'center' }, 560);
  arcWithin(c, song.place, 0, 0, r - 36, Math.PI / 2, { size: 36, weight: 600, track: 0.015, color: ink }, 1.7, true);
  ring(c, 0, 0, 66, fade(ink, 0.5), 2);
}

/** El grano del papel, sobre lo ya impreso. */
export const labelGrain = (c: Ctx): void => grain(c, -LABEL_R, -LABEL_R, LABEL_R * 2, LABEL_R * 2, 0.12, 'multiply');
