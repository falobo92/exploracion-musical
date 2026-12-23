/** Para cuánto se ve la carátula: un pin, una fila, una tarjeta o en grande. */
export type CoverSize = 'pin' | 'row' | 'card' | 'full';

const CSS_PX: Record<CoverSize, number> = { pin: 40, row: 56, card: 180, full: 400 };
/** Pocos tamaños, para que el caché del navegador sirva de una vista a otra. */
const STEPS = [120, 226, 544, 1080];

/** Píxeles reales que hacen falta, con la densidad acotada a 3. */
export function coverPx(size: CoverSize, density = 1): number {
  const wanted = CSS_PX[size] * Math.min(3, Math.max(1, density || 1));
  return STEPS.find((step) => step >= wanted) ?? STEPS[STEPS.length - 1];
}

/** La misma imagen pedida a `px`, en las casas que llevan el tamaño en la dirección; las demás, intactas. */
function resized(url: string, px: number): string {
  if (/^https:\/\/(?:lh|yt)\d\.googleusercontent\.com\//i.test(url)) {
    return url.replace(/=(?:w(\d+)-h(\d+)|s\d+)((?:-[a-z0-9]+)*)$/i, (_, w, h, flags: string) => {
      if (!w) return `=s${px}${flags}`;
      // Se recorta en cuadrado: el que tiene que alcanzar es el lado corto.
      const scale = px / Math.min(Number(w), Number(h));
      return `=w${Math.round(Number(w) * scale)}-h${Math.round(Number(h) * scale)}${flags}`;
    });
  }
  if (/^https:\/\/[\w-]+\.mzstatic\.com\//i.test(url)) return url.replace(/\/\d+x\d+(bb(?:-\d+)?\.(?:jpg|png|webp))$/i, `/${px}x${px}$1`);
  // Spotify solo tiene tamaños fijos: se sube al de 640, nunca se baja.
  if (px > 300 && /^https:\/\/i\.scdn\.co\/image\//i.test(url)) return url.replace(/\/ab67616d0000(?:1e02|4851)/i, '/ab67616d0000b273');
  return url;
}

/** `hqdefault` trae franjas negras en los vídeos 16:9: va el último. */
function videoFrames(id: string, px: number): string[] {
  const names = px > 226 ? ['maxresdefault', 'hq720', 'mqdefault', 'hqdefault'] : ['mqdefault', 'hqdefault'];
  return names.map((name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`);
}

/**
 * Conserva la portada del álbum, pedida a `px`, y usa el fotograma del vídeo solo como último recurso.
 * Sin `px`, la portada se pide tal cual.
 */
export function coverSources(src?: string, videoId?: string, px?: number): string[] {
  const urls = new Set<string>();
  if (src) {
    const original = src.startsWith('//') ? `https:${src}` : src;
    // Si la portada ya es un fotograma, hay mejores tamaños del mismo vídeo.
    const frame = /^https:\/\/i\.ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//.exec(original)?.[1];
    if (frame) for (const url of videoFrames(frame, px ?? 0)) urls.add(url);
    // YouTube Music sirve la misma imagen con la misma ruta en ambos dominios.
    const hosts = /^https:\/\/yt3\.googleusercontent\.com\//i.test(original)
      ? [original, original.replace(/^https:\/\/yt3\./i, 'https://lh3.')]
      : [original];
    if (px) for (const url of hosts) urls.add(resized(url, px));
    for (const url of hosts) urls.add(url);
  }
  if (videoId && /^[\w-]{11}$/.test(videoId)) for (const url of videoFrames(videoId, px ?? 0)) urls.add(url);
  return [...urls];
}

/** Cuando un tamaño no existe, YouTube responde con un gris de 120×90 que el <img> da por bueno. */
export const isMissingFrame = (url: string, naturalWidth: number): boolean => url.startsWith('https://i.ytimg.com/') && naturalWidth <= 120;

/** Solo hay fotograma de vídeo: merece la pena buscar la carátula del disco. */
export const needsDiscArt = (src?: string): boolean => !src || /^(?:https:)?\/\/i\.ytimg\.com\//i.test(src);
