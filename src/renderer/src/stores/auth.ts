import { create } from 'zustand';
import type { GATEWAY_MODELS } from '@shared/types';
import { api, ApiError, setUnauthorizedHandler } from '@/platform/api';

/**
 * Acceso a la versión web. La app de escritorio no lo necesita (status 'desktop').
 * Para que la app aparezca al instante, se fía de la cookie «hay sesión» y lo confirma
 * con el servidor en segundo plano.
 */

export interface SessionInfo {
  user: string;
  /** Sigue con la contraseña inicial: hay que cambiarla. */
  initialPassword: boolean;
  /** Hay Redis conectado (se puede cambiar la contraseña y sincronizar). */
  storage: boolean;
  ai: { available: boolean; models: typeof GATEWAY_MODELS };
  minPassword: number;
}

type Status = 'desktop' | 'checking' | 'in' | 'out';

interface AuthStore {
  status: Status;
  session: SessionInfo | null;
  /** Mensaje si la sesión terminó sola (caducó o se cerró en otro dispositivo). */
  notice: string | null;
  init(isDesktop: boolean): void;
  login(user: string, password: string): Promise<void>;
  logout(everywhere?: boolean): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  refresh(): Promise<void>;
}

const hasHint = () => document.cookie.split(';').some((c) => c.trim().startsWith('atlas_in=1'));

export const useAuth = create<AuthStore>((set, get) => ({
  // Se decide al cargar para no mostrar ni un instante la pantalla equivocada.
  status: window.atlas ? 'desktop' : hasHint() ? 'in' : 'checking',
  session: null,
  notice: null,

  init: (isDesktop) => {
    if (isDesktop) {
      set({ status: 'desktop' });
      return;
    }
    setUnauthorizedHandler(() => {
      if (get().status === 'in') set({ status: 'out', session: null, notice: 'Tu sesión terminó. Vuelve a entrar.' });
    });
    set({ status: hasHint() ? 'in' : 'checking' });
    void get().refresh();
  },

  refresh: async () => {
    try {
      const session = await api<SessionInfo>('session', { quiet: true });
      set({ status: 'in', session });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) set({ status: 'out', session: null });
      // Sin conexión: se mantiene lo que había (la interfaz sigue usable con la caché).
      else if (get().status === 'checking') set({ status: hasHint() ? 'in' : 'out' });
    }
  },

  login: async (user, password) => {
    const session = await api<SessionInfo>('login', { body: { user, password }, quiet: true });
    set({ status: 'in', session, notice: null });
  },

  logout: async (everywhere = false) => {
    await api(everywhere ? 'logout-all' : 'logout', { body: {}, quiet: true }).catch(() => undefined);
    set({ status: 'out', session: null, notice: everywhere ? 'Cerraste la sesión en todos tus dispositivos.' : null });
  },

  changePassword: async (current, next) => {
    const session = await api<SessionInfo>('password', { body: { current, next }, quiet: true });
    set({ session });
  },
}));
