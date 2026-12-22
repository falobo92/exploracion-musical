import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { withCache } from '@/lib/cache';
import { localCatalog } from '@/lib/catalog';
import { createWebBridge } from './webBridge';

const raw: AtlasBridge = window.atlas ?? createWebBridge();

/**
 * Punto único de acceso a la plataforma (escritorio con tus sesiones, o web en Vercel),
 * con caché local delante de todas las lecturas.
 */
export const bridge: AtlasBridge = { ...withCache(raw), catalog: localCatalog };
export const isDesktop = bridge.platform === 'desktop';

/** Mensaje entendible para mostrar al usuario. */
export function errorMessage(error: unknown): string {
  const { code, message } = decodeBridgeError(error);
  if (code === 'NETWORK') return message || 'Sin conexión. Revisa tu internet.';
  return message || 'Algo salió mal.';
}

export function isLoginError(error: unknown): boolean {
  return decodeBridgeError(error).code === 'NOT_LOGGED_IN';
}
