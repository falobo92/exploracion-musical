import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Qué se puede abrir fuera y a dónde puede navegar la ventana. `shell.openExternal` entrega la URL
 * al sistema: con un esquema cualquiera podría lanzar programas.
 */

const SPOTIFY_URI = /^spotify:(?:(?:track|album|artist|playlist|show|episode):[A-Za-z0-9]+|search:[A-Za-z0-9%._~!*'()-]+)$/;

export const isSpotifyUri = (value: unknown): value is string => typeof value === 'string' && SPOTIFY_URI.test(value);

function parse(value: unknown): URL | null {
  try {
    return typeof value === 'string' ? new URL(value) : null;
  } catch {
    return null;
  }
}

export function isWebUrl(value: unknown): value is string {
  const protocol = parse(value)?.protocol;
  return protocol === 'http:' || protocol === 'https:';
}

/** La propia interfaz: el origen del servidor de desarrollo o el index.html empaquetado. */
export function isAppUrl(value: string, devUrl: string | undefined, indexFile: string): boolean {
  const url = parse(value);
  if (!url) return false;
  if (url.protocol === 'file:') {
    try {
      return resolve(fileURLToPath(url)) === resolve(indexFile);
    } catch {
      return false;
    }
  }
  const dev = parse(devUrl);
  return Boolean(dev) && url.origin === dev!.origin;
}
