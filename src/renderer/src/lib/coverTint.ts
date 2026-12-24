import { useEffect, useState } from 'react';
import { coverSources } from './cover';

/** El color que domina en unos píxeles RGBA, llevado a una luz media. `null` si la portada es gris. */
export function tintOf(pixels: ArrayLike<number>): string | null {
  const bins = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    // Los negros, blancos y grises no dan color.
    if (pixels[i + 3] < 128 || max < 40 || chroma < 24) continue;
    const hue = (max === r ? (g - b) / chroma + 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) % 6;
    const bin = bins[Math.floor(hue * 2) % 12];
    const weight = chroma * chroma;
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (!best.weight) return null;
  const rgb = [best.r, best.g, best.b].map((v) => v / best.weight);
  // Todas las portadas alumbran parecido: cambia el color, no el contraste del texto.
  const gain = 190 / Math.max(...rgb);
  return `rgb(${rgb.map((v) => Math.round(v * gain)).join(' ')})`;
}

const MAX_CACHE = 400;
const cache = new Map<string, string | null>();

function cacheGet(url: string): string | null | undefined {
  if (!cache.has(url)) return undefined;
  const value = cache.get(url)!;
  // Mueve la entrada al final para comportarse como caché LRU simple.
  cache.delete(url);
  cache.set(url, value);
  return value;
}

function cacheSet(url: string, value: string | null): void {
  if (cache.has(url)) cache.delete(url);
  cache.set(url, value);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function read(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, 16, 16);
        resolve(tintOf(context.getImageData(0, 0, 16, 16).data));
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Lee antes el color de una carátula que está por venir: al cambiar, el acento pasa de una a otra sin quedarse sin color. */
export async function warmCoverTint(src: string): Promise<void> {
  const url = coverSources(src, undefined, 120)[0];
  if (url && !cache.has(url)) cacheSet(url, await read(url));
}

/** La luz de una portada; `undefined` mientras se lee o si no se puede. */
export function useCoverTint(src?: string, videoId?: string): string | undefined {
  const url = coverSources(src, videoId, 120)[0];
  const [, done] = useState(0);
  useEffect(() => {
    if (!url || cache.has(url)) return;
    let alive = true;
    void read(url).then((tint) => {
      cacheSet(url, tint);
      if (alive) done((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return (url && cacheGet(url)) || undefined;
}
