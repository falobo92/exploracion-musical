import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { withCache } from '@/lib/cache';
import { useSettings } from '@/stores/settings';
import { createWebBridge, setAiModels } from './webBridge';

const raw: AtlasBridge = window.atlas ?? createWebBridge();

if (raw.platform === 'web') {
  const sync = () => {
    const { gatewayModel, geminiModel } = useSettings.getState();
    setAiModels({ gateway: gatewayModel, gemini: geminiModel });
  };
  sync();
  useSettings.subscribe(sync);
}

/**
 * Punto único de acceso a la plataforma (escritorio con tus sesiones, o web en Vercel),
 * con caché local delante de todas las lecturas.
 */
export const bridge: AtlasBridge = withCache(raw, () => {
  if (raw.platform !== 'web') return '';
  const { gatewayModel, geminiModel } = useSettings.getState();
  return `${gatewayModel}|${geminiModel}`;
});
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
