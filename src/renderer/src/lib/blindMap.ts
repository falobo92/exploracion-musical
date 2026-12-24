import { continentInfo, countryByCode, type Country } from '@/data/countries';
import { EARTH_KM } from './journey';
import { angle, toVec } from './sphere';

/**
 * «Ciego al Mapa»: lógica pura del juego de adivinar el país de una canción oculta
 * usando solo el oído, midiendo el error en kilómetros reales sobre la esfera.
 */

export interface BlindScore {
  distanceKm: number;
  exactCountry: boolean;
  sameContinent: boolean;
  points: number;
  label: string;
  actualCountry?: Country;
  guessCountry?: Country;
}

export function formatKm(km: number): string {
  if (km < 1) return '0 km';
  const step = km >= 1000 ? 100 : km >= 100 ? 10 : 1;
  return `${(Math.round(km / step) * step).toLocaleString('es-CL', { useGrouping: true })} km`;
}

/** Calcula distancia real en km, coincidencia de país/continente y texto claro en español. */
export function scoreGuess(actualCode: string, guessCode: string): BlindScore {
  const actual = countryByCode(actualCode);
  const guess = countryByCode(guessCode);
  if (!actual || !guess) {
    return {
      distanceKm: 0,
      exactCountry: false,
      sameContinent: false,
      points: 0,
      label: 'No se pudo comparar ese país.',
      actualCountry: actual,
      guessCountry: guess,
    };
  }

  if (actual.code === guess.code) {
    return {
      distanceKm: 0,
      exactCountry: true,
      sameContinent: true,
      points: 1000,
      label: `Acierto exacto. Era ${actual.name}.`,
      actualCountry: actual,
      guessCountry: guess,
    };
  }

  const distanceKm = Math.round(angle(toVec(actual.lat, actual.lng), toVec(guess.lat, guess.lng)) * EARTH_KM);
  const sameContinent = actual.continent === guess.continent;
  const rawPoints = Math.round(Math.max(0, 900 * (1 - distanceKm / 12000)));
  const points = sameContinent ? Math.min(950, rawPoints + 100) : rawPoints;
  const continentLabel = continentInfo(actual.continent)?.label;
  const kmText = formatKm(distanceKm);

  const label = sameContinent && continentLabel
    ? `Mismo continente (${continentLabel}), a ${kmText} de ${actual.name}.`
    : `A ${kmText} de ${actual.name}.`;

  return { distanceKm, exactCountry: false, sameContinent, points, label, actualCountry: actual, guessCountry: guess };
}
