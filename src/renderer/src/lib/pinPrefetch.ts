import type { Track } from '@shared/types';
import { bridge } from '@/platform/bridge';
import { leadName } from './past';
import { songContext } from './songContext';

/**
 * Precarga predictiva (sin gastar IA): al dejar el puntero sobre un pin del globo o una fila,
 * prepara en caché la discografía, los datos de catálogo y el resumen de Wikipedia para que
 * «Álbum y curiosidades» abra al instante.
 */
const warmed = new Set<string>();
const timers = new Map<string, number>();

export function prefetchTrackDetails(track: Track, countryCode?: string, countryName?: string): void {
  if (!track || warmed.has(track.id) || timers.has(track.id)) return;
  const artist = leadName(track);
  if (!artist) return;
  const id = window.setTimeout(() => {
    timers.delete(track.id);
    if (warmed.has(track.id)) return;
    warmed.add(track.id);
    // Tope de memoria del registro de precargados.
    if (warmed.size > 160) {
      const oldest = warmed.values().next().value;
      if (oldest) warmed.delete(oldest);
    }
    void songContext(bridge, track, countryCode).catch(() => undefined);
    void bridge.knowledge.summary(artist, { kind: 'artist', hint: countryName }).catch(() => undefined);
  }, 190);
  timers.set(track.id, id);
}

export function cancelTrackPrefetch(trackId: string): void {
  const timer = timers.get(trackId);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timers.delete(trackId);
  }
}
