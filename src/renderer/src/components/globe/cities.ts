import { localData } from '@/lib/localData';
import { toVec, type Vec } from '@/lib/worldGeometry';

/** Las ciudades con músicos del catálogo: cada luz del globo es una. */
export interface City {
  name: string;
  /** País, en ISO de dos letras. */
  code: string;
  lat: number;
  lng: number;
  /** Cuántos músicos del catálogo son de aquí. */
  count: number;
  at: Vec;
}

/** Vacías hasta que se cargan: solo las usa el relieve, y pesan más que el resto del globo. */
export let CITIES: City[] = [];
export let CITY_CODES = new Set<string>();

let loading: Promise<void> | undefined;
export function loadCities(): Promise<void> {
  loading ??= localData('lights').then((raw) => {
    CITIES = raw.split('\n').filter(Boolean).map((line) => {
      const [name, code, lat100, lng100, count] = line.split('|');
      const [lat, lng] = [Number(lat100) / 100, Number(lng100) / 100];
      return { name, code, lat, lng, count: Number(count), at: toVec(lat, lng) };
    });
    CITY_CODES = new Set(CITIES.map((c) => c.code));
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export const musicians = (count: number) => `${count} ${count === 1 ? 'músico' : 'músicos'} en el catálogo`;

/** La ciudad más cercana a un punto, dentro de ese margen (en radianes). Si hay varias, la mayor cerca del puntero. */
export function cityNear(here: Vec, margin: number): City | undefined {
  const least = Math.cos(margin);
  let best: City | undefined;
  let score = 0;
  for (const city of CITIES) {
    const near = city.at[0] * here[0] + city.at[1] * here[1] + city.at[2] * here[2];
    if (near < least) continue;
    const gap = Math.acos(Math.min(1, near)) / margin;
    const value = (1.2 - gap) * (2 + Math.log2(city.count));
    if (value > score) [best, score] = [city, value];
  }
  return best;
}
