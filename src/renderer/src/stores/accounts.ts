import { create } from 'zustand';
import type { AccountsState, AccountStatus, AiProviderId, AiProviderStatus, AiStatus, ServiceId } from '@shared/types';
import { chooseAi } from '@shared/aiDevices';
import { bridge, errorMessage } from '@/platform/bridge';
import { device } from '@/platform/device';
import { useSettings } from './settings';
import { useUi } from './ui';

interface AccountsStore {
  accounts: AccountsState;
  ai: AiStatus;
  aiChecked: boolean;
  loading: boolean;
  busy: ServiceId | AiProviderId | null;
  init(): Promise<void>;
  /** Vuelve a pedir el estado de las cuentas (Ajustes lo usa para completar nombre y plan sin frenar el arranque). */
  refresh(): Promise<void>;
  refreshAi(): Promise<void>;
  login(service: ServiceId): Promise<void>;
  logout(service: ServiceId): Promise<void>;
  /** Conecta Spotify con la cookie de tu navegador. Devuelve el error, si lo hay. */
  spotifyCookie(value: string): Promise<string | null>;
  /** Conecta Spotify con tu propia app vía OAuth 2.0 + PKCE (loopback 127.0.0.1). */
  spotifyPkce(clientId: string): Promise<string | null>;
  loginAi(provider: AiProviderId): Promise<void>;
  /** Abrir la forma alternativa de conectar Spotify (copiar la sesión del navegador). */
  spotifyHelp: boolean;
  setSpotifyHelp(open: boolean): void;
}

/** Texto de la pausa que pidió Spotify: «Spotify limitado, reintento en 3 min». */
export function limitedLabel(retryAt: number | undefined, now = Date.now()): string {
  const seconds = Math.max(0, Math.ceil(((retryAt ?? now) - now) / 1000));
  if (seconds < 60) return `Spotify limitado, reintento en ${Math.max(1, seconds)} s`;
  return `Spotify limitado, reintento en ${Math.ceil(seconds / 60)} min`;
}

const NAMES: Record<ServiceId, string> = { youtube: 'YouTube Music', spotify: 'Spotify' };

/** Quien guarde datos de un servicio se apunta aquí para borrarlos al desconectarlo (sin import circular). */
export const onLogout = new Set<(service: ServiceId) => void>();
let aiRefreshId = 0;

/** La IA que se usará: la elegida si aquí está lista; si no, la que más conviene en este aparato. */
export const pickAi = (status: AiStatus, preferred: string): AiProviderStatus | null => chooseAi(status.providers, preferred, device);

export function useActiveAi(): AiProviderStatus | null {
  const ai = useAccounts((s) => s.ai);
  const preferred = useSettings((s) => s.aiProvider);
  return pickAi(ai, preferred);
}

/** Normaliza cualquier estado de cuentas recibido por IPC para que nunca falten campos ni tipos. */
export function safeAccountsState(raw: Partial<AccountsState> | null | undefined): AccountsState {
  const clean = (s: Partial<AccountStatus> | undefined): AccountStatus => ({
    connected: Boolean(s?.connected),
    name: typeof s?.name === 'string' ? s.name : undefined,
    avatar: typeof s?.avatar === 'string' ? s.avatar : undefined,
    handle: typeof s?.handle === 'string' ? s.handle : undefined,
    plan: typeof s?.plan === 'string' ? s.plan : undefined,
    error: typeof s?.error === 'string' ? s.error : undefined,
    issue: s?.issue === 'limited' || s?.issue === 'offline' || s?.issue === 'unavailable' ? s.issue : undefined,
    retryAt: typeof s?.retryAt === 'number' && Number.isFinite(s.retryAt) ? s.retryAt : undefined,
    notice: typeof s?.notice === 'string' ? s.notice : undefined,
    exportProgress:
      s?.exportProgress && typeof s.exportProgress.done === 'number' && typeof s.exportProgress.total === 'number'
        ? s.exportProgress
        : undefined,
  });
  return { youtube: clean(raw?.youtube), spotify: clean(raw?.spotify) };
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
    bridge.accounts.onChange((accounts) => set({ accounts: safeAccountsState(accounts) }));
    void get().refreshAi();
    try {
      set({ accounts: safeAccountsState(await bridge.accounts.get()) });
    } catch (error) {
      console.warn('[cuentas]', error);
    } finally {
      set({ loading: false });
    }
  },
  refresh: async () => {
    try {
      set({ accounts: safeAccountsState(await bridge.accounts.get()) });
    } catch (error) {
      console.warn('[cuentas]', error);
    }
  },
  refreshAi: async () => {
    const id = ++aiRefreshId;
    const ai = await bridge.ai.status().catch(() => ({ providers: [] }) as AiStatus);
    if (id !== aiRefreshId) return;
    set({ ai, aiChecked: true });
  },
  login: async (service) => {
    set({ busy: service });
    try {
      const accounts = safeAccountsState(await bridge.accounts.login(service));
      set({ accounts });
      const status = accounts[service];
      if (status.connected) useUi.getState().toast(`${NAMES[service]} conectado${status.name ? ` como ${status.name}` : ''}`, 'success');
      else if (service === 'spotify') {
        if (!status.error || status.error.includes('no dejó iniciar sesión')) set({ spotifyHelp: true });
        useUi.getState().toast(status.error || 'No se completó el inicio de sesión en Spotify.', 'info', { duration: 9000 });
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
      const accounts = safeAccountsState(await bridge.accounts.spotifyCookie(value));
      set({ accounts });
      if (!accounts.spotify.connected) return accounts.spotify.error || 'No pude confirmar la sesión de Spotify.';
      useUi.getState().toast(`Spotify conectado${accounts.spotify.name ? ` como ${accounts.spotify.name}` : ''}`, 'success');
      return null;
    } catch (error) {
      return errorMessage(error);
    } finally {
      set({ busy: null });
    }
  },
  spotifyPkce: async (clientId) => {
    if (!bridge.accounts.spotifyPkce) return 'Spotify PKCE solo está disponible en la app de escritorio.';
    set({ busy: 'spotify' });
    try {
      const accounts = safeAccountsState(await bridge.accounts.spotifyPkce(clientId));
      set({ accounts });
      if (!accounts.spotify.connected) return accounts.spotify.error || 'No pude confirmar tu conexión PKCE con Spotify.';
      useUi.getState().toast(`Spotify conectado con tu app${accounts.spotify.name ? ` como ${accounts.spotify.name}` : ''}`, 'success');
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
      set({ accounts: safeAccountsState(await bridge.accounts.logout(service)) });
      onLogout.forEach((forget) => forget(service));
      useUi.getState().toast(`Sesión de ${NAMES[service]} cerrada en Atlas Sónico`, 'info');
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
    } finally {
      set({ busy: null });
    }
  },
  loginAi: async (provider) => {
    set({ busy: provider });
    try {
      const ai = await bridge.ai.login(provider);
      ++aiRefreshId;
      set({ ai, aiChecked: true });
      const status = ai.providers.find((p) => p.id === provider);
      if (status?.signedIn) {
        useSettings.getState().set({ aiProvider: provider });
        useUi.getState().toast(`${status.label} conectado. Lo usaré para entender tus búsquedas.`, 'success');
      } else if (provider === 'gemini' && status?.installed && status.signedIn === null) {
        // Una versión antigua de Antigravity no dice si hay sesión: se confirma con la primera exploración.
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
