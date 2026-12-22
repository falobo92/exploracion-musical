import { KEY_IDS } from '@shared/aiApi';
import { YouTubeService } from '@shared/youtubeService';
import * as keyAi from '../../../../../server/keys';
import { setKv } from '../../../../../server/store';
import { native, nativeFetch, onNative } from './native';

/** Lo pesado de la app de iPhone: el cliente de YouTube y las IA con clave, que se guardan en el llavero. */

const limited = (auth?: 'youtube') =>
  ((input: RequestInfo | URL, init?: RequestInit) => {
    const timeout = AbortSignal.timeout(10_000);
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    return nativeFetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }, auth);
  }) as typeof fetch;

let service: YouTubeService | null = null;
export function youtube(): YouTubeService {
  service ??= new YouTubeService({
    isLoggedIn: () => native<boolean>({ op: 'youtube.session' }),
    // Las cookies de verdad las pone la capa nativa al salir; esto solo le dice al cliente que hay sesión.
    cookie: async () => 'atlas=1',
    userAgent: () => undefined,
    fetch: limited('youtube'),
    anonymousFetch: limited(),
    onChange: (listener) => void onNative((event) => event.type === 'session' && listener()),
  });
  return service;
}

let ready = false;
export function keys() {
  if (!ready) {
    ready = true;
    setKv(keyAi.deviceKv({
      get: async (key) => {
        const raw = await native<string | null>({ op: 'secret.get', key });
        return raw ? (JSON.parse(raw) as unknown) : null;
      },
      set: async (key, value) => void (await native({ op: 'secret.set', key, value: JSON.stringify(value) })),
      remove: async (key) => void (await native({ op: 'secret.remove', key })),
    }));
  }
  return {
    ...keyAi,
    forgetKeys: async () => {
      for (const id of KEY_IDS) await keyAi.removeKey(id).catch(() => undefined);
    },
  };
}
