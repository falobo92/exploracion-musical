import type { Track } from '@shared/types';
import { IDENTIFY_BATCH } from '@shared/musicbrainz';
import { bridge } from '@/platform/bridge';
import { artistKey, useLibrary } from '@/stores/library';
import { useExplore } from '@/stores/explore';
import { chooseIdentity, describeArtist, identifyArtists, identityKey } from './identity';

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
      const patches = new Map<string, { countryCode?: string; city?: string; about?: string }>();
      for (const [key, name] of batch) {
        const list = found.get(identityKey(name));
        // null = MusicBrainz ocupado o sin red: se reintentará en otra exploración.
        if (list === null || list === undefined) continue;
        const chosen = chooseIdentity(list);
        const code = chosen?.certain ? (chosen.identity.countryCode ?? '') : '';
        codes[key] = code;
        if (chosen && !chosen.ambiguous) {
          patches.set(key, {
            countryCode: code || undefined,
            city: chosen.identity.area,
            about: describeArtist(chosen.identity),
          });
        }
      }
      useLibrary.getState().setArtistCountries(codes);
      if (patches.size) {
        const explore = useExplore.getState();
        for (const t of explore.results) {
          const info = patches.get(artistKey(t.artist));
          if (!info) continue;
          const next: Partial<Track> = {};
          if (!t.countryCode && info.countryCode) next.countryCode = info.countryCode;
          if (!t.city && info.city) next.city = info.city;
          if (info.about && info.about !== t.about) next.about = info.about;
          if (Object.keys(next).length) explore.patchTrack(t.id, next);
        }
      }
    }
  } finally {
    running = false;
  }
}
