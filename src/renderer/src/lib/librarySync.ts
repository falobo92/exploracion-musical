import type { HistoryEntry, LibraryData } from '@/stores/library';
import type { SavedStation, Track } from '@shared/types';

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

const isRecordObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isUnsafeKey = (k: string) => k === '__proto__' || k === 'constructor' || k === 'prototype';
const isTrackObj = (v: unknown): v is Track =>
  isRecordObj(v) && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.artist === 'string';

const asNumRecord = (v: unknown): Record<string, number> => {
  if (!isRecordObj(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!isUnsafeKey(k) && typeof val === 'number' && Number.isFinite(val)) out[k] = val;
  }
  return out;
};

const asStringRecord = (v: unknown): Record<string, string> => {
  if (!isRecordObj(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!isUnsafeKey(k) && typeof val === 'string') out[k] = val;
  }
  return out;
};

const asNoteRecord = (v: unknown): Record<string, { text: string; updatedAt: number }> => {
  if (!isRecordObj(v)) return {};
  const out: Record<string, { text: string; updatedAt: number }> = {};
  for (const [k, val] of Object.entries(v)) {
    if (isUnsafeKey(k) || !isRecordObj(val)) continue;
    if (typeof val.text !== 'string' || !val.text.trim()) continue;
    const updatedAt = typeof val.updatedAt === 'number' && Number.isFinite(val.updatedAt) ? val.updatedAt : 0;
    // La clave entera: recortada, la nota deja de encontrarse y su borrado no se respeta.
    out[k] = { text: val.text.trim().slice(0, 400), updatedAt };
  }
  return out;
};

/** Tope de emisoras guardadas: de sobra para una persona y sin que la biblioteca crezca sin fin. */
export const MAX_STATIONS = 200;

/** La dirección ya normalizada: «HTTPS://a» vale, y el servidor solo acepta la forma canónica. */
const httpsOf = (v: unknown): string | undefined => {
  if (typeof v !== 'string' || v.length > 2000) return undefined;
  try {
    const { href, protocol } = new URL(v);
    return protocol === 'https:' && href.length <= 2000 ? href : undefined;
  } catch {
    return undefined;
  }
};
const capped = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Lo que llega de otro aparato o del directorio: solo lo conocido, con tope, y nada que no sea https. */
export function cleanStation(v: unknown): SavedStation | null {
  if (!isRecordObj(v)) return null;
  const { id, url } = v;
  const name = capped(v.name, 120);
  // El id entero: recortado, su borrado no se respetaría.
  const [stream, homepage, favicon] = [httpsOf(url), httpsOf(v.homepage), httpsOf(v.favicon)];
  if (typeof id !== 'string' || !id || id.length > 100 || isUnsafeKey(id) || !name || !stream) return null;
  const state = capped(v.state, 80);
  const codec = capped(v.codec, 20);
  return {
    id,
    name,
    url: stream,
    country: capped(v.country, 80),
    countryCode: capped(v.countryCode, 2).toUpperCase(),
    ...(homepage ? { homepage } : {}),
    ...(favicon ? { favicon } : {}),
    ...(state ? { state } : {}),
    tags: Array.isArray(v.tags) ? v.tags.map((t) => capped(t, 40)).filter(Boolean).slice(0, 6) : [],
    ...(codec ? { codec } : {}),
    ...(typeof v.bitrate === 'number' && Number.isFinite(v.bitrate) && v.bitrate > 0 ? { bitrate: Math.round(v.bitrate) } : {}),
    savedAt: typeof v.savedAt === 'number' && Number.isFinite(v.savedAt) ? v.savedAt : 0,
  };
}

/** La guardada más reciente primero. */
export const stationsByRecency = (stations: Record<string, SavedStation> = {}): SavedStation[] =>
  Object.values(stations).sort((a, b) => b.savedAt - a.savedAt || (a.id < b.id ? -1 : 1));

export const capStations = (stations: Record<string, SavedStation>): Record<string, SavedStation> =>
  Object.fromEntries(stationsByRecency(stations).slice(0, MAX_STATIONS).map((s) => [s.id, s]));

const asStationRecord = (v: unknown): Record<string, SavedStation> => {
  if (!isRecordObj(v)) return {};
  const out: Record<string, SavedStation> = {};
  for (const [k, val] of Object.entries(v)) {
    const station = cleanStation(val);
    if (station && station.id === k) out[k] = station;
  }
  return capStations(out);
};

