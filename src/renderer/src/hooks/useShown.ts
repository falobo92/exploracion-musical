import { useMemo } from 'react';
import type { Track } from '@shared/types';
import { sift } from '@/lib/sift';
import { byTrust, type Asked } from '@/lib/trust';
import { useExplore } from '@/stores/explore';
import { useLibrary } from '@/stores/library';
import { useUi } from '@/stores/ui';
import { tracksIn, useCityOf } from './useSpots';

/** Lo que pidió la búsqueda y que una fuente puede comprobar. */
export function useAsked(): Asked {
  const note = useExplore((s) => s.note);
  const popularity = useExplore((s) => s.criteria.popularity);
  return useMemo<Asked>(
    () => ({ strictPremise: note?.strictPremise, strictName: note?.strictName, subjective: note?.subjective, strictCountries: note?.strictCountries, strictRegion: note?.strictRegion, strictGenres: note?.strictGenres, strictPeriod: note?.strictPeriod, styleFrom: note?.styleFrom, conditions: note?.conditions, popularity: note?.list ? 'any' : popularity }),
    [note?.strictPremise, note?.strictName, note?.subjective, note?.strictCountries, note?.strictRegion, note?.strictGenres, note?.strictPeriod, note?.styleFrom, note?.conditions, note?.list, popularity],
  );
}

/** Las canciones que ya sonaron. */
export function useHeard(): Set<string> {
  const history = useLibrary((s) => s.history);
  return useMemo(() => new Set(history.map((h) => h.track.id)), [history]);
}

/** Lo encontrado, sin lo que se dejó de lado al filtrar. Si ya no queda ninguna, todas. */
export function useSifted(tracks: Track[]): Track[] {
  const by = useUi((s) => s.sift);
  const heard = useHeard();
  const asked = useAsked();
  return useMemo(() => {
    const kept = sift(tracks, by, { asked, heard });
    return kept.length ? kept : tracks;
  }, [tracks, by, heard, asked]);
}

/** Las canciones en el orden en que se ven y suenan: primero lo comprobado. */
export function useOrder(): Track[] {
  const results = useExplore((s) => s.results);
  const only = useUi((s) => s.resultPlace);
  const cache = useLibrary((s) => s.artistCountry);
  const cityOf = useCityOf(results);
  const asked = useAsked();
  const kept = useSifted(results);
  return useMemo(() => {
    const shown = tracksIn(kept, only, cityOf, cache);
    return byTrust(shown, asked).flatMap((g) => g.items.map((i) => shown[i]));
  }, [kept, only, cityOf, cache, asked]);
}
