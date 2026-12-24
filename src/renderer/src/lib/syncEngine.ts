import { create } from 'zustand';
import { api, ApiError } from '@/platform/api';
import { libraryData, useLibrary, type LibraryData } from '@/stores/library';
import { mergeLibrary, normalizeLibrary, sameLibrary, trimForSync } from './librarySync';

/**
 * Sincroniza tu biblioteca con el servidor (versión web con Redis): al abrir, al volver a la
 * pestaña y unos segundos después de cada cambio. Si otro dispositivo escribió antes, mezcla.
 */

type SyncStatus = 'off' | 'syncing' | 'ok' | 'error';

export const useSync = create<{ status: SyncStatus; lastAt: number; error?: string }>(() => ({ status: 'off', lastAt: 0 }));

let active: { stop: () => void; syncNow: () => Promise<void> } | null = null;

const localData = () => normalizeLibrary(libraryData());

/** Arranca la sincronización (una vez, solo en la web con Redis conectado). */
export function startSync(): () => void {
  if (active) return active.stop;

  const controller = new AbortController();
  const { signal } = controller;
  let rev = 0;
  let applying = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> = Promise.resolve();

  function apply(data: LibraryData) {
    applying = true;
    try {
      useLibrary.getState().replaceData(data);
    } finally {
      applying = false;
    }
  }

  async function push(): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) return;
      try {
        const res = await api<{ rev: number }>('state', { method: 'PUT', body: { baseRev: rev, data: trimForSync(localData()) }, signal });
        rev = res.rev;
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        const current = error.data.current as { rev: number; data: LibraryData } | null;
        rev = current?.rev ?? 0;
        if (current?.data) apply(mergeLibrary(localData(), current.data));
        if (attempt === 2) throw error;
      }
    }
  }

  async function pull(): Promise<void> {
    const remote = await api<{ rev: number; data: LibraryData | null }>('state', { signal });
    if (signal.aborted) return;
    rev = remote.rev;
    const local = localData();
    if (!remote.data) {
      if (!sameLibrary(trimForSync(local), normalizeLibrary(null))) await push();
      return;
    }
    const merged = mergeLibrary(local, remote.data);
    if (!sameLibrary(merged, local)) apply(merged);
    if (!sameLibrary(trimForSync(merged), normalizeLibrary(remote.data))) await push();
  }

  function run(job: () => Promise<void>): Promise<void> {
    running = running.then(async () => {
      if (signal.aborted) return;
      useSync.setState({ status: 'syncing' });
      try {
        await job();
        if (!signal.aborted) useSync.setState({ status: 'ok', lastAt: Date.now(), error: undefined });
      } catch (error) {
        if (!signal.aborted) useSync.setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      }
    });
    return running;
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run(push);
    }, 4000);
  }

  const unsubscribe = useLibrary.subscribe((state, prev) => {
    if (applying) return;
    if (state.favorites !== prev.favorites || state.history !== prev.history || state.saved !== prev.saved ||
        state.removed !== prev.removed || state.stamps !== prev.stamps || state.artistCountry !== prev.artistCountry ||
        state.historyClearedAt !== prev.historyClearedAt) schedule();
  });
  const flushNow = (event?: Event) => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    // En pagehide, Safari puede cancelar fetch normales: si cabe en keepalive (~60 KB), sale directo.
    if (event?.type === 'pagehide' && typeof fetch === 'function') {
      try {
        const body = JSON.stringify({ baseRev: rev, data: trimForSync(localData()) });
        if (new TextEncoder().encode(body).length <= 60_000) {
          void fetch('/api/state', {
            method: 'PUT',
            credentials: 'same-origin',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', 'x-atlas': '1' },
            body,
          }).catch(() => undefined);
          return;
        }
      } catch {
        // Si excede el límite o falla el envío rápido, cae a push() normal.
      }
    }
    void run(push);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') void run(pull);
    else flushNow();
  };
  const stop = () => {
    if (signal.aborted) return;
    controller.abort();
    unsubscribe();
    document.removeEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', flushNow);
    }
    if (timer) clearTimeout(timer);
    active = null;
    useSync.setState({ status: 'off', lastAt: 0, error: undefined });
  };
  active = { stop, syncNow: () => run(pull) };
  document.addEventListener('visibilitychange', onVisibility);
  // En Safari iOS, `pagehide` puede dispararse sin un `visibilitychange` previo al cerrar la pestaña.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', flushNow);
  }
  void run(pull);
  return stop;
}

export function syncNow(): Promise<void> {
  return active?.syncNow() ?? Promise.resolve();
}
