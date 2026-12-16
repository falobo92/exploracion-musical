import { create } from 'zustand';
import type { AccountsState, AiProviderId, AiProviderStatus, AiStatus, ServiceId } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { useSettings } from './settings';
import { useUi } from './ui';

interface AccountsStore {
  accounts: AccountsState;
  ai: AiStatus;
  aiChecked: boolean;
  loading: boolean;
  busy: ServiceId | AiProviderId | null;
  init(): Promise<void>;
  refreshAi(): Promise<void>;
  login(service: ServiceId): Promise<void>;
  logout(service: ServiceId): Promise<void>;
  /** Conecta Spotify con la cookie de tu navegador. Devuelve el error, si lo hay. */
  spotifyCookie(value: string): Promise<string | null>;
  loginAi(provider: AiProviderId): Promise<void>;
  /** Abrir la forma alternativa de conectar Spotify (copiar la sesión del navegador). */
  spotifyHelp: boolean;
  setSpotifyHelp(open: boolean): void;
}

const NAMES: Record<ServiceId, string> = { youtube: 'YouTube Music', spotify: 'Spotify' };

/** La IA que se usará: la elegida si está lista; si no, la primera conectada. */
export function pickAi(status: AiStatus, preferred: string): AiProviderStatus | null {
  if (preferred === 'none') return null;
  const usable = status.providers.filter((p) => p.installed && p.signedIn !== false);
  return usable.find((p) => p.id === preferred) ?? usable[0] ?? null;
}

export function useActiveAi(): AiProviderStatus | null {
  const ai = useAccounts((s) => s.ai);
  const preferred = useSettings((s) => s.aiProvider);
  return pickAi(ai, preferred);
}

export const useAccounts = create<AccountsStore>((set, get) => ({
  accounts: { youtube: { connected: false }, spotify: { connected: false } },
  ai: { providers: [] },
  aiChecked: false,
  spotifyHelp: false,
  setSpotifyHelp: (spotifyHelp) => set({ spotifyHelp }),
  loading: true,
  busy: null,
  init: async () => {
    bridge.accounts.onChange((accounts) => set({ accounts }));
    try {
      set({ accounts: await bridge.accounts.get() });
    } catch (error) {
      console.warn('[cuentas]', error);
    } finally {
      set({ loading: false });
    }
    void get().refreshAi();
  },
  refreshAi: async () => {
    const ai = await bridge.ai.status().catch(() => ({ providers: [] }) as AiStatus);
    set({ ai, aiChecked: true });
  },
  login: async (service) => {
    set({ busy: service });
    try {
      const accounts = await bridge.accounts.login(service);
      set({ accounts });
      const status = accounts[service];
      if (status.connected) useUi.getState().toast(`${NAMES[service]} conectado${status.name ? ` como ${status.name}` : ''}`, 'success');
      else if (service === 'spotify') {
        // Spotify suele rechazar el inicio de sesión dentro de apps: se abre la otra forma, que siempre funciona.
        set({ spotifyHelp: true });
        useUi
          .getState()
          .toast(
            status.error
              ? 'Spotify no deja iniciar sesión dentro de la app. Conéctalo desde tu navegador: abajo tienes los pasos.'
              : 'No se completó el inicio de sesión en Spotify. Si su página da error, conéctalo desde tu navegador: abajo tienes los pasos.',
            'info',
            { duration: 9000 },
          );
      } else useUi.getState().toast(`No se completó el inicio de sesión en ${NAMES[service]}.`, 'info');
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      set({ busy: null });
    }
  },
  spotifyCookie: async (value) => {
    set({ busy: 'spotify' });
    try {
      const accounts = await bridge.accounts.spotifyCookie(value);
      set({ accounts });
      useUi.getState().toast(`Spotify conectado${accounts.spotify.name ? ` como ${accounts.spotify.name}` : ''}`, 'success');
      return null;
    } catch (error) {
      return errorMessage(error);
    } finally {
      set({ busy: null });
    }
  },
  logout: async (service) => {
    set({ busy: service });
    try {
      set({ accounts: await bridge.accounts.logout(service) });
      useUi.getState().toast(`Sesión de ${NAMES[service]} cerrada en Atlas Sónico`, 'info');
    } finally {
      set({ busy: null });
    }
  },
  loginAi: async (provider) => {
    set({ busy: provider });
    try {
      const ai = await bridge.ai.login(provider);
      set({ ai, aiChecked: true });
      const status = ai.providers.find((p) => p.id === provider);
      if (status?.signedIn) {
        useSettings.getState().set({ aiProvider: provider });
        useUi.getState().toast(`${status.label} conectado. Lo usaré para entender tus búsquedas.`, 'success');
      } else if (provider === 'gemini' && status?.installed && status.signedIn === null) {
        // Antigravity no dice si hay sesión: se confirma con la primera exploración.
        useSettings.getState().set({ aiProvider: provider });
        useUi.getState().toast('Entra con tu cuenta de Google en la ventana de Antigravity que se abrió. Después prueba una búsqueda.', 'info', { duration: 9000 });
      } else if (provider !== 'ollama') {
        useUi.getState().toast('Todavía no veo la sesión iniciada. Termina el paso en la ventana que se abrió.', 'info');
      }
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      set({ busy: null });
    }
  },
}));
