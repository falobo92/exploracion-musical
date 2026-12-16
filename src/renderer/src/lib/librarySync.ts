import type { HistoryEntry, LibraryData } from '@/stores/library';
import type { Track } from '@shared/types';

/**
 * Mezcla dos copias de tu biblioteca (este dispositivo y la guardada en el servidor) sin perder
 * nada: une favoritas, historial y listas; respeta lo que borraste en cualquiera de las dos.
 */

const MAX_HISTORY = 1000;
const TOMBSTONE_DAYS = 180;

const maxRecord = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const out: Record<string, number> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
};

export const EMPTY_LIBRARY: LibraryData = { favorites: [], history: [], saved: [], artistCountry: {}, stamps: {}, removed: {}, historyClearedAt: 0 };

export function normalizeLibrary(data: Partial<LibraryData> | null | undefined): LibraryData {
  return { ...EMPTY_LIBRARY, ...(data ?? {}) };
}

export function mergeLibrary(localInput: Partial<LibraryData>, remoteInput: Partial<LibraryData>, now = Date.now()): LibraryData {
  const local = normalizeLibrary(localInput);
  const remote = normalizeLibrary(remoteInput);
  const stamps = maxRecord(local.stamps, remote.stamps);
  const removed = maxRecord(local.removed, remote.removed);
  const historyClearedAt = Math.max(local.historyClearedAt, remote.historyClearedAt);
  const alive = (key: string) => (stamps[key] ?? 0) > (removed[key] ?? -1);

  // Favoritas: la más reciente primero; ante empate, el orden de este dispositivo.
  const favs = new Map<string, { track: Track; order: number }>();
  [...local.favorites, ...remote.favorites].forEach((track, order) => {
    if (!favs.has(track.id)) favs.set(track.id, { track, order });
  });
  const favorites = [...favs.values()]
    .filter(({ track }) => alive(`fav:${track.id}`))
    .sort((a, b) => (stamps[`fav:${b.track.id}`] ?? 0) - (stamps[`fav:${a.track.id}`] ?? 0) || a.order - b.order)
    .map(({ track }) => track);

  // Historial: unión por (pista, momento).
  const seen = new Set<string>();
  const history: HistoryEntry[] = [];
  for (const entry of [...local.history, ...remote.history]) {
    const key = `${entry.track.id}@${entry.playedAt}`;
    if (seen.has(key) || entry.playedAt <= historyClearedAt) continue;
    seen.add(key);
    history.push(entry);
  }
  history.sort((a, b) => b.playedAt - a.playedAt);

  // Listas guardadas: si ambas copias la tienen, gana la cambiada más recientemente.
  const localById = new Map(local.saved.map((s) => [s.id, s]));
  const remoteById = new Map(remote.saved.map((s) => [s.id, s]));
  const saved = [...new Set([...localById.keys(), ...remoteById.keys()])]
    .map((id) => {
      const l = localById.get(id);
      const r = remoteById.get(id);
      if (!l || !r) return (l ?? r)!;
      return (remote.stamps[`saved:${id}`] ?? 0) > (local.stamps[`saved:${id}`] ?? 0) ? r : l;
    })
    .filter((s) => alive(`saved:${s.id}`))
    .sort((a, b) => b.createdAt - a.createdAt);

  // País por artista: se prefiere el dato con país.
  const artistCountry: Record<string, string> = { ...remote.artistCountry };
  for (const [k, v] of Object.entries(local.artistCountry)) if (v || !(k in artistCountry)) artistCountry[k] = v;

  // Las marcas de borrado viejas ya no hacen falta.
  const cutoff = now - TOMBSTONE_DAYS * 24 * 3600_000;
  for (const [k, v] of Object.entries(removed)) if (v < cutoff) delete removed[k];

  return { favorites, history: history.slice(0, MAX_HISTORY), saved, artistCountry, stamps, removed, historyClearedAt };
}

/** ¿Cambia algo entre dos copias? (comparación barata por contenido). */
export function sameLibrary(a: LibraryData, b: LibraryData): boolean {
  return (
    a.favorites.length === b.favorites.length &&
    a.history.length === b.history.length &&
    a.saved.length === b.saved.length &&
    a.historyClearedAt === b.historyClearedAt &&
    JSON.stringify([a.favorites.map((t) => t.id), a.history[0]?.playedAt, a.saved.map((s) => [s.id, s.name]), Object.keys(a.artistCountry).length, a.removed]) ===
      JSON.stringify([b.favorites.map((t) => t.id), b.history[0]?.playedAt, b.saved.map((s) => [s.id, s.name]), Object.keys(b.artistCountry).length, b.removed])
  );
}
