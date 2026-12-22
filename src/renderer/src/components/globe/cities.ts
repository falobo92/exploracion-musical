import { cityName } from '@shared/cities';
import { normalize } from '@shared/text';
import { localData } from '@/lib/localData';
import { angle, toVec, type Vec } from '@/lib/sphere';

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

/** Vacías hasta que se cargan: pesan más que el resto del globo. */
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
    byName = undefined;
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** Identifica una ciudad: hay una Trujillo en Perú y otra en Honduras. */
export const cityKey = (city: Pick<City, 'code' | 'name'>) => `${city.code}|${city.name}`;

let byName: Map<string, City> | undefined;
/** La ciudad de un país por su nombre, en el idioma del catálogo o en español. Con dos iguales, la de más músicos. */
export function findCity(name: string | undefined, code: string | undefined): City | undefined {
  if (!name || !code) return undefined;
  if (!byName) {
    byName = new Map();
    for (const city of CITIES) {
      for (const said of new Set([city.name, cityName(city.name)!])) {
        const key = `${city.code}|${normalize(said)}`;
        if ((byName.get(key)?.count ?? 0) < city.count) byName.set(key, city);
      }
    }
  }
  return byName.get(`${code}|${normalize(name)}`);
}

/** Las ciudades de un país con más músicos en el catálogo. */
export const citiesOf = (code: string, most = 12): City[] => CITIES.filter((c) => c.code === code).sort((a, b) => b.count - a.count).slice(0, most);

/** Las ciudades con música alrededor de otra, también al otro lado de la frontera. */
export function citiesAround(city: City, most = 8): City[] {
  return CITIES.filter((c) => c !== city && c.count >= 2)
    .map((c) => ({ c, way: angle(c.at, city.at) }))
    .filter(({ way }) => way > 0.002 && way < 0.16)
    .sort((a, b) => a.way / Math.log2(1 + a.c.count) - b.way / Math.log2(1 + b.c.count))
    .slice(0, most)
    .map(({ c }) => c);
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
