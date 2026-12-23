import { useEffect, useMemo, useState } from 'react';
import { cityName } from '@shared/cities';
import { regionById } from '@shared/regions';
import type { Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { CITIES, cityKey, findCity, loadCities, type City } from '@/components/globe/cities';
import { identityKey } from '@/lib/identity';
import { UNPLACED } from '@/lib/sift';
import { bridge } from '@/platform/bridge';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';

/** En qué ciudad va cada canción: la de su artista, según los catálogos. */

/** Las ciudades, en cuanto lleguen. */
export function useCities(wanted = true): boolean {
  const [ready, setReady] = useState(CITIES.length > 0);
  useEffect(() => {
    if (!wanted || ready) return;
    let alive = true;
    void loadCities().then(() => alive && setReady(true), () => undefined);
    return () => { alive = false; };
  }, [wanted, ready]);
  return ready;
}

/** Ciudad del artista (o '' si no consta), para canciones que llegaron sin ella. */
const homes = new Map<string, { area: string; code?: string }>();
const leadOf = (track: Track) => track.artist.split(',')[0].trim();

export type CityOf = (track: Track) => City | undefined;

export function useCityOf(tracks: Track[]): CityOf {
  const ready = useCities(tracks.length > 0);
  const cache = useLibrary((s) => s.artistCountry);
  const [known, setKnown] = useState(0);
  useEffect(() => {
    const missing = tracks.filter((t) => !t.city && !homes.has(artistKey(t.artist)));
    if (!missing.length || !bridge.catalog) return;
    let alive = true;
    // La primera consulta ordena cien mil nombres: que espere a un momento libre.
    const wait = window.setTimeout(() => {
      void bridge.catalog!.identify(missing.map((t) => ({ name: leadOf(t), youtubeId: t.artistId }))).then((found) => {
        for (const t of missing) {
          const who = found[identityKey(leadOf(t))]?.[0];
          homes.set(artistKey(t.artist), { area: who?.area ?? '', code: who?.countryCode ?? who?.countryHint });
        }
        if (alive) setKnown((n) => n + 1);
      }, () => undefined);
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(wait);
    };
  }, [tracks]);
  return useMemo(() => (track) => {
    if (!ready || track.countryUnchecked) return undefined;
    const code = countryOfTrack(track, cache);
    if (track.city) return findCity(track.city, code);
    const home = homes.get(artistKey(track.artist));
    // Mismo nombre y otro país: es otro músico.
    return home && home.code === code ? findCity(home.area, code) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cache, known]);
}

/** De dónde es lo que suena: su ciudad si consta y, si no, su país. */
export function useSoundingPlace(): { track: Track; code: string; country: string; city?: City; sure: boolean } | undefined {
  const track = usePlayer((s) => s.queue[s.index]);
  const cache = useLibrary((s) => s.artistCountry);
  const cityOf = useCityOf(useMemo(() => (track ? [track] : []), [track]));
  return useMemo(() => {
    const country = track && countryByCode(countryOfTrack(track, cache));
    return country ? { track, code: country.code, country: country.name, city: cityOf(track), sure: !track.countryUnchecked } : undefined;
  }, [track, cache, cityOf]);
}

/** Un lugar de los resultados, con sus canciones. */
export interface ResultPlace {
  id: string;
  name: string;
  tracks: Track[];
}

/** Los resultados por país; si todos son del mismo, por ciudad. */
export function placesOf(tracks: Track[], cityOf: CityOf, cache: Record<string, string>): ResultPlace[] {
  const group = (idOf: (t: Track) => { id: string; name: string } | undefined) => {
    const out = new Map<string, ResultPlace>();
    for (const track of tracks) {
      const place = idOf(track);
      if (!place) continue;
      const row = out.get(place.id) ?? { ...place, tracks: [] };
      row.tracks.push(track);
      out.set(place.id, row);
    }
    return [...out.values()].sort((a, b) => b.tracks.length - a.tracks.length);
  };
  const countries = group((t) => {
    const country = countryByCode(countryOfTrack(t, cache));
    return country && { id: country.code, name: country.name };
  });
  return countries.length > 1 ? countries : group((t) => {
    const city = cityOf(t);
    return city && { id: cityKey(city), name: cityName(city.name)! };
  });
}

/** Las canciones de un lugar de los resultados. Sin lugar, o si ya no queda ninguna, todas. */
export function tracksIn(tracks: Track[], place: string | null, cityOf: CityOf, cache: Record<string, string>, /** Sin «todas» de repuesto. */ exact = false): Track[] {
  if (!place) return tracks;
  const code = regionById(place)?.country ?? place;
  const own = tracks.filter((t) => {
    if (place === UNPLACED) return !countryByCode(countryOfTrack(t, cache));
    if (!place.includes('|')) return countryOfTrack(t, cache) === code;
    const city = cityOf(t);
    return Boolean(city && cityKey(city) === place);
  });
  return own.length || exact ? own : tracks;
}
