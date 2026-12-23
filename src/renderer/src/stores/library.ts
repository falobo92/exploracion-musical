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

export interface LibraryData {
  favorites: Track[];
  history: HistoryEntry[];
  saved: SavedExploration[];
  /** Caché de país por artista (normalizado) → ISO2, o '' si no se encontró. */
  artistCountry: Record<string, string>;
  /** Cuándo se añadió o cambió cada cosa (`fav:<id>`, `saved:<id>`): para sincronizar sin perder nada. */
  stamps: Record<string, number>;
  /** Lo que borraste y cuándo (`fav:<id>`, `saved:<id>`), para que no reaparezca al sincronizar. */
  removed: Record<string, number>;
  /** Si vaciaste el historial: lo anterior a esto no vuelve. */
  historyClearedAt: number;
}

interface LibraryState extends LibraryData {
  toggleFavorite(track: Track): boolean;
  isFavorite(id: string): boolean;
  /** `at`: cuándo sonó, si se cuenta después (el teléfono, con la pantalla apagada). */
  addHistory(track: Track, at?: number): void;
  clearHistory(): void;
  saveExploration(name: string, criteria: Criteria, tracks: Track[]): SavedExploration;
  renameExploration(id: string, name: string): void;
  removeExploration(id: string): void;
  /** Deshace el borrado de una lista guardada. */
  restoreExploration(entry: SavedExploration): void;
  /** Reemplaza todo (al mezclar con la copia sincronizada de otros dispositivos). */
  replaceData(data: LibraryData): void;
  setArtistCountry(artist: string, code: string): void;
  /** Varios a la vez (claves de `artistKey`): una sola escritura en vez de una por artista. */
  setArtistCountries(codes: Record<string, string>): void;
  /** Actualiza datos de una pista guardada (p. ej. su videoId al resolverla). */
  patchTrack(id: string, patch: Partial<Track>): void;
}

const MAX_HISTORY = 1000;

export const artistKey = (artist: string) => normalize(artist.split(',')[0] ?? artist);

function withoutKey(record: Record<string, number>, key: string): Record<string, number> {
  if (!(key in record)) return record;
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/**
 * Una marca nueva, siempre posterior a las que ya se conocen de eso. Los relojes del teléfono y del computador no
 * coinciden: con uno atrasado, borrar (o volver a marcar) perdería contra lo que se quería cambiar.
 */
const after = (...known: (number | undefined)[]) => Math.max(Date.now(), ...known.map((mark) => (mark ?? 0) + 1));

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
      stamps: {},
      removed: {},
      historyClearedAt: 0,
      toggleFavorite: (track) => {
        const exists = get().favorites.some((t) => t.id === track.id);
        const key = `fav:${track.id}`;
        const mark = after(get().stamps[key], get().removed[key]);
        set({
          favorites: exists ? get().favorites.filter((t) => t.id !== track.id) : [slim(track), ...get().favorites],
          stamps: exists ? get().stamps : { ...get().stamps, [key]: mark },
          removed: exists ? { ...get().removed, [key]: mark } : withoutKey(get().removed, key),
        });
        return !exists;
      },
      isFavorite: (id) => get().favorites.some((t) => t.id === id),
      addHistory: (track, heardAt) => {
        const { history, historyClearedAt } = get();
        let at = heardAt ?? Date.now();
        // La marca de vaciado puede venir de un reloj adelantado. Hasta alcanzarla, lo que suene se anota justo
        // después de ella (y de lo último), o la mezcla lo daría por vaciado.
        if (historyClearedAt >= Date.now()) {
          if (heardAt !== undefined && history.some((h) => h.track.id === track.id && h.playedAt > historyClearedAt)) return;
          at = Math.max(at, historyClearedAt + 1, (history[0]?.playedAt ?? 0) + 1);
          // Esa hora puede ser la de una escucha ya vaciada, y llevaría su marca de borrado.
          while (at !== heardAt && get().removed[`play:${track.id}@${at}`] !== undefined) at++;
        }
        const before = history.filter((h) => h.playedAt > at).length;
        const near = [history[before - 1], history[before]];
        if (near.some((h) => h?.track.id === track.id && Math.abs(at - h.playedAt) < 10 * 60 * 1000)) return;
        set({ history: [...history.slice(0, before), { track: slim(track), playedAt: at }, ...history.slice(before)].slice(0, MAX_HISTORY) });
      },
      clearHistory: () => {
        const mark = Math.max(Date.now(), get().historyClearedAt);
        // Lo anotado por un reloj adelantado se borra una a una: llevar la marca hasta allí se tragaría lo que suene después.
        const ahead = get().history.filter((h) => h.playedAt > mark).map((h) => [`play:${h.track.id}@${h.playedAt}`, mark] as const);
        set({ history: [], historyClearedAt: mark, removed: { ...get().removed, ...Object.fromEntries(ahead) } });
      },
      saveExploration: (name, criteria, tracks) => {
        const entry: SavedExploration = {
          id: `exp-${Date.now().toString(36)}`,
          name: name.trim() || 'Exploración sin nombre',
          createdAt: Date.now(),
          criteria,
          tracks: tracks.map(slim),
        };
        set({ saved: [entry, ...get().saved], stamps: { ...get().stamps, [`saved:${entry.id}`]: entry.createdAt } });
        return entry;
      },
      renameExploration: (id, name) =>
        set({ saved: get().saved.map((s) => (s.id === id ? { ...s, name } : s)), stamps: { ...get().stamps, [`saved:${id}`]: after(get().stamps[`saved:${id}`], get().removed[`saved:${id}`]) } }),
      removeExploration: (id) => {
        const key = `saved:${id}`;
        const created = get().saved.find((s) => s.id === id)?.createdAt;
        set({ saved: get().saved.filter((s) => s.id !== id), removed: { ...get().removed, [key]: after(get().stamps[key], get().removed[key], created) } });
      },
      restoreExploration: (entry) =>
        set({
          saved: [entry, ...get().saved.filter((s) => s.id !== entry.id)].sort((a, b) => b.createdAt - a.createdAt),
          removed: withoutKey(get().removed, `saved:${entry.id}`),
          stamps: { ...get().stamps, [`saved:${entry.id}`]: after(get().stamps[`saved:${entry.id}`], get().removed[`saved:${entry.id}`]) },
        }),
      replaceData: (data) => set(data),
      setArtistCountry: (artist, code) => set({ artistCountry: { ...get().artistCountry, [artistKey(artist)]: code } }),
      setArtistCountries: (codes) => {
        if (Object.keys(codes).length) set({ artistCountry: { ...get().artistCountry, ...codes } });
      },
      patchTrack: (id, patch) => {
        const apply = (t: Track) => (t.id === id ? { ...t, ...patch } : t);
        set({
          favorites: get().favorites.map(apply),
          saved: get().saved.map((s) => ({ ...s, tracks: s.tracks.map(apply) })),
        });
      },
    }),
    {
      name: 'atlas.library.v2',
      partialize: (s): LibraryData => ({
        favorites: s.favorites,
        history: s.history,
        saved: s.saved,
        artistCountry: s.artistCountry,
        stamps: s.stamps,
        removed: s.removed,
        historyClearedAt: s.historyClearedAt,
      }),
    },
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

/** Tu biblioteca sin lo demás del estado: lo que se guarda y lo que viaja entre tus dispositivos. */
export function libraryData(): LibraryData {
  const { favorites, history, saved, artistCountry, stamps, removed, historyClearedAt } = useLibrary.getState();
  return { favorites, history, saved, artistCountry, stamps, removed, historyClearedAt };
}
