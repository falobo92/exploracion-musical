import { encodeBridgeError, type AtlasBridge } from '@shared/bridge';
import type { AccountsState, AiPlan, AiProviderStatus, PlaylistSummary, Track } from '@shared/types';
import { MusicBrainzClient } from '@shared/musicbrainz';
import { ollamaPlan, ollamaStatus } from '@shared/ollama';
import { wikipediaSummary } from '@shared/wikipedia';
import { call } from './api';
import { IframePlayer } from './iframePlayer';

/**
 * Puente de la versión web (Vercel). Las búsquedas en YouTube Music y la IA pasan por la
 * función del servidor (`/api`), que pide tu sesión; MusicBrainz y Wikipedia se consultan
 * directo desde el navegador y la música suena con el reproductor embebido de YouTube.
 * Tus listas y «Me gusta» de YouTube Music / Spotify siguen siendo de la app de escritorio.
 */
const desktopOnly = (what: string) => () =>
  Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', `${what} está disponible en la app de escritorio.`)));

const DISCONNECTED: AccountsState = { youtube: { connected: false }, spotify: { connected: false } };

/** Modelos elegidos en Ajustes para cada IA de la versión web. */
const models = { gateway: undefined as string | undefined, gemini: '' };
export function setAiModels(next: { gateway?: string; gemini?: string }): void {
  models.gateway = next.gateway;
  models.gemini = next.gemini ?? '';
}

/** Lo que el servidor cuenta de Gemini con tu clave (sin la clave). */
export interface GeminiKeyStatus {
  configured: boolean;
  source: 'settings' | 'env' | null;
  hint?: string;
  savedAt?: number;
  models: Array<{ id: string; label: string; hint?: string }>;
  canSave: boolean;
  error?: string;
}

interface WebAiStatus {
  available: boolean;
  gatewayBlocked?: string;
  gemini?: GeminiKeyStatus;
}

export function createWebBridge(): AtlasBridge {
  const mb = new MusicBrainzClient((url, init) => fetch(url, init));
  let player: IframePlayer | null = null;
  const getPlayer = () => (player ??= new IframePlayer());

  const serverAi = async (): Promise<AiProviderStatus[]> => {
    let status: WebAiStatus | null = null;
    try {
      status = await call<WebAiStatus>('ai/status');
    } catch {
      status = null;
    }
    const gemini = status?.gemini;
    const geminiModel = gemini?.models.find((m) => m.id === models.gemini) ?? gemini?.models[0];
    return [
      {
        id: 'geminiKey',
        label: 'Gemini',
        installed: true,
        signedIn: Boolean(gemini?.configured),
        account: gemini?.configured ? [geminiModel?.label, gemini.hint && `clave …${gemini.hint}`].filter(Boolean).join(' · ') : undefined,
        error: gemini?.error,
      },
      {
        id: 'gateway',
        label: 'IA de Vercel',
        installed: Boolean(status?.available),
        // Si Vercel acaba de pedir tarjeta, no se elige sola (se vuelve a probar en 1 h).
        signedIn: Boolean(status?.available) && !status?.gatewayBlocked,
        account: models.gateway,
        error: status?.available ? status.gatewayBlocked : undefined,
      },
    ];
  };

  return {
    platform: 'web',
    accounts: {
      get: async () => DISCONNECTED,
      login: desktopOnly('Conectar cuentas'),
      logout: async () => DISCONNECTED,
      spotifyCookie: desktopOnly('Conectar Spotify'),
      onChange: () => () => undefined,
    },
    ytm: {
      search: (q, o) => call<Track[]>('yt/search', { query: { q, limit: o?.limit, kinds: o?.kinds?.join(',') } }),
      searchPlaylists: (q, limit) => call<PlaylistSummary[]>('yt/playlists', { query: { q, limit } }),
      playlistTracks: (id, limit) => call<Track[]>('yt/playlist', { query: { id, limit } }),
      radio: (v, limit) => call<Track[]>('yt/radio', { query: { v, limit } }),
      suggestions: (q) => (q.trim() ? call<string[]>('yt/suggest', { query: { q } }).catch(() => []) : Promise.resolve([])),
      myPlaylists: desktopOnly('Tus listas de YouTube Music'),
      likedSongs: desktopOnly('Tus Me gusta de YouTube Music'),
      createPlaylist: desktopOnly('Guardar en YouTube Music'),
      rate: desktopOnly('Me gusta en YouTube Music'),
    },
    spotify: {
      search: desktopOnly('Buscar en Spotify'),
      myPlaylists: desktopOnly('Tus listas de Spotify'),
      playlistTracks: desktopOnly('Abrir listas de Spotify'),
      createPlaylist: desktopOnly('Guardar en Spotify'),
      open: async ({ uri, query }) => {
        const url = uri
          ? `https://open.spotify.com/${uri.split(':').slice(1).join('/')}`
          : `https://open.spotify.com/search/${encodeURIComponent(query ?? '')}`;
        window.open(url, '_blank', 'noopener');
      },
    },
    musicbrainz: {
      artists: (q) => mb.artists(q),
      locate: (name) => mb.locate(name),
      identify: (names) => mb.identify(names),
      areaCountries: (ids) => mb.areaCountries(ids),
    },
    ai: {
      status: async () => {
        const [server, ollama] = await Promise.all([serverAi(), ollamaStatus((url, init) => fetch(url, init))]);
        return { providers: [...server, ollama] };
      },
      login: desktopOnly('Conectar tu cuenta de IA'),
      plan: async (request, provider, model) => {
        if (provider === 'geminiKey') return call<AiPlan>('ai/plan', { body: { request, provider: 'gemini', model: (model ?? models.gemini) || undefined } });
        if (provider === 'gateway') return call<AiPlan>('ai/plan', { body: { request, model: model || models.gateway } });
        if (provider === 'ollama') return ollamaPlan((url, init) => fetch(url, init), request, {}, model || undefined);
        throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA está disponible en la app de escritorio.'));
      },
    },
    knowledge: {
      summary: (topic, lang) => wikipediaSummary((url, init) => fetch(url, init), topic, lang).catch(() => null),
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
      onState: (l) => getPlayer().onState(l),
      onCommand: (l) => getPlayer().onCommand(l),
    },
    system: {
      openExternal: async (url) => {
        window.open(url, '_blank', 'noopener');
      },
      version: async () => 'web',
      updates: {
        // La web se actualiza sola con cada despliegue: no hay nada que instalar.
        state: async () => ({ status: 'unsupported', version: 'web' }),
        check: async () => ({ status: 'unsupported', version: 'web' }),
        install: async () => undefined,
        onChange: () => () => undefined,
      },
    },
  };
}
