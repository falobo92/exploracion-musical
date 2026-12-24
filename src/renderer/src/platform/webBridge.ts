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
import { taggedSongs } from '@shared/listenbrainz';
import { wikiPages } from '@shared/wikiPages';
import { api, call, callStream } from './api';
import { createDesk } from './desk';
import { deskParts } from './deskParts';
import { relayHello, relaySend } from './relaySend';
import { isCli } from '@shared/aiDevices';
import { isTouch } from './device';
import { IframePlayer } from './iframePlayer';

/**
 * Puente de la versión web (Vercel). Las búsquedas en YouTube Music y la IA pasan por la
 * función del servidor (`/api`), que pide tu sesión; MusicBrainz y Wikipedia se consultan
 * directo desde el navegador y la música suena con el reproductor embebido de YouTube.
 * Con tu computador unido a la web suma lo que solo existe en él: Claude, ChatGPT, Ollama, los discos de
 * Discogs y tus cuentas de YouTube Music y Spotify.
 */
const desktopOnly = (what: string) => () =>
  Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', `${what} se hace en la app de tu computador.`)));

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
  /** Las IA que presta el computador. */
  let fromDesk = new Set<string>();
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

  const desk = createDesk({
    send: relaySend,
    paired: relayHello,
    pair: desktopOnly('Unir el computador'),
    forget: async () => void (await api('relay/forget', { body: {} })),
  });
  const parts = deskParts(desk.client);
  const online = () => desk.state().online;
  const needsDesk = <A extends unknown[], T>(what: string, run: (...args: A) => Promise<T>) => (...args: A): Promise<T> =>
    online() ? run(...args) : Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', `${what} necesita tu computador encendido, con Atlas abierto y unido a la web.`)));
  /** Lo que solo sabe el computador: sin él, nada (no es un error). */
  const ifDesk = <T,>(run: () => Promise<T>, empty: T): Promise<T> => (online() ? run().catch(() => empty) : Promise.resolve(empty));

  /** YouTube frena a veces a los servidores de la web, no a tu casa: ese rato busca el computador. */
  let blockedUntil = 0;
  const orDesk = <A extends unknown[], T>(server: (...args: A) => Promise<T>, theirs: (...args: A) => Promise<T>) => async (...args: A): Promise<T> => {
    if (Date.now() < blockedUntil && online()) return theirs(...args);
    try {
      return await server(...args);
    } catch (error) {
      if (!/YouTube está frenando/.test((error as Error)?.message)) throw error;
      // Un silencio suele ser pasajero; un bloqueo del servidor, no.
      blockedUntil = Date.now() + (/no respondió/.test((error as Error).message) ? 60_000 : 5 * 60_000);
      if (!online()) throw error;
      return theirs(...args);
    }
  };

  return {
    platform: 'web',
    desk: desk.bridge,
    accounts: {
      get: () => ifDesk(() => desk.client.call<AccountsState>('accounts.get', []), DISCONNECTED),
      login: desktopOnly('Conectar cuentas'),
      logout: desktopOnly('Desconectar cuentas'),
      spotifyCookie: desktopOnly('Conectar Spotify'),
      onChange: () => () => undefined,
    },
    ytm: {
      search: orDesk((q, o) => call<Track[]>('yt/search', { query: { q, limit: o?.limit, kinds: o?.kinds?.join(',') } }), parts.ytm.search),
      searchPlaylists: orDesk((q, limit) => call<PlaylistSummary[]>('yt/playlists', { query: { q, limit } }), parts.ytm.searchPlaylists),
      playlistTracks: orDesk((id, limit) => call<Track[]>('yt/playlist', { query: { id, limit } }), parts.ytm.playlistTracks),
      radio: orDesk((v, limit) => call<Track[]>('yt/radio', { query: { v, limit } }), parts.ytm.radio),
      artistSongs: orDesk((artist, limit, artistId, years) => call<Track[]>('yt/artist-songs', { query: { artist, limit, artistId, from: years?.from, to: years?.to } }), parts.ytm.artistSongs),
      artists: orDesk((name) => call<ArtistListing[]>('yt/artists', { query: { name } }), parts.ytm.artists),
      artistPage: orDesk((name, artistId) => call<ArtistPage | null>('yt/artist-page', { query: { name, artistId } }), parts.ytm.artistPage),
      album: orDesk((id) => call<Track[]>('yt/album', { query: { id } }), parts.ytm.album),
      suggestions: (q) => (q.trim() ? call<string[]>('yt/suggest', { query: { q } }).catch(() => []) : Promise.resolve([])),
      passList: async (ids) => (await call<{ list: string | null }>('yt/pass', { query: { v: ids.join(',') } })).list,
      myPlaylists: needsDesk('Ver tus listas', parts.ytm.myPlaylists),
      likedSongs: needsDesk('Ver tus «Me gusta»', parts.ytm.likedSongs),
      createPlaylist: needsDesk('Guardar en YouTube Music', parts.ytm.createPlaylist),
      rate: needsDesk('El «Me gusta»', parts.ytm.rate),
    },
    spotify: {
      search: needsDesk('Buscar en Spotify', parts.spotify.search),
      searchPlaylists: (...a) => ifDesk(() => parts.spotify.searchPlaylists(...a), []),
      myPlaylists: needsDesk('Ver tus listas', parts.spotify.myPlaylists),
      playlistTracks: needsDesk('Abrir listas de Spotify', parts.spotify.playlistTracks),
      createPlaylist: needsDesk('Guardar en Spotify', parts.spotify.createPlaylist),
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
      labelReleases: (label, limit) => mb.labelReleases(label, limit),
      archivalReleases: (query) => mb.archivalReleases(query),
    },
    wikidata: {
      artists: (query) => wikidata.artists(query),
      identify: (artists) => wikidata.identify(artists),
    },
    indie: {
      releases: ({ countryCode, tag, order }) => call<IndieRelease[]>('indie', { query: { country: countryCode, tag, order } }),
    },
    crates: {
      info: () => ifDesk(parts.crates.info, null),
      dig: (...a) => ifDesk(() => parts.crates.dig(...a), []),
      alive: (...a) => ifDesk(() => parts.crates.alive(...a), false),
      past: (...a) => ifDesk(() => parts.crates.past(...a), {}),
      discs: (...a) => ifDesk(() => parts.crates.discs(...a), []),
      byLabel: (...a) => ifDesk(() => parts.crates.byLabel(...a), []),
      archaeology: (...a) => ifDesk(() => parts.crates.archaeology(...a), []),
    },
    archive: {
      search: (query) => call('archive/search', { query: { q: query.query, country: query.country, creators: query.creators?.join('|'), from: query.yearFrom, to: query.yearTo, rows: query.rows, page: query.page, collections: query.collections?.join(',') } }),
      item: (id) => call('archive/item', { query: { id } }),
    },
    radio: {
      stations: (query) => call('radio/stations', { query: { country: query.countryCode, tag: query.tag, name: query.name, limit: query.limit } }),
    },
    ai: {
      status: async () => {
        const [server, local, theirs] = await Promise.all([
          serverAi(),
          isTouch ? null : ollamaStatus((url, init) => fetch(url, init)),
          ifDesk<AiProviderStatus[]>(parts.ai.providers, []),
        ]);
        const own = local ? [...server, local] : server;
        fromDesk = new Set();
        const lend = (p: AiProviderStatus): AiProviderStatus => {
          const other = p.installed && p.signedIn !== false ? undefined : theirs.find((t) => t.id === p.id && t.installed && t.signedIn !== false);
          if (!other) return p;
          fromDesk.add(p.id);
          return isKeyId(p.id) ? { ...other, account: 'con la clave de tu computador' } : other;
        };
        const merged = own.map(lend);
        const more = theirs.filter((t) => (isCli(t.id) || t.id === 'ollama') && !merged.some((p) => p.id === t.id));
        for (const p of more) fromDesk.add(p.id);
        return { providers: [...more, ...merged] };
      },
      login: desktopOnly('Conectar tu cuenta de IA'),
      run: async (job, provider, choice, streamId) => {
        if (isCli(provider) || fromDesk.has(provider)) return needsDesk('Esta IA', () => parts.ai.run(job, provider, choice, streamId, (event) => deltaListeners.forEach((l) => l(event))))();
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
                temperature: job.task === 'info' || job.task === 'places' || job.task === 'leads' || job.task === 'doubts' ? 0.35 : job.task === 'picks' ? 0.45 : 0.65,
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
      cancel: async (streamId) => {
        if (!parts.ai.cancel(streamId)) running.get(streamId)?.abort();
      },
      onDelta: (listener) => {
        deltaListeners.add(listener);
        return () => deltaListeners.delete(listener);
      },
      limits: (provider) => (fromDesk.has(provider) ? ifDesk(() => parts.ai.limits(provider), null) : Promise.resolve(null)),
      keyStatus: (id) => call<KeyStatus>(keyPath(id)),
      saveKey: (id, key) => call<KeyStatus>(keyPath(id), { body: { action: 'save', key } }),
      removeKey: (id) => call<KeyStatus>(keyPath(id), { body: { action: 'remove' } }),
    },
    knowledge: {
      summary: (topic, options) => wikipediaSummary((url, init) => fetch(url, init), topic, options).catch(() => null),
      scene: (options) => wikiScene((url, init) => fetch(url, init), options),
      pages: (query) => wikiPages((url, init) => fetch(url, init), query),
      tagged: (query) => taggedSongs((url, init) => fetch(url, init), query),
      // Deezer no permite CORS: lo consulta el servidor.
      tempos: (songs) => call<Array<{ bpm?: number; seconds?: number } | null>>('tempos', { body: { songs } }),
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
      rate: needsDesk('El «Me gusta»', parts.ytm.rate),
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
