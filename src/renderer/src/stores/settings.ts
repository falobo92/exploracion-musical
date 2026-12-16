import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_GATEWAY_MODEL, type AiProviderId } from '@shared/types';

interface SettingsState {
  volume: number;
  muted: boolean;
  /** Cuando se acaba la cola, sigue con la radio de YouTube Music de la última canción. */
  continueWithRadio: boolean;
  /** IA preferida: '' = la primera conectada; 'none' = no usar IA. */
  aiProvider: AiProviderId | '' | 'none';
  /** Modelo de la IA de Vercel (versión web). */
  gatewayModel: string;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      volume: 80,
      muted: false,
      continueWithRadio: true,
      aiProvider: '',
      gatewayModel: DEFAULT_GATEWAY_MODEL,
      set: (patch) => set(patch),
    }),
    { name: 'atlas.settings.v3' },
  ),
);
