import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { withCache } from '@/lib/cache';
import { localCatalog } from '@/lib/catalog';
import { inPhoneApp, servedByDesk } from './device';

function applyBridge(raw: AtlasBridge): AtlasBridge {
  const next: AtlasBridge = { ...withCache(raw), catalog: localCatalog };
  // Los discos de Discogs están en el computador: sin él, es como si no existieran y la búsqueda usa lo demás.
  if (raw.desk && raw.platform !== 'linked') {
    const { desk, crates } = raw;
    Object.defineProperty(next, 'crates', { enumerable: true, get: () => (desk.state().online ? crates : undefined) });
  }
  bridge = next;
  isDesktop = next.platform === 'desktop';
  hasAccounts = next.platform !== 'web';
  isPhone = next.platform === 'phone' || next.platform === 'linked';
  isEmbedded = next.platform === 'linked' || next.platform === 'web';
  return next;
}

async function loadRawBridge(): Promise<AtlasBridge> {
  if (typeof window !== 'undefined' && window.atlas) return window.atlas;
  if (import.meta.env.ATLAS_DESKTOP) throw new Error('No se encontró el puente de escritorio.');
  if (inPhoneApp) {
    const { createPhoneBridge } = await import('@/platform/phone');
    const phone = createPhoneBridge();
    if (phone) return phone;
  }
  if (servedByDesk) {
    const { createLinkedBridge } = await import('./linkedBridge');
    return createLinkedBridge();
  }
  const { createWebBridge } = await import('./webBridge');
  return createWebBridge();
}

/**
 * Punto único de acceso a la plataforma (escritorio con tus sesiones, o web en Vercel),
 * con caché local delante de todas las lecturas.
 */
export let bridge: AtlasBridge;
export let isDesktop = false;
/** Tus cuentas de música funcionan aquí: radio, «Me gusta», tus listas. En la web pública, no. */
export let hasAccounts = false;
/** Un teléfono con la app, o con la página que sirve tu computador. */
export let isPhone = false;
/** Suena el reproductor incrustado de YouTube, dentro de la página. */
export let isEmbedded = false;

let initializing: Promise<AtlasBridge> | null = null;
// En Electron el preload ya dejó `window.atlas` listo antes de ejecutar la interfaz.
if (typeof window !== 'undefined' && window.atlas) applyBridge(window.atlas);

/** Carga solo el puente que corresponde a este entorno antes de montar `<App />`. */
export function initBridge(): Promise<AtlasBridge> {
  if (bridge) return Promise.resolve(bridge);
  initializing ??= loadRawBridge().then(applyBridge).catch((error) => {
    initializing = null;
    throw error;
  });
  return initializing;
}

/** Mensaje entendible para mostrar al usuario. */
export function errorMessage(error: unknown): string {
  const { code, message } = decodeBridgeError(error);
  if (code === 'NETWORK') return message || 'Sin conexión. Revisa tu internet.';
  return message || 'Algo salió mal.';
}

export function isLoginError(error: unknown): boolean {
  return decodeBridgeError(error).code === 'NOT_LOGGED_IN';
}
