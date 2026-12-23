import type { HistoryEntry, LibraryData } from '@/stores/library';
import type { Track } from '@shared/types';

/**
 * Mezcla dos copias de tu biblioteca (este dispositivo y la guardada en el servidor) sin perder
 * nada: une favoritas, historial y listas; respeta lo que borraste en cualquiera de las dos.
 */

const MAX_HISTORY = 1000;
/**
 * Una marca de borrado pesa unos 40 bytes, y sin ella un aparato guardado en un cajón resucita lo borrado:
 * se conservan años, con un tope por cantidad para que no crezcan sin fin.
 */
const TOMBSTONE_DAYS = 5 * 365;
const MAX_TOMBSTONES = 5000;

const newest = (marks: Record<string, number>, count: number) => Object.fromEntries(Object.entries(marks).sort(([, a], [, b]) => b - a).slice(0, count));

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
    if (seen.has(key) || entry.playedAt <= historyClearedAt || removed[`play:${key}`] !== undefined) continue;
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

  // Solo se sueltan las muy viejas, o las más viejas si son demasiadas.
  const cutoff = now - TOMBSTONE_DAYS * 24 * 3600_000;
  // Las del historial sobran cuando el vaciado ya cubre su hora, y tienen su propio tope: no expulsan a las demás.
  const plays: Record<string, number> = {};
  for (const [k, v] of Object.entries(removed)) {
    const isPlay = k.startsWith('play:');
    if (v >= cutoff && !isPlay) continue;
    if (v >= cutoff && Number(k.slice(k.lastIndexOf('@') + 1)) > historyClearedAt) plays[k] = v;
    delete removed[k];
  }

  return { favorites, history: history.slice(0, MAX_HISTORY), saved, artistCountry, stamps, removed: { ...newest(removed, MAX_TOMBSTONES), ...newest(plays, MAX_TOMBSTONES) }, historyClearedAt };
}

/** Lo que viaja al servidor, que admite 4 MB (se deja un margen para el resto de la petición). */
export const MAX_SYNC_CHARS = 4 * 1024 * 1024 - 4096;
const SYNC_HISTORY = 500;
const SYNC_ARTISTS = 5000;

/**
 * Recorta solo la copia que se sube (en este dispositivo queda todo): escuchas recientes y países
 * conocidos. Si aun así no cabe, lo dice claro en vez de fallar para siempre.
 */
export function trimForSync(data: LibraryData, max = MAX_SYNC_CHARS): LibraryData {
  const artists = Object.entries(data.artistCountry).filter(([, code]) => code).slice(-SYNC_ARTISTS);
  const out = { ...data, history: data.history.slice(0, SYNC_HISTORY), artistCountry: Object.fromEntries(artists) };
  const size = () => JSON.stringify(out).length;
  while (size() > max && out.history.length) out.history = out.history.slice(0, Math.floor(out.history.length / 2));
  if (size() > max) out.artistCountry = {};
  // Las marcas de borrado no se recortan: en la nube esta copia reemplaza a la guardada, y lo borrado volvería.
  if (size() > max) {
    // Por la web cabe mucho menos que directo: se dice el tope de este envío.
    const limit = max >= 1024 * 1024 ? `${Math.round(max / (1024 * 1024))} MB` : `${Math.round(max / 1000)} KB`;
    throw new Error(`Tus favoritas y listas guardadas superan los ${limit} que admite la sincronización. Borra alguna lista guardada.`);
  }
  return out;
}

/** Compara los datos que se guardan como JSON; el orden de las claves de un objeto no importa. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  if (keys.length !== Object.keys(right).filter((key) => right[key] !== undefined).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

/** Detecta cualquier cambio de contenido, incluso si no cambió el tamaño de la biblioteca. */
export function sameLibrary(a: LibraryData, b: LibraryData): boolean {
  return sameValue(a, b);
}
