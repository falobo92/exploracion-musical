import type { AtlasBridge } from '@shared/bridge';
import { decodeBridgeError } from '@shared/bridge';
import { createWebBridge } from './webBridge';

/** Punto único de acceso a la plataforma (escritorio con tus sesiones, o navegador). */
export const bridge: AtlasBridge = window.atlas ?? createWebBridge();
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
