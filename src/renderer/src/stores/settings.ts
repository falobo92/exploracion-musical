import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_GATEWAY_MODEL, type AiProviderId } from '@shared/types';
import type { ModelTier, TieredProvider } from '@shared/aiModels';

interface SettingsState {
  volume: number;
  muted: boolean;
  /** Cuando se acaba la cola, sigue con la radio de YouTube Music de la última canción. */
  continueWithRadio: boolean;
  /** IA preferida: '' = la primera conectada; 'none' = no usar IA. */
  aiProvider: AiProviderId | '' | 'none';
  /** Modelo de la IA de Vercel (versión web). */
  gatewayModel: string;
  /** Modelo de Gemini con tu clave (versión web); '' = el recomendado. */
  geminiModel: string;
  /** Nivel de modelo de Claude y ChatGPT en el escritorio; sin valor = automático. */
  aiTiers: Partial<Record<TieredProvider, ModelTier | ''>>;
  /** Modelo de Antigravity (Gemini en el escritorio), tal como lo lista `agy models`; '' = automático. */
  agyModel: string;
  /** Modelo de Ollama; '' = el primero descargado. */
  ollamaModel: string;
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
      geminiModel: '',
      aiTiers: {},
      agyModel: '',
      ollamaModel: '',
      set: (patch) => set(patch),
    }),
    { name: 'atlas.settings.v3' },
  ),
);

/** El modelo (o nivel) elegido para esa IA; '' = automático. */
export function aiModelFor(provider: AiProviderId): string {
  const s = useSettings.getState();
  if (provider === 'claude' || provider === 'chatgpt') return s.aiTiers[provider] ?? '';
  if (provider === 'gemini') return s.agyModel;
  if (provider === 'ollama') return s.ollamaModel;
  if (provider === 'geminiKey') return s.geminiModel;
  return s.gatewayModel;
}
