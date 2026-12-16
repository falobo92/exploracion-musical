import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { withCache } from '@/lib/cache';
import { useSettings } from '@/stores/settings';
import { createWebBridge, setGatewayModel } from './webBridge';

const raw: AtlasBridge = window.atlas ?? createWebBridge();

if (raw.platform === 'web') {
  setGatewayModel(useSettings.getState().gatewayModel);
  useSettings.subscribe((s) => setGatewayModel(s.gatewayModel));
}

/**
 * Punto único de acceso a la plataforma (escritorio con tus sesiones, o web en Vercel),
 * con caché local delante de todas las lecturas.
 */
export const bridge: AtlasBridge = withCache(raw, () => (raw.platform === 'web' ? useSettings.getState().gatewayModel : ''));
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
