import { useSyncExternalStore } from 'react';
import { isTouch } from '@/platform/device';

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
export const PHONE_QUERY = isTouch
  ? '(max-width: 767px), (max-width: 960px) and (max-height: 500px)'
  : '(max-width: 767px)';
export const useIsMobile = () => useMediaQuery(PHONE_QUERY);

const onResize = (notify: () => void) => {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
};

/** Tamaño de la ventana: el globo ocupa todo y necesita saber cuánto le tapan los paneles. */
export function useWindowSize(): { width: number; height: number } {
  const width = useSyncExternalStore(onResize, () => window.innerWidth, () => 1440);
  const height = useSyncExternalStore(onResize, () => window.innerHeight, () => 900);
  return { width, height };
}
