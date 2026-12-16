import { useMemo } from 'react';
import type { Track } from '@shared/types';
import type { MapMarker } from '@/components/WorldMap';
import { countryOfTrack, passportCounts, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useExternal } from '@/stores/external';
import { countryListening, type CountryListening, type ListeningInput } from '@/lib/listening';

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

/** Todo lo que escuchas (para el mapa de calor y para saber qué ya conoces). */
export function listeningInput(): ListeningInput {
  const lib = useLibrary.getState();
  const ext = useExternal.getState();
  return { history: lib.history, favorites: lib.favorites, saved: lib.saved, liked: ext.liked as Track[], playlists: ext.playlists as Track[], artistCountry: lib.artistCountry };
}

export function useListening(): { input: ListeningInput; stats: Map<string, CountryListening> } {
  const history = useLibrary((s) => s.history);
  const favorites = useLibrary((s) => s.favorites);
  const saved = useLibrary((s) => s.saved);
  const artistCountry = useLibrary((s) => s.artistCountry);
  const liked = useExternal((s) => s.liked);
  const playlists = useExternal((s) => s.playlists);
  return useMemo(() => {
    const input: ListeningInput = { history, favorites, saved, liked: liked as Track[], playlists: playlists as Track[], artistCountry };
    return { input, stats: countryListening(input) };
  }, [history, favorites, saved, liked, playlists, artistCountry]);
}
