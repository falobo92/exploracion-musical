import type { Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { artistKey, useLibrary } from '@/stores/library';

/**
 * Ubica en el mapa a los artistas sin país conocido consultando MusicBrainz en segundo plano
 * (1 consulta por segundo, con caché permanente).
 */
const pending = new Set<string>();
let running = false;

export function locateArtists(tracks: Track[], max = 30): void {
  const cache = useLibrary.getState().artistCountry;
  let added = 0;
  for (const t of tracks) {
    if (t.countryCode || added >= max) continue;
    const key = artistKey(t.artist);
    if (!key || key === 'desconocido' || key in cache || pending.has(t.artist)) continue;
    pending.add(t.artist.split(',')[0].trim());
    added++;
  }
  void drain();
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (pending.size) {
      const artist = pending.values().next().value as string;
      pending.delete(artist);
      try {
        const location = await bridge.musicbrainz.locate(artist);
        useLibrary.getState().setArtistCountry(artist, location?.countryCode ?? '');
      } catch {
        // MusicBrainz ocupado o sin red: se reintentará en otra exploración.
      }
    }
  } finally {
    running = false;
  }
}
