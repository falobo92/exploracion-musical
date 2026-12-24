import { countryByCode } from '@/data/countries';
import { cardsOf, crossOf, familiesOf, freeStyles, isActive, type Card, type Mix } from './mix';
import { angle, toLatLng, type Place, type Vec } from './worldGeometry';
import { STATIONS, stylesOf } from './tuner';

/** Lo que dura cada propuesta, viaje incluido, y lo que de eso se va en el viaje. */
export const STAY = 5000;
export const TRAVEL = 1300;
/** Un viaje largo se marea; uno corto se queda en el país vecino, que suena parecido. */
const NEAR = 0.6;
const FAR = 1.3;
/** Un lugar vuelve a salir recién después de tantos otros. */
const MEMORY = 40;

export interface Stop {
  id: string;
  style: string;
  cross?: boolean;
}

export interface StopInput {
  from?: Vec;
  seen: string[];
  heard: (code: string) => boolean;
  mix?: Mix;
  last?: { style: string };
  random?: () => number;
}

const countries = new Map(STATIONS.filter((p) => !p.region).map((p) => [p.id, p]));
/** Una de cada cuatro paradas es un cruce, con caos o con estilos que no son de ningún país. */
const CROSS_SHARE = 0.25;
const DRAWS = 24;

/** Los grados que hay que avanzar hacia el este para llegar: siempre positivo. */
const eastward = (from: Vec, to: Vec) => (toLatLng(to).lng - toLatLng(from).lng + 360) % 360;

/**
 * El próximo lugar que se propone con el mapa limpio. El mundo avanza siempre hacia el este, como si girara,
 * y prefiere lo que aún no has escuchado. Sin punto de partida, sale de cualquiera.
 * No toca nada: se puede pedir por adelantado, para preparar la siguiente mientras suena la actual.
 */
export function nextStop(input: StopInput): Stop | null {
  const { from, seen, heard, mix, random = Math.random } = input;
  if (mix && isActive(mix)) return mixedStop(input, mix, random);
  const recent = new Set(seen.slice(-MEMORY));
  const fresh = STATIONS.filter((p) => !p.region && !recent.has(p.id) && !(from && angle(from, p.at) < 0.05));
  const place = choose(from ? ahead(from, fresh) : fresh, heard, random);
  return { id: place.id, style: suggest(place, random) };
}

function choose(pool: Place[], heard: (code: string) => boolean, random: () => number): Place {
  const unheard = pool.filter((p) => !heard(p.country));
  const choices = unheard.length ? unheard : pool;
  return choices[Math.floor(random() * choices.length)];
}

/** La parada de una mezcla: sale de sus tarjetas. `null` si ahí no hay nada que proponer. */
function mixedStop({ from, seen, heard, last }: StopInput, mix: Mix, random: () => number): Stop | null {
  const cards = cardsOf(mix).filter((c) => countries.has(c.place));
  const chaos = mix.moods.includes('chaos');
  const previous = seen.at(-1);
  const continent = previous ? countryByCode(STATIONS.find((p) => p.id === previous)?.country)?.continent : undefined;
  const families = last ? familiesOf(last.style) : [];
  const elsewhere = (c: Card) => countryByCode(c.place)?.continent !== continent;
  const otherwise = (c: Card) => !c.families.some((f) => families.includes(f));

  if (!cards.length || ((chaos || freeStyles(mix).length) && random() < CROSS_SHARE)) {
    const recent = new Set(seen.slice(-MEMORY));
    let spare: Card | null = null;
    for (let i = 0; i < DRAWS; i++) {
      const cross = crossOf(mix, random);
      if (!cross) break;
      if (!countries.has(cross.place)) continue;
      spare ??= cross;
      if (!recent.has(cross.place) && (!chaos || (elsewhere(cross) && otherwise(cross)))) return { id: cross.place, style: cross.style, cross: true };
    }
    // Sin tarjetas no hay otra cosa que proponer.
    if (!cards.length) return spare && { id: spare.place, style: spare.style, cross: true };
  }

  const ids = [...new Set(cards.map((c) => c.place))];
  // Con pocos lugares se acorta la memoria: rotan todos en vez de agotarse.
  const memory = Math.min(MEMORY, ids.length - 1);
  const recent = new Set(memory ? seen.slice(-memory) : []);
  const unseen = ids.filter((id) => !recent.has(id) && id !== previous && !(from && angle(from, countries.get(id)!.at) < 0.05));
  const other = ids.filter((id) => id !== previous);
  const open = unseen.length ? unseen : other.length ? other : ids;

  let pool = cards.filter((c) => open.includes(c.place));
  if (chaos) {
    // Primero lo que cambia de continente y de familia; si no queda, lo que cambie al menos de una.
    const wider = cards.filter((c) => c.place !== previous);
    const jumps = [(c: Card) => elsewhere(c) && otherwise(c), elsewhere, otherwise];
    pool = jumps.flatMap((fits) => [pool.filter(fits), wider.filter(fits)]).find((found) => found.length) ?? pool;
  }
  let places = [...new Set(pool.map((c) => c.place))].map((id) => countries.get(id)!);
  const here = from ?? (previous ? countries.get(previous)?.at : undefined);
  if (here && chaos) places = places.sort((a, b) => angle(here, b.at) - angle(here, a.at)).slice(0, Math.ceil(places.length / 2));
  else if (from) places = ahead(from, places);
  const place = choose(places, heard, random);
  const own = pool.filter((c) => c.place === place.id);
  const changed = own.filter((c) => c.style !== last?.style);
  const styles = changed.length ? changed : own;
  return { id: place.id, style: styles[Math.floor(random() * styles.length)].style };
}

/** Los que quedan a buena distancia hacia el este. En pleno océano no hay ninguno: se cruza a los más cercanos respetando la distancia mínima. */
function ahead(from: Vec, places: Place[]): Place[] {
  const gaps = places.map((place) => ({ place, gap: angle(from, place.at) })).sort((a, b) => a.gap - b.gap);
  const east = gaps.filter((g) => g.gap >= NEAR && eastward(from, g.place.at) < 180);
  const good = east.filter((g) => g.gap <= FAR);
  const far = gaps.filter((g) => g.gap >= NEAR);
  return (good.length ? good : (east.length ? east : far.length ? far : gaps).slice(0, 5)).map((g) => g.place);
}

/** Entre los tres estilos más propios: los del final de la lista son variantes. */
export function suggest(place: Place, random = Math.random): string {
  const styles = stylesOf(place);
  return styles[Math.floor(random() * Math.min(3, styles.length))];
}
