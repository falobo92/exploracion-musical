import { useEffect, useMemo } from 'react';
import type { Track } from '@shared/types';
import { buildShowcaseTracks } from '@/lib/globeShowcase';
import { useClassics } from '@/stores/classics';
import { useFinds } from '@/stores/finds';
import { useLibrary } from '@/stores/library';

/**
 * Lo tuyo, como estaba al abrir la app: si se leyera en vivo, poner un disco o guardarlo lo cambiaría de sitio
 * en la lista justo cuando se está mirando.
 */
let mine: { favorites: Track[]; history: Array<{ track: Track }> } | undefined;
const atOpening = () => (mine ??= { favorites: useLibrary.getState().favorites, history: useLibrary.getState().history });

/** Los discos puestos en el globo cuando no hay una búsqueda delante. La lista y los pines salen de aquí. */
export function useShowcase(wanted = true): Track[] {
  const finds = useFinds((s) => s.finds);
  const classics = useClassics((s) => s.tracks);
  useEffect(() => {
    if (!wanted) return;
    // El globo y las letras van primero; los discos llegan con la pantalla ya quieta.
    const timer = window.setTimeout(() => void useClassics.getState().load(), 900);
    return () => window.clearTimeout(timer);
  }, [wanted]);
  return useMemo(() => (wanted ? buildShowcaseTracks({ finds, ...atOpening(), classics }) : []), [wanted, finds, classics]);
}
