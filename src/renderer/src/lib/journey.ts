import type { Track } from '@shared/types';
import { angle, type Vec } from './sphere';
import { plural } from './format';

/**
 * Una lista puesta en orden de viaje: un camino abierto y corto por el mundo, que empieza donde se está.
 * No es el óptimo (eso no se puede pagar a cada toque): vecino más próximo y luego 2-opt, que para 50
 * canciones tarda menos de un parpadeo y no deja cruces a la vista.
 */

export const EARTH_KM = 6371;

export interface Leg {
  /** La última canción de un lugar y la primera del siguiente. */
  from: Track;
  to: Track;
  km: number;
}

export interface Journey {
  tracks: Track[];
  km: number;
  legs: Leg[];
  /** Códigos de los países, en el orden en que se visitan. */
  countries: string[];
}

export interface JourneyOptions {
  /** Id de la canción por la que se empieza (la que suena). Sin lugar, no puede ser el comienzo. */
  startId?: string;
  countryOf?: (track: Track) => string | undefined;
}

interface Stop {
  at: Vec;
  tracks: Track[];
}

/** Orden de visita de los puntos, empezando por el primero. */
function route(points: Vec[]): number[] {
  const gap = (a: number, b: number) => angle(points[a], points[b]);
  const order = [0];
  const left = new Set(points.keys());
  left.delete(0);
  while (left.size) {
    const here = order[order.length - 1];
    let best = -1;
    for (const i of left) if (best < 0 || gap(here, i) < gap(here, best)) best = i;
    order.push(best);
    left.delete(best);
  }
  // 2-opt sobre un camino abierto: al invertir el tramo final solo cambia un enlace, no dos.
  for (let better = true; better; ) {
    better = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const [a, b, c, d] = [order[i - 1], order[i], order[j], order[j + 1]];
        const saved = gap(a, b) - gap(a, c) + (d === undefined ? 0 : gap(c, d) - gap(b, d));
        if (saved <= 1e-9) continue;
        order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse());
        better = true;
      }
    }
  }
  return order;
}

export function planJourney(tracks: Track[], pointOf: (track: Track) => Vec | undefined, { startId, countryOf = (t) => t.countryCode }: JourneyOptions = {}): Journey {
  const stops = new Map<string, Stop>();
  const nowhere: Track[] = [];
  let first: string | undefined;
  for (const track of tracks) {
    const at = pointOf(track);
    if (!at) {
      nowhere.push(track);
      continue;
    }
    const key = at.map((v) => v.toFixed(5)).join();
    const stop = stops.get(key);
    if (stop) stop.tracks.push(track);
    else stops.set(key, { at, tracks: [track] });
    if (startId !== undefined && track.id === startId) first = key;
  }
  const list = [...stops.values()];
  if (first !== undefined) {
    const home = stops.get(first)!;
    list.splice(list.indexOf(home), 1);
    list.unshift(home);
    // La que suena abre su lugar; las demás de allí siguen como estaban.
    home.tracks.sort((a, b) => Number(b.id === startId) - Number(a.id === startId));
  }
  const visit = list.length ? route(list.map((s) => s.at)).map((i) => list[i]) : [];
  const legs: Leg[] = visit.slice(1).map((stop, i) => ({
    from: visit[i].tracks[visit[i].tracks.length - 1],
    to: stop.tracks[0],
    km: angle(visit[i].at, stop.at) * EARTH_KM,
  }));
  const ordered = [...visit.flatMap((s) => s.tracks), ...nowhere];
  return {
    tracks: ordered,
    km: legs.reduce((sum, leg) => sum + leg.km, 0),
    legs,
    countries: [...new Set(visit.flatMap((s) => s.tracks).map(countryOf).filter((c): c is string => Boolean(c)))],
  };
}

/** «14.200 km, 9 países». Redondeado: la distancia entre ciudades no da para prometer el kilómetro. */
export function journeyLabel({ km, countries }: Pick<Journey, 'km' | 'countries'>): string {
  const step = km >= 1000 ? 100 : km >= 100 ? 10 : 1;
  const way = `${(Math.round(km / step) * step).toLocaleString('es-CL', { useGrouping: true })} km`;
  return countries.length ? `${way}, ${plural(countries.length, 'país', 'países')}` : way;
}
