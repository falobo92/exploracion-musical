import type { AtlasBridge } from '@shared/bridge';

/**
 * Fuera del iPhone no hay capa nativa. Al armar su app, `vite.phone.config.ts` pone aquí `phoneBridge.ts`: así
 * el escritorio y la web no cargan nada suyo.
 */
export const createPhoneBridge = (): AtlasBridge | null => null;
