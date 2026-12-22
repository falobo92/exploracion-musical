import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { withCache } from '@/lib/cache';
import { localCatalog } from '@/lib/catalog';
import { inPhoneApp, servedByDesk } from './device';
import { createLinkedBridge } from './linkedBridge';
import { createPhoneBridge } from '@/platform/phone';
import { createWebBridge } from './webBridge';

const raw: AtlasBridge = window.atlas ?? ((inPhoneApp ? createPhoneBridge() : null) ?? (servedByDesk ? createLinkedBridge() : createWebBridge()));

/**
 * Punto único de acceso a la plataforma (escritorio con tus sesiones, o web en Vercel),
 * con caché local delante de todas las lecturas.
 */
export const bridge: AtlasBridge = { ...withCache(raw), catalog: localCatalog };
// Los discos de Discogs están en el computador: sin él, es como si no existieran y la búsqueda usa lo demás.
if (raw.desk && raw.platform !== 'linked') {
  const { desk, crates } = raw;
  Object.defineProperty(bridge, 'crates', { enumerable: true, get: () => (desk.state().online ? crates : undefined) });
}
export const isDesktop = bridge.platform === 'desktop';
/** Tus cuentas de música funcionan aquí: radio, «Me gusta», tus listas. En la web pública, no. */
export const hasAccounts = bridge.platform !== 'web';
/** Un teléfono con la app, o con la página que sirve tu computador. */
export const isPhone = bridge.platform === 'phone' || bridge.platform === 'linked';

/** Suena el reproductor incrustado de YouTube, dentro de la página. */
export const isEmbedded = bridge.platform === 'linked' || bridge.platform === 'web';

/** Mensaje entendible para mostrar al usuario. */
export function errorMessage(error: unknown): string {
  const { code, message } = decodeBridgeError(error);
  if (code === 'NETWORK') return message || 'Sin conexión. Revisa tu internet.';
  return message || 'Algo salió mal.';
}

export function isLoginError(error: unknown): boolean {
  return decodeBridgeError(error).code === 'NOT_LOGGED_IN';
}
