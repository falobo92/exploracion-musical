import { encodeBridgeError, type AtlasBridge } from '@shared/bridge';
import type { AccountsState, AiProviderStatus, AiRunResult, ArtistListing, ArtistPage, CompatAiId, PlaylistSummary, Track } from '@shared/types';
import type { IndieRelease } from '@shared/bandcamp';
import { COMPAT_IDS, isKeyId, keyProvider, type KeyProviderId, type KeyStatus } from '@shared/aiApi';
import { MusicBrainzClient } from '@shared/musicbrainz';
import { WikidataClient } from '@shared/wikidata';
import { ollamaRun, ollamaStatus } from '@shared/ollama';
import { SYSTEM_PROMPT, buildPrompt, schemaFor } from '@shared/aiTasks';
import { wikipediaSummary } from '@shared/wikipedia';
import { wikiScene } from '@shared/wikiScene';
import { call, callStream } from './api';
import { device } from './device';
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

const keyPath = (id: KeyProviderId) => (id === 'geminiKey' ? 'ai/gemini' : `ai/keys/${id}`);

interface WebAiStatus {
  available: boolean;
  gatewayBlocked?: string;
  gemini?: KeyStatus;
  keys?: Partial<Record<CompatAiId, KeyStatus>>;
}

export const openSpotify: AtlasBridge['spotify']['open'] = async ({ uri, query }) => {
  const url = uri ? `https://open.spotify.com/${uri.split(':').slice(1).join('/')}` : `https://open.spotify.com/search/${encodeURIComponent(query ?? '')}`;
  window.open(url, '_blank', 'noopener');
};

export function createWebBridge(): AtlasBridge {
  const mb = new MusicBrainzClient((url, init) => fetch(url, init));
  const wikidata = new WikidataClient((url, init) => fetch(url, init));
  let player: IframePlayer | null = null;
  const getPlayer = () => (player ??= new IframePlayer());

  /** Peticiones en curso del servidor o del modelo local. */
  const running = new Map<string, AbortController>();
  const deltaListeners = new Set<(event: { id: string; text: string }) => void>();

  const serverAi = async (): Promise<AiProviderStatus[]> => {
    let status: WebAiStatus | null = null;
    try {
      status = await call<WebAiStatus>('ai/status');
    } catch {
      status = null;
    }
    return [
      keyProvider('geminiKey', status?.gemini),
      ...COMPAT_IDS.map((id) => keyProvider(id, status?.keys?.[id])),
      {
        id: 'gateway',
        label: 'IA de Vercel',
        installed: Boolean(status?.available),
        // Si Vercel acaba de pedir tarjeta, no se elige sola (se vuelve a probar en 1 h).
        signedIn: Boolean(status?.available) && !status?.gatewayBlocked,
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
      artistSongs: (artist, limit, artistId, years) => call<Track[]>('yt/artist-songs', { query: { artist, limit, artistId, from: years?.from, to: years?.to } }),
      artists: (name) => call<ArtistListing[]>('yt/artists', { query: { name } }),
      artistPage: (name, artistId) => call<ArtistPage | null>('yt/artist-page', { query: { name, artistId } }),
      album: (id) => call<Track[]>('yt/album', { query: { id } }),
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
      open: openSpotify,
    },
    musicbrainz: {
      artists: (q) => mb.artists(q),
      recordings: (ids, years) => mb.recordings(ids, years),
      locate: (name) => mb.locate(name),
      identify: (names, options) => mb.identify(names, options),
      areaCountries: (ids) => mb.areaCountries(ids),
      status: async () => mb.circuitState,
      credits: (artist, title) => mb.recordingCredits(artist, title),
    },
    wikidata: {
      artists: (query) => wikidata.artists(query),
      identify: (artists) => wikidata.identify(artists),
    },
    indie: {
      releases: ({ countryCode, tag, order }) => call<IndieRelease[]>('indie', { query: { country: countryCode, tag, order } }),
    },
    ai: {
      status: async () => {
        const [server, ollama] = await Promise.all([serverAi(), device === 'phone' ? null : ollamaStatus((url, init) => fetch(url, init))]);
        return { providers: ollama ? [...server, ollama] : server };
      },
      login: desktopOnly('Conectar tu cuenta de IA'),
      run: async (job, provider, choice, streamId) => {
        if (provider === 'gateway' || provider === 'ollama' || isKeyId(provider)) {
          const controller = new AbortController();
          if (streamId) running.set(streamId, controller);
          try {
            if (provider !== 'ollama') {
              const emit = (text: string) => streamId && deltaListeners.forEach((l) => l({ id: streamId, text }));
              return await callStream<AiRunResult>(
                'ai/run',
                {
                  body: { job, provider: provider === 'geminiKey' ? 'gemini' : provider, choice, stream: true },
                  signal: controller.signal,
                },
                emit,
              );
            }
            return await ollamaRun(
              (url, init) => fetch(url, init),
              {
                system: SYSTEM_PROMPT,
                prompt: buildPrompt(job),
                choice,
                schema: schemaFor(job),
                temperature: job.task === 'info' || job.task === 'places' ? 0.35 : job.task === 'picks' ? 0.45 : 0.65,
                signal: controller.signal,
              },
              (text) => streamId && deltaListeners.forEach((l) => l({ id: streamId, text })),
            );
          } finally {
            if (streamId) running.delete(streamId);
          }
        }
        throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA está disponible en la app de escritorio.'));
      },
      cancel: async (streamId) => running.get(streamId)?.abort(),
      onDelta: (listener) => {
        deltaListeners.add(listener);
        return () => deltaListeners.delete(listener);
      },
      limits: async () => null,
      keyStatus: (id) => call<KeyStatus>(keyPath(id)),
      saveKey: (id, key) => call<KeyStatus>(keyPath(id), { body: { action: 'save', key } }),
      removeKey: (id) => call<KeyStatus>(keyPath(id), { body: { action: 'remove' } }),
    },
    knowledge: {
      summary: (topic, options) => wikipediaSummary((url, init) => fetch(url, init), topic, options).catch(() => null),
      scene: (options) => wikiScene((url, init) => fetch(url, init), options),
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
      rate: desktopOnly('Me gusta en YouTube Music'),
      onState: (l) => getPlayer().onState(l),
      onCommand: (l) => getPlayer().onCommand(l),
    },
    system: {
      openExternal: async (url) => {
        window.open(url, '_blank', 'noopener');
      },
      version: async () => 'web',
      // En la web no hay nada fuera de la página: la interfaz borra lo suyo y recarga.
      reset: async () => undefined,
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
