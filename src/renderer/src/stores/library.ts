import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SavedStation, Track } from '@shared/types';
import type { RadioStation } from '@shared/radioBrowser';
import { normalize } from '@shared/text';
import type { Criteria } from '@/lib/discovery';
import { capStations, cleanStation } from '@/lib/librarySync';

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

export interface PersonalNote {
  text: string;
  updatedAt: number;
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
  /** Notas personales por canción (`track:<id>`) o lugar (`place:<id>`), opcional y retrocompatible. */
  notes?: Record<string, PersonalNote>;
  /** Emisoras del mundo guardadas, por su id. Opcional: una copia de antes no las trae. */
  stations?: Record<string, SavedStation>;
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
  /** Guarda o actualiza una nota personal (`track:<id>` o `place:<id>`). */
  setNote(key: string, text: string): void;
  /** Elimina una nota personal. */
  removeNote(key: string): void;
  /** Guarda la emisora, o la quita si ya estaba. Dice si quedó guardada. */
  toggleStation(station: RadioStation | SavedStation): boolean;
}

const MAX_HISTORY = 1000;
/** Llegó a su tope: lo más viejo ya se fue soltando. */
export const historyFull = (history: HistoryEntry[]): boolean => history.length >= MAX_HISTORY;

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
      notes: {},
      stations: {},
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
      // Sin notas o sin emisoras la copia llega sin la clave, y `set` mezcla: hay que vaciarlas a propósito.
      replaceData: (data) => set({ ...data, notes: data.notes ?? {}, stations: data.stations ?? {} }),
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
      setNote: (key, rawText) => {
        const clean = rawText.trim().slice(0, 400);
        if (!clean) {
          get().removeNote(key);
          return;
        }
        const stampKey = `note:${key}`;
        const updatedAt = after(get().stamps[stampKey], get().removed[stampKey]);
        set({
          notes: { ...(get().notes ?? {}), [key]: { text: clean, updatedAt } },
          stamps: { ...get().stamps, [stampKey]: updatedAt },
          removed: withoutKey(get().removed, stampKey),
        });
      },
      removeNote: (key) => {
        const stampKey = `note:${key}`;
        const mark = after(get().stamps[stampKey], get().removed[stampKey]);
        const next = { ...(get().notes ?? {}) };
        delete next[key];
        set({
          notes: next,
          removed: { ...get().removed, [stampKey]: mark },
        });
      },
      toggleStation: (station) => {
        const stations = get().stations ?? {};
        const key = `station:${station.id}`;
        const mark = after(get().stamps[key], get().removed[key]);
        if (Object.hasOwn(stations, station.id)) {
          const { [station.id]: _gone, ...rest } = stations;
          set({ stations: rest, removed: { ...get().removed, [key]: mark } });
          return false;
        }
        const clean = cleanStation({ ...station, savedAt: mark });
        if (!clean) return false;
        set({
          stations: capStations({ ...stations, [clean.id]: clean }),
          stamps: { ...get().stamps, [key]: mark },
          removed: withoutKey(get().removed, key),
        });
        return true;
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
        ...(s.notes && Object.keys(s.notes).length ? { notes: s.notes } : {}),
        ...(s.stations && Object.keys(s.stations).length ? { stations: s.stations } : {}),
      }),
    },
  ),
);

/**
 * País efectivo de una pista: el suyo (si es seguro), el que MusicBrainz da para su artista
 * o, en último caso, el del contexto donde apareció.
 */
export function countryOfTrack(track: Track, cache: Record<string, string>): string | undefined {
  // La clave de un canal (`UC…`) distingue a dos artistas que se llaman igual; nunca choca con un nombre.
  return track.countryCode || (track.artistId && cache[track.artistId]) || cache[artistKey(track.artist)] || track.countryHint || undefined;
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

export const useStationSaved = (id: string | undefined): boolean => useLibrary((s) => Boolean(id && s.stations && Object.hasOwn(s.stations, id)));

/** Tu biblioteca sin lo demás del estado: lo que se guarda y lo que viaja entre tus dispositivos. */
export function libraryData(): LibraryData {
  const { favorites, history, saved, artistCountry, stamps, removed, historyClearedAt, notes, stations } = useLibrary.getState();
  return { favorites, history, saved, artistCountry, stamps, removed, historyClearedAt, ...(notes && Object.keys(notes).length ? { notes } : {}), ...(stations && Object.keys(stations).length ? { stations } : {}) };
}