export const EMPTY_LIBRARY: LibraryData = { favorites: [], history: [], saved: [], artistCountry: {}, stamps: {}, removed: {}, historyClearedAt: 0 };

export function normalizeLibrary(data: Partial<LibraryData> | null | undefined): LibraryData {
  if (!isRecordObj(data)) return { ...EMPTY_LIBRARY };
  const favorites = Array.isArray(data.favorites) ? data.favorites.filter(isTrackObj) : [];
  const history = Array.isArray(data.history)
    ? data.history.filter((h): h is HistoryEntry => isRecordObj(h) && isTrackObj(h.track) && typeof h.playedAt === 'number' && Number.isFinite(h.playedAt))
    : [];
  const saved = Array.isArray(data.saved)
    ? data.saved
        .filter((s): s is LibraryData['saved'][number] => isRecordObj(s) && typeof s.id === 'string' && typeof s.name === 'string' && Array.isArray(s.tracks))
        .map((s) => ({
          ...s,
          createdAt: typeof s.createdAt === 'number' && Number.isFinite(s.createdAt) ? s.createdAt : 0,
          tracks: s.tracks.filter(isTrackObj),
        }))
    : [];
  const historyClearedAt = typeof data.historyClearedAt === 'number' && Number.isFinite(data.historyClearedAt) && data.historyClearedAt >= 0 ? data.historyClearedAt : 0;
  const notes = asNoteRecord(data.notes);
  const stations = asStationRecord(data.stations);
  return {
    favorites,
    history,
    saved,
    artistCountry: asStringRecord(data.artistCountry),
    stamps: asNumRecord(data.stamps),
    removed: asNumRecord(data.removed),
    historyClearedAt,
    ...(Object.keys(notes).length ? { notes } : {}),
    ...(Object.keys(stations).length ? { stations } : {}),
  };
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

  // Emisoras guardadas: como las notas, y antes de soltar marcas viejas.
  const stations: Record<string, SavedStation> = {};
  for (const key of new Set([...Object.keys(local.stations ?? {}), ...Object.keys(remote.stations ?? {})])) {
    if (!alive(`station:${key}`)) continue;
    const l = local.stations?.[key];
    const r = remote.stations?.[key];
    stations[key] = l && r ? (r.savedAt > l.savedAt ? r : l) : (l ?? r)!;
  }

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

  // Notas personales: gana la más reciente y se respeta el borrado en cualquiera de las copias.
  const notes: Record<string, { text: string; updatedAt: number }> = {};
  const allNoteKeys = new Set([...Object.keys(local.notes ?? {}), ...Object.keys(remote.notes ?? {})]);
  for (const key of allNoteKeys) {
    if (!alive(`note:${key}`)) continue;
    const l = local.notes?.[key];
    const r = remote.notes?.[key];
    if (l && r) notes[key] = r.updatedAt > l.updatedAt ? r : l;
    else if (l ?? r) notes[key] = (l ?? r)!;
  }

  return {
    favorites,
    history: history.slice(0, MAX_HISTORY),
    saved,
    artistCountry,
    stamps,
    removed: { ...newest(removed, MAX_TOMBSTONES), ...newest(plays, MAX_TOMBSTONES) },
    historyClearedAt,
    ...(Object.keys(notes).length ? { notes } : {}),
    ...(Object.keys(stations).length ? { stations: capStations(stations) } : {}),
  };
}

/** Lo que viaja al servidor, que admite 4 MB (se deja un margen para el resto de la petición). */
export const MAX_SYNC_CHARS = 4 * 1024 * 1024 - 4096;
export const SYNC_HISTORY = 500;
const SYNC_ARTISTS = 5000;

/**
 * Recorta solo la copia que se sube (en este dispositivo queda todo): escuchas recientes y países
 * conocidos. Si aun así no cabe, lo dice claro en vez de fallar para siempre.
 */
export function trimForSync(data: LibraryData, max = MAX_SYNC_CHARS): LibraryData {
  const artists = Object.entries(data.artistCountry).filter(([, code]) => code)
    // Siempre los mismos: por orden de llegada, cada equipo dejaría fuera a otros y subiría sin parar.
    .sort(([a], [b]) => (a < b ? -1 : 1)).slice(-SYNC_ARTISTS);
  const out = { ...data, history: data.history.slice(0, SYNC_HISTORY), artistCountry: Object.fromEntries(artists) };
  const utf8 = new TextEncoder();
  const size = () => utf8.encode(JSON.stringify(out)).length;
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
