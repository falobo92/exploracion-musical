import type { Track } from '@shared/types';
import { IDENTIFY_BATCH } from '@shared/musicbrainz';
import { bridge } from '@/platform/bridge';
import { artistKey, useLibrary } from '@/stores/library';
import { chooseIdentity, identifyArtists, identityKey } from './identity';

/**
 * Ubica en el mapa a los artistas sin país conocido consultando MusicBrainz en segundo plano.
 * Va por lotes (diez artistas por consulta) y en el carril lento de la cola: nunca retrasa una
 * búsqueda. Lo aprendido queda en la caché de identidades que también usan las búsquedas.
 */
const pending = new Map<string, string>();
let running = false;

export function locateArtists(tracks: Track[], max = 30): void {
  const cache = useLibrary.getState().artistCountry;
  let added = 0;
  for (const t of tracks) {
    if (t.countryCode || added >= max) continue;
    const key = artistKey(t.artist);
    if (!key || key === 'desconocido' || key in cache || pending.has(key)) continue;
    pending.set(key, (t.artist.split(',')[0] ?? t.artist).trim());
    added++;
  }
  void drain();
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (pending.size) {
      const batch = [...pending].slice(0, IDENTIFY_BATCH);
      for (const [key] of batch) pending.delete(key);
      const found = await identifyArtists(bridge, batch.map(([, name]) => name), { background: true });
      const codes: Record<string, string> = {};
      for (const [key, name] of batch) {
        const list = found.get(identityKey(name));
        // null = MusicBrainz ocupado o sin red: se reintentará en otra exploración.
        if (list === null || list === undefined) continue;
        const chosen = chooseIdentity(list);
        codes[key] = chosen?.certain ? (chosen.identity.countryCode ?? '') : '';
      }
      useLibrary.getState().setArtistCountries(codes);
    }
  } finally {
    running = false;
  }
}
