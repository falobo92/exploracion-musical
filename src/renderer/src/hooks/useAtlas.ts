import { useMemo } from 'react';
import type { Track } from '@shared/types';
import type { MapMarker } from '@/components/WorldMap';
import { countryOfTrack, passportCounts, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';

/** Cuántas canciones de unos resultados hay por país (para los marcadores del mapa). */
export function useResultMarkers(tracks: Track[]): MapMarker[] {
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tracks) {
      const code = countryOfTrack(t, cache);
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts].map(([code, count]) => ({ code, count }));
  }, [tracks, cache]);
}

/** Países de los que ya escuchaste algo, con cuántas escuchas. */
export function usePassport() {
  const history = useLibrary((s) => s.history);
  const cache = useLibrary((s) => s.artistCountry);
  return useMemo(() => passportCounts(history, cache), [history, cache]);
}

/** País de lo que suena ahora, si se conoce. */
export function usePlayingCode(): string | undefined {
  const current = usePlayer((s) => s.queue[s.index]);
  const cache = useLibrary((s) => s.artistCountry);
  return current ? countryOfTrack(current, cache) : undefined;
}
