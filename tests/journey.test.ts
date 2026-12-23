import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { journeyLabel, planJourney } from '@/lib/journey';
import { toVec, type Vec } from '@/lib/sphere';

const WHERE: Record<string, [number, number]> = {
  santiago: [-33.45, -70.67],
  lima: [-12.05, -77.04],
  bogota: [4.71, -74.07],
  madrid: [40.42, -3.7],
  tokio: [35.68, 139.69],
  fiyi: [-17.7, 178.0],
  samoa: [-13.8, -171.8],
  sidney: [-33.87, 151.21],
};
const song = (id: string, place: string, countryCode?: string): Track => ({ id, title: id, artist: 'A', city: place, countryCode });
const pointOf = (t: Track): Vec | undefined => (WHERE[t.city!] ? toVec(...WHERE[t.city!]) : undefined);
const ids = (tracks: Track[]) => tracks.map((t) => t.id);

describe('viaje por el mundo', () => {
  it('ordena las canciones como un camino que empieza en la primera', () => {
    const list = [song('cl', 'santiago'), song('es', 'madrid'), song('pe', 'lima'), song('jp', 'tokio'), song('co', 'bogota')];
    expect(ids(planJourney(list, pointOf).tracks)).toEqual(['cl', 'pe', 'co', 'es', 'jp']);
  });

  it('empieza en la canción que suena si se le indica', () => {
    const list = [song('cl', 'santiago'), song('es', 'madrid'), song('pe', 'lima'), song('pe2', 'lima')];
    expect(ids(planJourney(list, pointOf, { startId: 'pe2' }).tracks)).toEqual(['pe2', 'pe', 'cl', 'es']);
  });

  it('cuenta los kilómetros y los tramos entre lugares', () => {
    const journey = planJourney([song('a', 'santiago', 'CL'), song('b', 'lima', 'PE')], pointOf);
    // Santiago y Lima están a unos 2.460 km.
    expect(journey.km).toBeGreaterThan(2400);
    expect(journey.km).toBeLessThan(2500);
    expect(journey.legs).toHaveLength(1);
    expect([journey.legs[0].from.id, journey.legs[0].to.id]).toEqual(['a', 'b']);
    expect(journey.countries).toEqual(['CL', 'PE']);
  });

  it('mantiene juntas y en su orden las canciones del mismo lugar', () => {
    const list = [song('l1', 'lima'), song('m', 'madrid'), song('l2', 'lima'), song('s', 'santiago'), song('l3', 'lima')];
    const journey = planJourney(list, pointOf);
    expect(ids(journey.tracks)).toEqual(['l1', 'l2', 'l3', 's', 'm']);
    expect(journey.legs.map((l) => [l.from.id, l.to.id])).toEqual([['l3', 's'], ['s', 'm']]);
  });

  it('deja al final, en su orden, las que no tienen lugar', () => {
    const list = [song('x', 'nada'), song('a', 'santiago'), song('y', 'nada'), song('b', 'lima')];
    expect(ids(planJourney(list, pointOf, { startId: 'x' }).tracks)).toEqual(['a', 'b', 'x', 'y']);
  });

  it('una sola canción, o ninguna con lugar, no hace viaje', () => {
    expect(planJourney([song('a', 'santiago')], pointOf)).toMatchObject({ km: 0, legs: [] });
    expect(ids(planJourney([song('x', 'nada')], pointOf).tracks)).toEqual(['x']);
    expect(planJourney([], pointOf).tracks).toEqual([]);
  });

  it('cruza el antimeridiano por el lado corto', () => {
    const journey = planJourney([song('fj', 'fiyi'), song('au', 'sidney'), song('ws', 'samoa')], pointOf);
    // Fiyi–Samoa son unos 1.200 km por el antimeridiano, no 38.000 dando la vuelta.
    const toSamoa = planJourney([song('fj', 'fiyi'), song('ws', 'samoa')], pointOf);
    expect(toSamoa.km).toBeLessThan(1500);
    expect(ids(journey.tracks)).toEqual(['fj', 'ws', 'au']);
  });

  it('deshace los cruces que deja ir siempre a lo más cercano', () => {
    const at: Record<string, number> = { a: 0, b: 1, c: -1.5, d: 4 };
    const line = (t: Track): Vec => toVec(0, at[t.id]);
    // Por cercanía sería a, b, c, d (9 grados); el camino corto es a, c, b, d (8).
    expect(ids(planJourney(Object.keys(at).map((id) => song(id, id)), line).tracks)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('se resume con kilómetros redondeados y países', () => {
    expect(journeyLabel({ km: 14_180, countries: ['CL', 'PE', 'ES'] })).toBe('14.200 km, 3 países');
    expect(journeyLabel({ km: 4_212, countries: ['CL'] })).toBe('4.200 km, 1 país');
    expect(journeyLabel({ km: 0, countries: [] })).toBe('0 km');
  });
});
