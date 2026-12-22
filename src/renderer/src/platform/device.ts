import type { AiDevice } from '@shared/aiDevices';

// Sin importar el puente: él mismo necesita saber en qué aparato está.
const inElectron = typeof window !== 'undefined' && Boolean(window.atlas);
const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
/** Un teléfono o tableta (los iPad se presentan como Mac, pero con pantalla táctil). */
export const isTouch = !inElectron && (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));

/** La app de iPhone, con su capa nativa. */
export const inPhoneApp = typeof window !== 'undefined' && !inElectron && globalThis.location?.protocol === 'atlas:' && Boolean(window.webkit?.messageHandlers?.atlas);
/** La página la sirve tu computador. */
export const servedByDesk = typeof document !== 'undefined' && !inElectron && Boolean(document.querySelector?.('meta[name="atlas-link"]'));

/** Cambia al encontrar o perder el computador: con él, el teléfono puede usar también sus IA. */
export let device: AiDevice = inElectron ? 'desktop' : servedByDesk ? 'linked' : inPhoneApp || isTouch ? 'phone' : 'web';
/** Lo que es sin el computador a mano. */
export const ownDevice: AiDevice = device;
export function setDevice(next: AiDevice): void {
  device = next;
}
