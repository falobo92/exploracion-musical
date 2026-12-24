import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@shared/types';
import { buildShowcaseTracks } from '@/lib/globeShowcase';
import { useClassics } from './classics';
import { useFinds } from './finds';
import { useLibrary } from './library';

/** Con menos, la lista parecería a medio cargar: se espera a tenerla entera. */
const ENOUGH = 4;

interface TodayStore {
  /** Los discos puestos. Una vez a la vista no cambian solos: nada salta bajo la mirada. */
  tracks: Track[];
  /** Los que ya están listos para la próxima vez que se abra la app. */
  next: Track[];
  loading: boolean;
  /** Prepara la próxima apertura en segundo plano. */
  prepare(): void;
  /** La persona pide otros: aquí sí cambian. */
  another(): Promise<void>;
}

const build = () => {
  const { favorites, history } = useLibrary.getState();
  return buildShowcaseTracks({ finds: useFinds.getState().finds, favorites, history, classics: useClassics.getState().tracks });
};

let started = false;

/**
 * Los discos con que abre el atlas. La red tarda varios segundos, así que cada sesión deja lista la siguiente:
 * al abrir salen de lo guardado, enteros y en el primer cuadro.
 */
export const useToday = create<TodayStore>()(
  persist(
    (set, get) => ({
      tracks: [],
      next: [],
      loading: false,
      prepare: () => {
        if (started) return;
        started = true;
        const store = () => {
          const next = build();
          if (next.length < ENOUGH) return;
          set({ next });
          if (!get().tracks.length) set({ tracks: next });
        };
        // El globo y las letras van primero; la red, con la pantalla ya quieta.
        window.setTimeout(() => void useClassics.getState().load().catch(() => undefined).then(store), 900);
        window.setTimeout(() => void useFinds.getState().today().catch(() => undefined).then(store), 2500);
      },
      another: async () => {
        if (get().loading) return;
        set({ loading: true });
        try {
          await useFinds.getState().more().catch(() => undefined);
          const next = build();
          if (next.length) set({ tracks: next, next });
        } finally {
          set({ loading: false });
        }
      },
    }),
    {
      name: 'atlas.today',
      partialize: ({ next }) => ({ next }),
      merge: (saved, current) => {
        const next = (saved as { next?: Track[] } | undefined)?.next ?? [];
        return { ...current, next, tracks: next };
      },
    },
  ),
);

// La primera vez con esta versión aún no hay nada preparado: valen los hallazgos y las favoritas ya guardados.
if (!useToday.getState().tracks.length) {
  const known = build();
  if (known.length >= ENOUGH) useToday.setState({ tracks: known });
}
