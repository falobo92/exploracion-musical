import { useCallback, useState, type SetStateAction } from 'react';
import { create } from 'zustand';

/** Lo que cada modo tenía a la vista. Vive mientras la app está abierta: cambiar de pestaña no es empezar de nuevo. */
const useLabMemory = create<Record<string, unknown>>(() => ({}));

/**
 * Como `useState`, pero sobrevive a que el modo se desmonte. La clave empieza por el modo: `era:year`. Sirve también para
 * lo que llega después de haber salido, que se encuentra puesto al volver.
 */
export function useKept<T>(key: string, first: T | (() => T)): [T, (next: SetStateAction<T>) => void] {
  // Se guarda al nacer: una pareja al azar ha de ser la misma al volver aunque no se tocara nada.
  const [initial] = useState<T>(() => {
    const state = useLabMemory.getState();
    if (key in state) return state[key] as T;
    const value = typeof first === 'function' ? (first as () => T)() : first;
    // Sin avisar a nadie: se está dibujando, y todavía no hay quien lo mire.
    state[key] = value;
    return value;
  });
  const value = useLabMemory((s) => (key in s ? s[key] : initial) as T);
  const set = useCallback((next: SetStateAction<T>) => {
    useLabMemory.setState((s) => {
      const was = (key in s ? s[key] : initial) as T;
      const now = typeof next === 'function' ? (next as (was: T) => T)(was) : next;
      return Object.is(now, was) ? s : { [key]: now };
    });
  }, [key, initial]);
  return [value, set];
}

/** Se abrió el modo pidiendo algo concreto: lo de antes ya no vale. */
export function forgetLab(kind: string): void {
  const state = useLabMemory.getState();
  useLabMemory.setState(Object.fromEntries(Object.entries(state).filter(([key]) => !key.startsWith(`${kind}:`))), true);
}
