import { countryByCode, type Country } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import { EARTH_KM } from './journey';
import { angle, toVec } from './sphere';

/**
 * Antípodas sonoras: calcula el punto diametralmente opuesto en la Tierra,
 * y busca el país con escenas propias más cercano.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface AntipodeMatch {
  country: Country;
  /** Coordenada exacta diametralmente opuesta al país de origen. */
  exact: LatLng;
  /** Distancia ortodrómica en km entre el punto antípoda exacto y el centro del país encontrado. */
  distanceKm: number;
  scenes: Scene[];
}

export interface AntipodeOptions {
  /** Lista opcional de códigos permitidos (por defecto, todos los países presentes en `SCENES`). */
  candidates?: string[];
}

const cleanZero = (n: number): number => (Object.is(n, -0) ? 0 : n);

/** Punto antípoda exacto en la esfera: `(-lat, lng > 0 ? lng - 180 : lng + 180)`. */
export function antipodeOf(lat: number, lng: number): LatLng {
  const nextLat = cleanZero(-lat);
  const rawLng = lng > 0 ? lng - 180 : lng + 180;
  // Normaliza -180/180 de manera simétrica para evitar saltos de signo al encadenar dos veces.
  const wrapped = rawLng === -180 ? 180 : rawLng;
  return { lat: nextLat, lng: cleanZero(wrapped) };
}

/** País con escenas musicales más cercano al punto antípoda del país dado. */
export function findAntipodeCountry(code: string, options: AntipodeOptions = {}): AntipodeMatch | null {
  const home = countryByCode(code);
  if (!home) return null;

  const exact = antipodeOf(home.lat, home.lng);
  const targetVec = toVec(exact.lat, exact.lng);
  const pool = options.candidates ?? Object.keys(SCENES);

  let best: AntipodeMatch | null = null;
  for (const rawCode of pool) {
    const candidateCode = rawCode.toUpperCase();
    if (candidateCode === home.code) continue;
    const country = countryByCode(candidateCode);
    const scenes = SCENES[candidateCode];
    if (!country || !scenes?.length) continue;

    const km = angle(targetVec, toVec(country.lat, country.lng)) * EARTH_KM;
    if (!best || km < best.distanceKm) {
      best = { country, exact, distanceKm: km, scenes };
    }
  }
  return best;
}
