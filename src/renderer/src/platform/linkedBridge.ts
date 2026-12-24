import { encodeBridgeError, type AtlasBridge } from '@shared/bridge';
import type { AccountsState } from '@shared/types';
import { createDesk } from './desk';
import { deskParts } from './deskParts';
import { IframePlayer } from './iframePlayer';
import { openSpotify } from './webBridge';

/**
 * El navegador del teléfono abriendo lo que sirve tu computador: todo lo hace él, menos el sonido, que sale
 * del reproductor de YouTube de la página. Lo que lo identifica es una cookie que ningún script puede leer.
 */

const inComputer = (what: string) => () => Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', `${what} se hace en tu computador.`)));

export function createLinkedBridge(): AtlasBridge {
  const send = (path: string, init: { method: string; body?: string; signal?: AbortSignal }) =>
    fetch(path, { ...init, headers: { 'X-Atlas': '1', ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  const enter = async (path: string, data: Record<string, string>) => {
    const name = /iPad/.test(navigator.userAgent) ? 'iPad (Safari)' : /iPhone/.test(navigator.userAgent) ? 'iPhone (Safari)' : 'Navegador';
    const res = await send(path, { method: 'POST', body: JSON.stringify({ ...data, name }) }).catch(() => null);
    if (!res) throw new Error(encodeBridgeError('NETWORK', 'Tu computador no contesta. Revisa que Atlas Sónico esté abierto en él.'));
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!res.ok || !body.ok) throw new Error(encodeBridgeError('NOT_LOGGED_IN', body.message ?? 'No pude conectar este teléfono.'));
  };
  const desk = createDesk({
    send,
    // Lo sabe el computador, por la cookie: el ícono de la pantalla de inicio no comparte con Safari lo guardado aquí.
    paired: async () => ({ paired: true }),
    pair: (_url, code) => enter('/link/pair', { code }),
    login: (user, password) => enter('/link/login', { user, password }),
    forget: async () => {
      const res = await send('/link/leave', { method: 'POST', body: '{}' }).catch(() => null);
      // 401: el computador ya lo había quitado, así que desconectado está.
      if (!res?.ok && res?.status !== 401) throw new Error(encodeBridgeError('NETWORK', 'No se pudo desconectar en tu computador. Revisa que esté encendido e inténtalo de nuevo.'));
    },
  });
  const parts = deskParts(desk.client);
  const deltas = new Set<(event: { id: string; text: string }) => void>();
  let player: IframePlayer | null = null;
  const getPlayer = () => (player ??= new IframePlayer());
  const accounts = () => desk.client.call<AccountsState>('accounts.get', []);
  return {
    platform: 'linked',
    desk: desk.bridge,
    accounts: {
      get: accounts,
      login: inComputer('Conectar cuentas'),
      logout: inComputer('Desconectar cuentas'),
      spotifyCookie: inComputer('Conectar Spotify'),
      onChange: () => () => undefined,
    },
    ytm: parts.ytm,
    spotify: { ...parts.spotify, open: openSpotify },
    musicbrainz: parts.musicbrainz,
    wikidata: parts.wikidata,
    indie: parts.indie,
    crates: parts.crates,
    archive: parts.archive,
    radio: parts.radio,
    knowledge: parts.knowledge,
    ai: {
      status: async () => ({ providers: await parts.ai.providers() }),
      login: inComputer('Conectar tu IA'),
      run: (job, provider, choice, streamId) => parts.ai.run(job, provider, choice, streamId, (event) => deltas.forEach((l) => l(event))),
      cancel: async (streamId) => void parts.ai.cancel(streamId),
      onDelta: (listener) => {
        deltas.add(listener);
        return () => deltas.delete(listener);
      },
      limits: parts.ai.limits,
      keyStatus: parts.ai.keyStatus,
      saveKey: inComputer('Guardar claves'),
      removeKey: inComputer('Quitar claves'),
    },
    player: {
      load: (id, o) => getPlayer().load(id, o),
      play: () => getPlayer().play(),
      pause: () => getPlayer().pause(),
      seek: (s) => getPlayer().seek(s),
      setVolume: (v) => getPlayer().setVolume(v),
      setMuted: (m) => getPlayer().setMuted(m),
      setVideoRect: (r) => getPlayer().setVideoRect(r),
      stop: () => getPlayer().stop(),
      rate: parts.ytm.rate,
      onState: (l) => getPlayer().onState(l),
      onCommand: (l) => getPlayer().onCommand(l),
    },
    system: {
      openExternal: async (url) => void window.open(url, '_blank', 'noopener'),
      version: async () => 'teléfono',
      reset: async (options) => {
        if (options?.sessions) await desk.bridge.forget();
      },
      updates: {
        state: async () => ({ status: 'unsupported', version: 'teléfono' }),
        check: async () => ({ status: 'unsupported', version: 'teléfono' }),
        install: async () => undefined,
        onChange: () => () => undefined,
      },
    },
  };
}
