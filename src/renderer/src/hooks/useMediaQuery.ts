import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', notify);
      return () => mql.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Pantallas de teléfono: navegación inferior, hojas a pantalla completa. */
export const useIsMobile = () => useMediaQuery('(max-width: 767px)');
/** Escritorio amplio: lista y mapa lado a lado. */
export const useIsWide = () => useMediaQuery('(min-width: 1280px)');
