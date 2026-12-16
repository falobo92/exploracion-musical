import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@shared/types';
import { normalize } from '@shared/text';
import type { Criteria } from '@/lib/discovery';

export interface HistoryEntry {
  track: Track;
  playedAt: number;
}

export interface SavedExploration {
  id: string;
  name: string;
  createdAt: number;
  criteria: Criteria;
  tracks: Track[];
}

interface LibraryState {
  favorites: Track[];
  history: HistoryEntry[];
  saved: SavedExploration[];
  /** Caché de país por artista (normalizado) → ISO2, o '' si no se encontró. */
  artistCountry: Record<string, string>;
  toggleFavorite(track: Track): boolean;
  isFavorite(id: string): boolean;
  addHistory(track: Track): void;
  clearHistory(): void;
  saveExploration(name: string, criteria: Criteria, tracks: Track[]): SavedExploration;
  renameExploration(id: string, name: string): void;
  removeExploration(id: string): void;
  setArtistCountry(artist: string, code: string): void;
  /** Actualiza datos de una pista guardada (p. ej. su videoId al resolverla). */
  patchTrack(id: string, patch: Partial<Track>): void;
}

const MAX_HISTORY = 1000;

export const artistKey = (artist: string) => normalize(artist.split(',')[0] ?? artist);

/** Quita campos pesados o efímeros antes de guardar. */
function slim(track: Track): Track {
  const { note, ...rest } = track;
  return note && note.length > 140 ? { ...rest, note: note.slice(0, 140) } : track;
}

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      favorites: [],
      history: [],
      saved: [],
      artistCountry: {},
      toggleFavorite: (track) => {
        const exists = get().favorites.some((t) => t.id === track.id);
        set({ favorites: exists ? get().favorites.filter((t) => t.id !== track.id) : [slim(track), ...get().favorites] });
        return !exists;
      },
      isFavorite: (id) => get().favorites.some((t) => t.id === id),
      addHistory: (track) => {
        const last = get().history[0];
        if (last && last.track.id === track.id && Date.now() - last.playedAt < 10 * 60 * 1000) return;
        set({ history: [{ track: slim(track), playedAt: Date.now() }, ...get().history].slice(0, MAX_HISTORY) });
      },
      clearHistory: () => set({ history: [] }),
      saveExploration: (name, criteria, tracks) => {
        const entry: SavedExploration = {
          id: `exp-${Date.now().toString(36)}`,
          name: name.trim() || 'Exploración sin nombre',
          createdAt: Date.now(),
          criteria,
          tracks: tracks.map(slim),
        };
        set({ saved: [entry, ...get().saved] });
        return entry;
      },
      renameExploration: (id, name) => set({ saved: get().saved.map((s) => (s.id === id ? { ...s, name } : s)) }),
      removeExploration: (id) => set({ saved: get().saved.filter((s) => s.id !== id) }),
      setArtistCountry: (artist, code) => set({ artistCountry: { ...get().artistCountry, [artistKey(artist)]: code } }),
      patchTrack: (id, patch) => {
        const apply = (t: Track) => (t.id === id ? { ...t, ...patch } : t);
        set({
          favorites: get().favorites.map(apply),
          saved: get().saved.map((s) => ({ ...s, tracks: s.tracks.map(apply) })),
        });
      },
    }),
    { name: 'atlas.library.v2' },
  ),
);

/**
 * País efectivo de una pista: el suyo (si es seguro), el que MusicBrainz da para su artista
 * o, en último caso, el del contexto donde apareció.
 */
export function countryOfTrack(track: Track, cache: Record<string, string>): string | undefined {
  return track.countryCode || cache[artistKey(track.artist)] || track.countryHint || undefined;
}

/** Pasaporte: cuántas escuchas por país. */
export function passportCounts(history: HistoryEntry[], cache: Record<string, string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const h of history) {
    const code = countryOfTrack(h.track, cache);
    if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}
