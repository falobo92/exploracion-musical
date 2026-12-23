import { REGION_SCENES, SCENES } from '@/data/scenes';
import { PLACES, angle, shapeAt, toLatLng, type Place, type Vec } from '@/lib/worldGeometry';

/** Los lugares con música propia: los únicos que se pueden sintonizar. */
const STATIONS: Place[] = PLACES.filter((p) => (p.region ? REGION_SCENES[p.region]?.length : SCENES[p.country]?.length));
const stations = new Set(STATIONS.map((p) => p.id));
/** Las islas y regiones ganan si la mira les cae encima; en el mar, manda lo más cercano. */
const ON_TOP = 0.045;
const REACH = 0.5;

/** Los estilos de un lugar, el más propio primero. */
export const stylesOf = (place: Place): string[] => (place.region ? REGION_SCENES[place.region] ?? [] : (SCENES[place.country] ?? []).map((s) => s.label));

/** Por dónde empezar: un país con al menos tres estilos, para que haya qué elegir. */
export function anyStation(random = Math.random): string {
  const rich = STATIONS.filter((p) => !p.region && stylesOf(p).length >= 3);
  return rich[Math.floor(random() * rich.length)].id;
}

/** «15° S, 47° O». */
export function coordinates(at: Vec): string {
  const { lat, lng } = toLatLng(at);
  return `${Math.abs(Math.round(lat))}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(Math.round(lng))}° ${lng < 0 ? 'O' : 'E'}`;
}

/** Qué lugar queda en la mira. En medio del océano no hay ninguno. */
export function tunedAt(at: Vec): string | null {
  let near: { id: string; gap: number } | null = null;
  for (const place of STATIONS) {
    const gap = angle(at, place.at);
    if (place.region && gap < ON_TOP) return place.id;
    if (!place.region && gap < (near?.gap ?? REACH)) near = { id: place.id, gap };
  }
  const { lat, lng } = toLatLng(at);
  const code = shapeAt(lat, lng)?.code;
  return code && stations.has(code) ? code : near?.id ?? null;
}
