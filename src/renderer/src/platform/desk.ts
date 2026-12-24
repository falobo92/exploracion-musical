import { encodeBridgeError, type DeskBridge, type DeskState } from '@shared/bridge';
import type { DeskPlay } from '@shared/link';
import { LinkClient, type LinkSend } from './linkClient';

/** El computador emparejado, visto desde el teléfono: si contesta o no, y las llamadas que se le hacen. */

export interface DeskOptions {
  send: LinkSend;
  /** `online` falta si hay que preguntárselo al computador. */
  paired: () => Promise<{ paired: boolean; name?: string; online?: boolean }>;
  pair: (url: string, code: string) => Promise<void>;
  forget: () => Promise<void>;
  login?: (user: string, password: string) => Promise<void>;
  scan?: () => Promise<string | null>;
}

export interface Desk {
  bridge: DeskBridge;
  client: LinkClient;
  state: () => DeskState;
}

export function createDesk(options: DeskOptions): Desk {
  let state: DeskState = { paired: false, online: false };
  const listeners = new Set<(state: DeskState) => void>();
  const set = (patch: Partial<DeskState>) => {
    const next = { ...state, ...patch };
    if (next.paired === state.paired && next.online === state.online && next.name === state.name) return state;
    state = next;
    for (const listener of listeners) listener(state);
    return state;
  };
  const client = new LinkClient(options.send, (online) => set({ online: online && state.paired }));
  let epoch = 0;
  let checking: Promise<DeskState> | null = null;
  const check = () => {
    if (checking) return checking;
    const mine = epoch;
    const run = (async () => {
      const { paired, name, online } = await options.paired();
      if (mine !== epoch) return state;
      if (!paired) return set({ paired: false, online: false, name: undefined });
      if (online !== undefined) return set({ paired: true, online, name });
      const hello = await client.hello();
      if (mine !== epoch) return state;
      // Lo quitaste desde el computador: el token ya no abre nada.
      if (hello === 'rejected') {
        await options.forget().catch(() => undefined);
        if (mine !== epoch) return state;
        return set({ paired: false, online: false, name: undefined });
      }
      return set({ paired: true, online: hello === 'ok', name });
    })().finally(() => {
      if (checking === run) checking = null;
    });
    checking = run;
    return run;
  };
  return {
    client,
    state: () => state,
    bridge: {
      state: () => state,
      check,
      pair: async (url, code) => {
        await options.pair(url, code);
        epoch++;
        checking = null;
        return check();
      },
      login: options.login && (async (user, password) => {
        await options.login!(user, password);
        epoch++;
        checking = null;
        return check();
      }),
      scan: options.scan,
      forget: async () => {
        epoch++;
        checking = null;
        await options.forget();
        return set({ paired: false, online: false, name: undefined });
      },
      onChange: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      syncLibrary: <T,>(data: T) => client.call<T>('library.sync', [data]),
      play: (play: DeskPlay) => client.call<void>('desk.play', [play]),
    },
  };
}

/** Lo que trae el QR (o lo pegado a mano): la dirección y el código. */
export function readPairing(text: string): { url: string; code: string } {
  try {
    const url = new URL(text.trim());
    const code = /^#emparejar=([A-Z0-9]{8})$/.exec(url.hash)?.[1];
    if (code && url.protocol === 'https:') return { url: url.origin, code };
  } catch {
    // no es una dirección
  }
  throw new Error(encodeBridgeError('NOT_FOUND', 'Ese código QR no es de Atlas Sónico. Ábrelo en Ajustes › Teléfono de tu computador.'));
}
