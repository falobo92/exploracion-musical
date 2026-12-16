import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SettingsState {
  volume: number;
  muted: boolean;
  /** Cuando se acaba la cola, sigue con la radio de YouTube Music de la última canción. */
  continueWithRadio: boolean;
  /** Modelo preferido de la IA local (vacío = el primero disponible). */
  aiModel: string;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      volume: 80,
      muted: false,
      continueWithRadio: true,
      aiModel: '',
      set: (patch) => set(patch),
    }),
    { name: 'atlas.settings.v2' },
  ),
);
