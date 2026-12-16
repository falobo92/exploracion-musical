import { create } from 'zustand';
import { api, ApiError } from '@/platform/api';
import { useLibrary, type LibraryData } from '@/stores/library';
import { mergeLibrary, normalizeLibrary, sameLibrary } from './librarySync';

/**
 * Sincroniza tu biblioteca con el servidor (versión web con Redis): al abrir, al volver a la
 * pestaña y unos segundos después de cada cambio. Si otro dispositivo escribió antes, mezcla.
 */

type SyncStatus = 'off' | 'syncing' | 'ok' | 'error';

export const useSync = create<{ status: SyncStatus; lastAt: number; error?: string }>(() => ({ status: 'off', lastAt: 0 }));

let started = false;
let rev = 0;
let applying = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;

function localData(): LibraryData {
  const s = useLibrary.getState();
  return normalizeLibrary({
    favorites: s.favorites,
    history: s.history,
    saved: s.saved,
    artistCountry: s.artistCountry,
    stamps: s.stamps,
    removed: s.removed,
    historyClearedAt: s.historyClearedAt,
  });
}

function apply(data: LibraryData) {
  applying = true;
  try {
    useLibrary.getState().replaceData(data);
  } finally {
    applying = false;
  }
}

async function pull(): Promise<void> {
  const remote = await api<{ rev: number; data: LibraryData | null }>('state', { quiet: true });
  rev = remote.rev;
  const local = localData();
  if (!remote.data) {
    if (local.history.length || local.favorites.length || local.saved.length) await push();
    return;
  }
  const merged = mergeLibrary(local, remote.data);
  if (!sameLibrary(merged, local)) apply(merged);
  if (!sameLibrary(merged, normalizeLibrary(remote.data))) await push();
}

async function push(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await api<{ rev: number }>('state', { method: 'PUT', body: { baseRev: rev, data: localData() }, quiet: true });
      rev = res.rev;
      return;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      const current = error.data.current as { rev: number; data: LibraryData } | null;
      rev = current?.rev ?? 0;
      if (current?.data) apply(mergeLibrary(localData(), current.data));
    }
  }
}

function run(job: () => Promise<void>): Promise<void> {
  const previous = running ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      useSync.setState({ status: 'syncing' });
      try {
        await job();
        useSync.setState({ status: 'ok', lastAt: Date.now(), error: undefined });
      } catch (error) {
        useSync.setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      }
    });
  running = next;
  return next;
}

function schedule(delay = 4000) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void run(push);
  }, delay);
}

/** Arranca la sincronización (una vez, solo en la web con Redis conectado). */
export function startSync(): void {
  if (started) return;
  started = true;
  void run(pull);
  useLibrary.subscribe((state, prev) => {
    if (applying) return;
    if (state.favorites !== prev.favorites || state.history !== prev.history || state.saved !== prev.saved || state.removed !== prev.removed) schedule();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void run(pull);
    else if (timer) {
      clearTimeout(timer);
      timer = null;
      void run(push);
    }
  });
}

export function syncNow(): Promise<void> {
  return run(pull);
}
