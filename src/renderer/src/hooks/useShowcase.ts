import { useEffect } from 'react';
import type { Track } from '@shared/types';
import { useToday } from '@/stores/today';

const NONE: Track[] = [];

/** Los discos puestos en el globo cuando no hay una búsqueda delante. La lista y los pines salen de aquí. */
export function useShowcase(wanted = true): Track[] {
  const tracks = useToday((s) => s.tracks);
  useEffect(() => {
    if (wanted) useToday.getState().prepare();
  }, [wanted]);
  return wanted ? tracks : NONE;
}
