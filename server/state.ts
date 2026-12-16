import { kv } from './store';

/**
 * Tu biblioteca (favoritas, historial, listas guardadas) sincronizada entre dispositivos.
 * Se guarda como un documento con número de revisión: si dos dispositivos escriben a la vez,
 * el segundo recibe un conflicto, mezcla y vuelve a enviar (la mezcla la hace la interfaz).
 */

const KEY = 'atlas:library';
export const MAX_LIBRARY_BYTES = 4 * 1024 * 1024;

export interface StoredLibrary {
  rev: number;
  updatedAt: number;
  data: unknown;
}

export async function readLibrary(): Promise<StoredLibrary | null> {
  return kv().get<StoredLibrary>(KEY);
}

export type WriteResult = { ok: true; rev: number } | { ok: false; conflict: StoredLibrary | null };

export async function writeLibrary(baseRev: number, data: unknown): Promise<WriteResult> {
  const store = kv();
  const current = await store.get<StoredLibrary>(KEY);
  if ((current?.rev ?? 0) !== baseRev) return { ok: false, conflict: current };
  const next: StoredLibrary = { rev: baseRev + 1, updatedAt: Date.now(), data };
  await store.set(KEY, next);
  return { ok: true, rev: next.rev };
}
