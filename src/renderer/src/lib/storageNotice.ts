import type { StateStorage } from 'zustand/middleware';

type QuotaListener = (key: string) => void;

let notified = false;
let listener: QuotaListener | null = null;

/** Detecta errores de cuota llena en `localStorage` entre navegadores. */
export function isQuotaError(error: unknown): boolean {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22 || error.code === 1014;
  }
  if (error && typeof error === 'object' && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
  }
  return false;
}

/** Registra quién avisa a la persona cuando `localStorage` se queda sin espacio. */
export function onStorageQuota(next: QuotaListener | null): void {
  listener = next;
}

/** Escribe en `localStorage` sin lanzar excepción; avisa una sola vez si se llena la cuota. */
export function safeSetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (isQuotaError(error) && !notified) {
      notified = true;
      if (listener) listener(key);
      else console.warn('El almacenamiento local está lleno; no se pudo guardar:', key);
    }
    return false;
  }
}

/** Adaptador compatible con Zustand `persist` que detecta `QuotaExceededError`. */
export const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    safeSetItem(name, value);
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      // Sin almacenamiento disponible.
    }
  },
};

/** Reinicia el estado de aviso (útil en pruebas). */
export function resetStorageNotice(): void {
  notified = false;
}
