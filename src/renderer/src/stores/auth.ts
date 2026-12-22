import { create } from 'zustand';
import type { GATEWAY_MODELS } from '@shared/types';
import { api, ApiError, setUnauthorizedHandler } from '@/platform/api';
import { inPhoneApp, servedByDesk } from '@/platform/device';

/**
 * Acceso a la versión web. Las apps no lo necesitan (status 'desktop').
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
  init(open: boolean): void;
  login(user: string, password: string): Promise<void>;
  logout(everywhere?: boolean): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  refresh(): Promise<void>;
}

const hasHint = () => document.cookie.split(';').some((c) => c.trim() === 'atlas_in=1');

let mutation: Promise<void> = Promise.resolve();
let pending = 0;
let refreshRequest: AbortController | null = null;

function cancelRefresh() {
  refreshRequest?.abort();
  refreshRequest = null;
}

export const useAuth = create<AuthStore>((set, get) => {
  const expire = () => {
    cancelRefresh();
    if (get().status === 'in') set({ status: 'out', session: null, notice: 'Tu sesión terminó. Vuelve a entrar.' });
  };
  const listen = () => setUnauthorizedHandler(() => {
    if (!pending) expire();
  });
  // Las respuestas de login, logout y contraseña cambian cookies. Se ejecutan en orden.
  const mutate = (job: () => Promise<void>): Promise<void> => {
    pending++;
    cancelRefresh();
    listen();
    const next = mutation.then(job).finally(() => {
      pending--;
      listen();
    });
    mutation = next.catch(() => undefined);
    return next;
  };
  return {
    // Se decide al cargar para no mostrar ni un instante la pantalla equivocada.
    status: window.atlas || inPhoneApp || servedByDesk ? 'desktop' : hasHint() ? 'in' : 'checking',
    session: null,
    notice: null,

    init: (open) => {
      if (open) {
        set({ status: 'desktop' });
        return;
      }
      listen();
      set({ status: hasHint() ? 'in' : 'checking' });
      void get().refresh();
    },

    refresh: async () => {
      if (pending || get().status === 'desktop' || get().status === 'out') return;
      cancelRefresh();
      const request = new AbortController();
      refreshRequest = request;
      try {
        const session = await api<SessionInfo>('session', { quiet: true, signal: request.signal });
        if (refreshRequest === request) set({ status: 'in', session });
      } catch (error) {
        if (refreshRequest !== request) return;
        if (error instanceof ApiError && error.status === 401) set({ status: 'out', session: null });
        // Sin conexión: se mantiene lo que había (la interfaz sigue usable con la caché).
        else if (get().status === 'checking') set({ status: hasHint() ? 'in' : 'out' });
      } finally {
        if (refreshRequest === request) refreshRequest = null;
      }
    },

    login: (user, password) => mutate(async () => {
      const session = await api<SessionInfo>('login', { body: { user, password }, quiet: true });
      set({ status: 'in', session, notice: null });
    }),

    logout: (everywhere = false) => mutate(async () => {
      try {
        await api(everywhere ? 'logout-all' : 'logout', { body: {}, quiet: true });
        set({ status: 'out', session: null, notice: everywhere ? 'Cerraste la sesión en todos tus dispositivos.' : null });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
        expire();
      }
    }),

    changePassword: (current, next) => mutate(async () => {
      try {
        const session = await api<SessionInfo>('password', { body: { current, next }, quiet: true });
        set({ session });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) expire();
        throw error;
      }
    }),
  };
});
