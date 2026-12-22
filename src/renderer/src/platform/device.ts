import type { AiDevice } from '@shared/aiDevices';

// Sin importar el puente: él mismo necesita saber en qué aparato está.
const inElectron = typeof window !== 'undefined' && Boolean(window.atlas);
const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
/** Un teléfono o tableta (los iPad se presentan como Mac, pero con pantalla táctil). */
const isPhone = !inElectron && (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1));

export const device: AiDevice = inElectron ? 'desktop' : isPhone ? 'phone' : 'web';
