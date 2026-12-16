import { create } from 'zustand';
import type { AccountsState, AiStatus, ServiceId } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { useUi } from './ui';

interface AccountsStore {
  accounts: AccountsState;
  ai: AiStatus;
  loading: boolean;
  busy: ServiceId | null;
  init(): Promise<void>;
  refreshAi(): Promise<void>;
  login(service: ServiceId): Promise<void>;
  logout(service: ServiceId): Promise<void>;
}

const NAMES: Record<ServiceId, string> = { youtube: 'YouTube Music', spotify: 'Spotify' };

export const useAccounts = create<AccountsStore>((set, get) => ({
  accounts: { youtube: { connected: false }, spotify: { connected: false } },
  ai: { available: false, models: [] },
  loading: true,
  busy: null,
  init: async () => {
    bridge.accounts.onChange((accounts) => set({ accounts }));
    try {
      const accounts = await bridge.accounts.get();
      set({ accounts });
    } catch (error) {
      console.warn('[cuentas]', error);
    } finally {
      set({ loading: false });
    }
    void get().refreshAi();
  },
  refreshAi: async () => {
    const ai = await bridge.ai.status().catch(() => ({ available: false, models: [] }));
    set({ ai });
  },
  login: async (service) => {
    set({ busy: service });
    try {
      const accounts = await bridge.accounts.login(service);
      set({ accounts });
      const status = accounts[service];
      if (status.connected) useUi.getState().toast(`${NAMES[service]} conectado${status.name ? ` como ${status.name}` : ''}`, 'success');
      else useUi.getState().toast(`No se completó el inicio de sesión en ${NAMES[service]}.`, 'info');
    } catch (error) {
      useUi.getState().toast(errorMessage(error), 'error');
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
}));
