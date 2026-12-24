import { useCallback, useLayoutEffect } from 'react';
import { create } from 'zustand';
import type { ArtistIdentity, ArtistLookup, Track } from '@shared/types';
import { artistLookupKey } from '@shared/musicbrainz';
import { bridge } from '@/platform/bridge';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { distinctiveName } from './catalog';
import { artistsInQueue, onArtistQueue, queueArtists, resumeArtists } from './enrich';
import { chooseIdentity } from './identity';
import { countryByAi } from './origins';

/**
 * La única vía por la que una lista de canciones pide sus orígenes: primero lo que ya traen otras, luego
 * el catálogo de la app (sin red) y, lo que falte, la cola de fondo. Todo acaba en `artistCountry`.
 */

const LOCAL_BATCH = 500;
/** Artistas que una sola lista puede dejar en la cola de fondo. */
const MOST = 2000;
/** Ya preguntados en esta sesión: volver a dibujar la lista no repite nada. */
const asked = new Set<string>();
/** Los que están mirándose en el catálogo de la app. */
const looking = new Set<string>();

export const useOriginStatus = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set<string>() }));

let subscribed = false;
function announce(): void {
  // Al usarse, no al cargar: la cola y las bibliotecas se importan entre sí.
  if (!subscribed) {
    subscribed = true;
    onArtistQueue(announce);
  }
  const next = new Set([...looking, ...artistsInQueue()]);
  const { keys } = useOriginStatus.getState();
  if (next.size !== keys.size || [...next].some((key) => !keys.has(key))) useOriginStatus.setState({ keys: next });
}

const sureCountry = (t: Track) => (t.countryCode && !t.countryUnchecked && !countryByAi(t) ? t.countryCode : undefined);

/**
 * Bajo qué claves puede guardarse el país de un artista. Con su canal, solo vale para sus canciones; con el
 * nombre vale para todas, así que ha de ser un nombre que no llevaría otro.
 */
export function learnOrigins(tracks: Track[]): void {
  const found = new Map<string, string | null>();
  // Dos canciones que no coinciden no enseñan nada.
  const add = (key: string, code: string) => found.set(key, found.has(key) && found.get(key) !== code ? null : code);
  for (const t of tracks) {
    const code = sureCountry(t);
    const key = artistKey(t.artist);
    if (!code || !key || key === 'desconocido') continue;
    if (t.artistId) add(t.artistId, code);
    if (!t.nameShared && distinctiveName(t.artist)) add(key, code);
  }
  save(found);
}

/** Lo ya guardado no se pisa. */
function save(found: ReadonlyMap<string, string | null>): void {
  const { artistCountry, setArtistCountries } = useLibrary.getState();
  const codes: Record<string, string> = {};
  for (const [key, code] of found) if (code && !artistCountry[key]) codes[key] = code;
  setArtistCountries(codes);
}

function unknown(t: Track, cache: Record<string, string>): boolean {
  return !sureCountry(t) && !(t.artistId && cache[t.artistId]) && !cache[artistKey(t.artist)];
}

export async function knowOrigins(tracks: Track[], { max = MOST }: { max?: number } = {}): Promise<void> {
  learnOrigins(tracks);
  const cache = useLibrary.getState().artistCountry;
  const todo: Array<{ key: string; mark: string; track: Track }> = [];
  for (const track of tracks) {
    const key = artistKey(track.artist);
    if (!key || key === 'desconocido' || !unknown(track, cache)) continue;
    const mark = `${key}|${track.artistId ?? ''}`;
    if (asked.has(mark)) continue;
    asked.add(mark);
    looking.add(key);
    todo.push({ key, mark, track });
  }
  // Si la cola se rindió antes, abrir otra vez la lista la despierta.
  if (!todo.length) return resumeArtists();
  announce();

  const found = new Map<string, string | null>();
  const rest: Array<{ key: string; mark: string; lookup: ArtistLookup }> = [];
  for (let i = 0; i < todo.length; i += LOCAL_BATCH) {
    // Entre tanda y tanda, la pantalla respira.
    if (i) await new Promise<void>((done) => setTimeout(done));
    const batch = todo.slice(i, i + LOCAL_BATCH).map((item) => ({ ...item, lookup: { name: item.track.artist, youtubeId: item.track.artistId } }));
    const local = await bridge.catalog?.identify(batch.map((item) => item.lookup)).catch(() => undefined) ?? ({} as Record<string, ArtistIdentity[]>);
    for (const { key, mark, track, lookup } of batch) {
      const list = local[artistLookupKey(track.artist)];
      const chosen = chooseIdentity(list);
      const code = chosen?.certain && !chosen.ambiguous ? chosen.identity.countryCode : undefined;
      const byChannel = Boolean(track.artistId && chosen?.identity.youtubeIds?.includes(track.artistId));
      const byName = !track.nameShared && distinctiveName(track.artist);
      if (!code || !(byChannel || byName)) {
        rest.push({ key, mark, lookup });
        continue;
      }
      if (byChannel) found.set(track.artistId!, code);
      if (byName) found.set(key, code);
    }
  }
  save(found);
  const queued = rest.slice(0, max);
  // Lo que no cupo se podrá pedir otra vez.
  for (const item of rest.slice(max)) asked.delete(item.mark);
  queueArtists(queued.map((item) => item.lookup));
  for (const { key } of todo) looking.delete(key);
  announce();
}

/** Pide los orígenes de una lista y dice cuáles se están averiguando todavía. */
export function useOrigins(tracks: Track[]) {
  // Antes de pintar: así ninguna fila dice «Sin origen» un instante antes de «Buscando…».
  useLayoutEffect(() => {
    void knowOrigins(tracks);
  }, [tracks]);
  const keys = useOriginStatus((s) => s.keys);
  const cache = useLibrary((s) => s.artistCountry);
  const searching = useCallback(
    (track: Track) => !track.countryUnchecked && keys.has(artistKey(track.artist)) && !countryOfTrack(track, cache),
    [keys, cache],
  );
  return { keys, searching };
}
