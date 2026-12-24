import type { Track } from '@shared/types';
import { formatDuration } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { coverSources, isMissingFrame, needsDiscArt } from './cover';
import { discArt } from './discArt';
import { provenCity, provenStyle } from './passport';
import { flagOf } from './placeFacts';
import type { SongPrint } from './print/songs';
import type { PictureFormat } from './print/styles';
import { musicLink } from './share';

/** Lo que lleva la imagen de una canción, y de dónde sale su carátula. Los dibujos están en `print/songs.ts`. */

/** Lo dudoso no se imprime: un país sin confirmar, una ciudad o un estilo que dijo la IA, o un año estimado. */
export function songPrint(track: Track, countryCode?: string): SongPrint {
  const country = countryByCode(countryCode)?.name;
  return {
    title: track.title.trim(),
    artist: track.artist.trim(),
    city: country && provenCity(track, country),
    country,
    code: country && countryCode,
    year: track.estimatedYear ? undefined : track.year?.match(/^\d{4}/)?.[0],
    style: provenStyle(track),
    length: formatDuration(track.durationSec) || undefined,
    link: musicLink(track),
    key: track.id,
  };
}

export function pictureFilename(name: string, style: string, format: PictureFormat): string {
  const slug = `${name}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 80);
  return `${slug || 'atlas-sonico'}-${style.toLowerCase()}-${format.replace(':', 'x')}.png`;
}

/** Bajo esto, ampliada, se ve borrosa: mejor la funda que dibuja la app. */
const SHARP = 300;

export function loadImage(url: string, signal?: AbortSignal): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    if (signal?.aborted) return done(null);
    const image = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(late);
      signal?.removeEventListener('abort', onAbort);
      image.onload = null;
      image.onerror = null;
      if (!result) image.src = '';
      done(result);
    };
    const onAbort = () => finish(null);
    // Sin permiso de la otra casa no carga: un canvas contaminado no se podría exportar.
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    // Una imagen que no contesta no puede dejar la imagen esperando.
    const late = setTimeout(() => finish(null), 7000);
    signal?.addEventListener('abort', onAbort, { once: true });
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

export async function loadCover(track: Track): Promise<HTMLImageElement | null> {
  const art = needsDiscArt(track.thumbnail) ? await discArt(track) : null;
  const urls = [...new Set([...(art ? coverSources(art, undefined, 1080) : []), ...coverSources(track.thumbnail, track.videoId, 1080)])];
  if (!urls.length) return null;
  const controller = new AbortController();
  const candidate = async (url: string): Promise<HTMLImageElement> => {
    const image = await loadImage(url, controller.signal);
    if (!image || isMissingFrame(url, image.naturalWidth, image.naturalHeight)) throw new Error('sin imagen');
    const side = /\/(?:hq|sd)default\./.test(url) ? (image.naturalWidth * 9) / 16 : Math.min(image.naturalWidth, image.naturalHeight);
    if (side < SHARP) throw new Error('baja resolución');
    return image;
  };
  // Se piden a la vez, pero manda el orden de la lista (de mejor a peor) y no la que llegue antes.
  const loading = urls.map((url) => candidate(url).catch(() => null));
  try {
    for (const next of loading) {
      const image = await next;
      if (image) return image;
    }
    return null;
  } finally {
    // Cancela las candidatas pendientes limpiando `image.src`.
    controller.abort();
  }
}

/** La bandera es de la app: si no carga, el lugar se escribe sin ella. */
export const loadFlag = (code?: string): Promise<HTMLImageElement | null> => {
  const url = code && flagOf(code);
  return url ? loadImage(url) : Promise.resolve(null);
};
