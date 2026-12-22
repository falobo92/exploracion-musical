/** Lo justo para situar puntos sobre la esfera, sin cargar la geometría del mapa. */

const RAD = Math.PI / 180;

export type Vec = [number, number, number];

export const toVec = (lat: number, lng: number): Vec => {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lng * RAD), c * Math.sin(lng * RAD), Math.sin(lat * RAD)];
};
export const toLatLng = ([x, y, z]: Vec): { lat: number; lng: number } => ({ lat: Math.asin(Math.max(-1, Math.min(1, z))) / RAD, lng: Math.atan2(y, x) / RAD });
export const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Ángulo entre dos puntos de la esfera, en radianes. */
export const angle = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

/** Diferencia de longitudes, entre −180 y 180. */
export const turn = (lng: number, from: number) => ((((lng - from + 180) % 360) + 360) % 360) - 180;
