import { create } from 'zustand';
import type { UpdateState } from '@shared/types';
import { bridge, isDesktop } from '@/platform/bridge';
import { useUi } from './ui';

interface UpdatesStore {
  state: UpdateState | null;
  /** Escucha al proceso principal; devuelve la función para dejar de escuchar. */
  init(): () => void;
  check(): Promise<void>;
  install(): void;
}

/** Versión ya avisada, para no repetir el aviso. */
let announced = '';

export const useUpdates = create<UpdatesStore>((set, get) => ({
  state: null,
  init: () => {
    if (!isDesktop) return () => undefined;
    const apply = (state: UpdateState) => {
      set({ state });
      if (state.status === 'ready' && state.available && announced !== state.available) {
        announced = state.available;
        useUi.getState().toast(`La versión ${state.available} de Atlas Sónico está lista. Se instala sola al cerrar la app.`, 'success', {
          duration: 20_000,
          action: { label: 'Reiniciar ahora', run: () => get().install() },
        });
      }
    };
    void bridge.system.updates.state().then(apply).catch(() => undefined);
    return bridge.system.updates.onChange(apply);
  },
  check: async () => {
    const state = await bridge.system.updates.check().catch(() => null);
    if (state) set({ state });
  },
  install: () => void bridge.system.updates.install().catch(() => undefined),
}));
