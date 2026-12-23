import { normalize } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { PLACE_ROWS } from '@/data/places.generated';
import { SCENE_CITY } from '@/data/sceneTraits';

/** Sueltas y no dentro del código: son 250 y en cada parada se ve una. */
const FLAGS = import.meta.glob<string>('../assets/flags/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });
const ROWS = new Map(PLACE_ROWS.map((row) => [row[0], row]));

export const flagOf = (code: string): string | undefined => FLAGS[`../assets/flags/${code.toLowerCase()}.webp`];

/** Cómo se llama el país a sí mismo, si no es como se le dice en español. */
export function ownName(code: string): string | undefined {
  const own = ROWS.get(code)?.[1];
  return own && normalize(own) !== normalize(countryByCode(code)?.name ?? '') ? own : undefined;
}

/** «Cali, Colombia» si la escena es de una ciudad; si no, el lugar. */
export const sceneAt = (style: string, place: string): string => (SCENE_CITY[style] ? `${SCENE_CITY[style]}, ${place}` : place);

/** «En Helsinki son las 21:42. Se habla finés y sueco.» */
export function factsOf(code: string, now: Date): string {
  const row = ROWS.get(code);
  if (!row) return '';
  const [, , capital, zone, spoken] = row;
  const tongues = spoken ? spoken.split(', ') : [];
  // Once lenguas oficiales no caben en una línea: se nombran dos y se dice que hay más.
  const named = tongues.length > 3 ? [...tongues.slice(0, 2), `${tongues.length - 2} lenguas más`] : tongues;
  const said = named.length ? `Se habla ${new Intl.ListFormat('es').format(named)}.` : '';
  if (!capital) return said;
  let hour = '';
  try {
    hour = new Intl.DateTimeFormat('es', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(now);
  } catch {
    // Un navegador viejo no conoce todas las zonas: se dice la capital sin la hora.
    return `Capital: ${capital}. ${said}`.trim();
  }
  return `En ${capital} ${/^0?1:/.test(hour) ? 'es la' : 'son las'} ${hour}. ${said}`.trim();
}
