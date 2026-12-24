import type { Track } from '@shared/types';
import type { Passport } from './passport';
import { loadCover, loadFlag, songPrint } from './postcard';
import { drop } from './print/canvas';
import type { PassportStyle, PictureFormat, SongStyle } from './print/styles';

/** Prepara lo que piden los dibujos (letra, carátulas, banderas) y los trae solo cuando se va a compartir. */

export interface Pictures<Style extends string> {
  draw(style: Style, format: PictureFormat): HTMLCanvasElement;
  /** Con carátula de verdad, o con la funda que dibuja la app. */
  covered: boolean;
  /** Suelta las carátulas preparadas. */
  dispose(): void;
}

/** Medir antes de que llegue la letra daría cortes de otra fuente. El texto elige qué alfabetos cargar. */
async function lettersFor(text: string): Promise<void> {
  await document.fonts.load('600 40px "Archivo Variable"', `Atlas Sónico 0123456789…${text}`).catch(() => {});
  await document.fonts.ready;
}

export async function prepareSong(track: Track, countryCode?: string): Promise<Pictures<SongStyle>> {
  const song = songPrint(track, countryCode);
  const [{ drawSong, songScene }, cover, flag] = await Promise.all([
    import('./print/songs'),
    loadCover(track).catch(() => null),
    loadFlag(song.code),
    lettersFor([song.title, song.artist, song.city, song.country, song.style].join(' ')),
  ]);
  const scene = songScene(song, cover, flag);
  return { covered: Boolean(cover), draw: (style, format) => drawSong(style, format, scene), dispose: () => drop(scene.cover) };
}

export async function preparePassport(passport: Passport): Promise<Pictures<PassportStyle>> {
  const { COVERED, drawPassport, passportScene } = await import('./print/passports');
  const covers: Record<string, HTMLImageElement | null> = {};
  await Promise.all([
    ...passport.stops.slice(0, COVERED).map(async ({ code, cover }) => {
      covers[code] = cover ? await loadCover(cover).catch(() => null) : null;
    }),
    lettersFor(passport.stops.flatMap((stop) => [stop.name, stop.style, stop.city]).join(' ')),
  ]);
  const scene = passportScene(passport, covers);
  return { covered: true, draw: (style, format) => drawPassport(style, format, scene), dispose: () => Object.values(scene.covers).forEach(drop) };
}

export const toPng = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('No pude preparar la imagen.'))), 'image/png'));

/** Una muestra pequeña de un dibujo ya hecho. */
export function sampleOf(canvas: HTMLCanvasElement, width = 220): string {
  const small = document.createElement('canvas');
  small.width = width;
  small.height = Math.round((width * canvas.height) / canvas.width);
  const c = small.getContext('2d');
  if (!c) return '';
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, 0, 0, small.width, small.height);
  const url = small.toDataURL('image/jpeg', 0.86);
  drop(small);
  return url;
}
