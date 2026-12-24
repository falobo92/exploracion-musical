import { encodeBridgeError, type AtlasBridge } from '@shared/bridge';
import type { AccountsState, AccountStatus, AiProviderStatus, PlayerState } from '@shared/types';
import type { AgentSync, AgentMethod, LinkReply } from '@shared/native';
import { isKeyId } from '@shared/aiApi';
import { isCli } from '@shared/aiDevices';
import { BandcampClient } from '@shared/bandcamp';
import { ArchiveOrgClient } from '@shared/archiveOrg';
import { RadioBrowserClient } from '@shared/radioBrowser';
import { MusicBrainzClient } from '@shared/musicbrainz';
import { WikidataClient } from '@shared/wikidata';
import { taggedSongs } from '@shared/listenbrainz';
import { wikiPages } from '@shared/wikiPages';
import { deezerTempos } from '@shared/deezer';
import { wikipediaSummary } from '@shared/wikipedia';
import { wikiScene } from '@shared/wikiScene';
import { createDesk } from '../desk';
import { deskParts } from '../deskParts';
import { listenNative, native, nativeFetch, onNative } from './native';

/**
 * La app de iPhone. Sola ya busca, investiga, usa tus claves de IA y suena con tu YouTube Music. Con tu
 * computador a mano suma lo que solo existe ahí: Claude, ChatGPT, Gemini con tu cuenta, Ollama, los discos de
 * Discogs y Spotify.
 */

const AGENT = 'AtlasSonico/2 (https://github.com/falobo92/exploracion-musical)';
const VOLUME_BY_BUTTONS = async () => undefined;
const needsDesk = (what: string) => new Error(encodeBridgeError('UNSUPPORTED', `${what} necesita tu computador: abre Atlas Sónico en él y empareja el teléfono en Ajustes.`));

export function createPhoneBridge(): AtlasBridge {
  listenNative();
  const web = ((input, init) => nativeFetch(input, init)) as typeof fetch;
  // El código de las IA con clave es el mismo de la web y usa el `fetch` global: aquí sale por la red del teléfono.
  const own = window.fetch.bind(window);
  window.fetch = (input, init) => (/^https:/.test(input instanceof Request ? input.url : String(input)) ? web(input, init) : own(input, init));

  // Fuera de https el portapapeles puede faltar: lo pone el teléfono.
  if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => native({ op: 'copy', text }) } });

  const desk = createDesk({
    send: async (path, init) => {
      const url = await native<string | null>({ op: 'link.info' });
      if (!url) throw needsDesk('Esto');
      return nativeFetch(`${url}${path}`, { ...init, headers: init.body ? { 'Content-Type': 'application/json' } : {} }, 'link');
    },
    paired: async () => {
      const url = await native<string | null>({ op: 'link.info' });
      return { paired: Boolean(url), name: url ? new URL(url).hostname.split('.')[0] : undefined };
    },
    pair: async (url, code) => {
      const reply = await native<LinkReply>({ op: 'link.pair', url, code, name: 'iPhone' });
      if (!reply.ok) throw new Error(encodeBridgeError('NOT_LOGGED_IN', reply.message));
    },
    forget: async () => void (await native({ op: 'link.forget' })),
    scan: () => native<string | null>({ op: 'scan' }),
  });
  const online = () => desk.state().online;
  const parts = deskParts(desk.client);
  /** Lo que solo sabe el computador: sin él, nada (no es un error). */
  const ifDesk = <T,>(run: () => Promise<T>, empty: T): Promise<T> => (online() ? run().catch(() => empty) : Promise.resolve(empty));
  const mustDesk = <T,>(what: string, run: () => Promise<T>): Promise<T> => (online() ? run() : Promise.reject(needsDesk(what)));

  // Pesan: se cargan al usarlos.
  const youtube = async () => (await import('./services')).youtube();
  const keys = async () => (await import('./services')).keys();
  const mb = new MusicBrainzClient(web, AGENT);
  const wikidata = new WikidataClient(web, AGENT);
  const bandcamp = new BandcampClient(web);
  const archiveOrg = new ArchiveOrgClient(web, AGENT);
  const radioBrowser = new RadioBrowserClient(web, AGENT);

  const accountListeners = new Set<(state: AccountsState) => void>();
  let profile: AccountStatus | null = null;
  const youtubeAccount = async (): Promise<AccountStatus> => {
    if (!(await native<boolean>({ op: 'youtube.session' }))) {
      profile = null;
      return { connected: false };
    }
    if (!profile) {
      profile = { connected: true };
      // El nombre llega después: no frena el arranque.
      void youtube().then((yt) => yt.account()).then(async (status) => {
        profile = status;
        const state = await accounts();
        accountListeners.forEach((l) => l(state));
      }).catch(() => undefined);
    }
    return profile;
  };
  const accounts = async (): Promise<AccountsState> => {
    const [yt, other] = await Promise.all([youtubeAccount(), ifDesk<AccountsState | null>(() => desk.client.call('accounts.get', []), null)]);
    return { youtube: yt, spotify: other?.spotify ?? { connected: false } };
  };
  const tellAccounts = () => void accounts().then((state) => accountListeners.forEach((l) => l(state)));
  desk.bridge.onChange(tellAccounts);
  onNative((event) => {
    if (event.type === 'session') {
      profile = null;
      void youtube().then((yt) => yt.invalidate());
      tellAccounts();
    }
    if (event.type === 'resume') void desk.bridge.check();
  });

  const deltas = new Set<(event: { id: string; text: string }) => void>();
  const emit = (event: { id: string; text: string }) => deltas.forEach((l) => l(event));
  const running = new Map<string, AbortController>();
  /** Las IA con clave que aquí no tienen y el computador sí. */
  let fromDesk = new Set<string>();

  const agent = <T = void,>(method: AgentMethod, ...args: unknown[]) => native<T>({ op: 'player', method, args });

  return {
    platform: 'phone',
    desk: desk.bridge,
    accounts: {
      get: accounts,
      login: async (service) => {
        if (service === 'spotify') throw new Error(encodeBridgeError('UNSUPPORTED', 'Spotify se conecta en tu computador; aquí se usa a través de él.'));
        await native<boolean>({ op: 'youtube.login' });
        return accounts();
      },
      logout: async (service) => {
        if (service === 'spotify') throw new Error(encodeBridgeError('UNSUPPORTED', 'Spotify se desconecta en tu computador.'));
        await native({ op: 'youtube.logout' });
        profile = null;
        return accounts();
      },
      spotifyCookie: () => Promise.reject(needsDesk('Conectar Spotify')),
      onChange: (listener) => {
        accountListeners.add(listener);
        return () => accountListeners.delete(listener);
      },
    },
    ytm: {
      search: async (...a) => (await youtube()).search(...a),
      searchPlaylists: async (...a) => (await youtube()).searchPlaylists(...a),
      playlistTracks: async (...a) => (await youtube()).playlistTracks(...a),
      radio: async (...a) => (await youtube()).radio(...a),
      artistSongs: async (...a) => (await youtube()).artistSongs(...a),
      artists: async (...a) => (await youtube()).artists(...a),
      artistPage: async (...a) => (await youtube()).artistPage(...a),
      album: async (...a) => (await youtube()).album(...a),
      suggestions: async (...a) => (await youtube()).suggestions(...a),
      myPlaylists: async () => (await youtube()).myPlaylists(),
      likedSongs: async (...a) => (await youtube()).likedSongs(...a),
      createPlaylist: async (...a) => (await youtube()).createPlaylist(...a),
      rate: (videoId, rating) => agent('rate', videoId, rating).catch(async (error: unknown) => (await youtube()).rate(videoId, rating).catch(() => Promise.reject(error))),
    },
    spotify: {
      search: (...a) => mustDesk('Buscar en Spotify', () => parts.spotify.search(...a)),
      searchPlaylists: (...a) => mustDesk('Buscar en Spotify', () => parts.spotify.searchPlaylists(...a)),
      myPlaylists: () => mustDesk('Ver tus listas de Spotify', () => parts.spotify.myPlaylists()),
      playlistTracks: (...a) => mustDesk('Abrir listas de Spotify', () => parts.spotify.playlistTracks(...a)),
      createPlaylist: (...a) => mustDesk('Guardar en Spotify', () => parts.spotify.createPlaylist(...a)),
      open: async ({ uri, query }) => native({ op: 'open', url: uri ? `https://open.spotify.com/${uri.split(':').slice(1).join('/')}` : `https://open.spotify.com/search/${encodeURIComponent(query ?? '')}` }),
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
    indie: { releases: (query) => bandcamp.releases(query) },
    crates: {
      info: () => ifDesk(() => parts.crates.info(), null),
      dig: (...a) => ifDesk(() => parts.crates.dig(...a), []),
      alive: (...a) => ifDesk(() => parts.crates.alive(...a), false),
      past: (...a) => ifDesk(() => parts.crates.past(...a), {}),
      discs: (...a) => ifDesk(() => parts.crates.discs(...a), []),
      byLabel: (...a) => ifDesk(() => parts.crates.byLabel(...a), []),
      archaeology: (...a) => ifDesk(() => parts.crates.archaeology(...a), []),
    },
    archive: {
      search: (query) => archiveOrg.search(query),
      item: (id) => archiveOrg.item(id),
    },
    radio: {
      stations: (query) => radioBrowser.stations(query),
    },
    knowledge: {
      summary: (topic, options) => wikipediaSummary(web, topic, options, AGENT).catch(() => null),
      scene: (options) => wikiScene(web, options, AGENT),
      pages: (query) => wikiPages(web, query, AGENT),
      tagged: (query) => taggedSongs(web, query, AGENT),
      tempos: (songs) => deezerTempos(web, songs, AGENT),
    },
    ai: {
      status: async () => {
        const [mine, theirs] = await Promise.all([keys().then((k) => k.keyProviders()), ifDesk<AiProviderStatus[]>(() => parts.ai.providers(), [])]);
        const borrowed = new Set<string>();
        const merged = mine.map((p) => {
          const other = p.signedIn ? undefined : theirs.find((t) => t.id === p.id && t.signedIn);
          if (other) borrowed.add(p.id);
          return other ? { ...other, account: 'con la clave de tu computador' } : p;
        });
        fromDesk = borrowed;
        return { providers: [...theirs.filter((p) => isCli(p.id) || p.id === 'ollama'), ...merged] };
      },
      login: () => Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA se conecta en tu computador; aquí se usa a través de él.'))),
      run: async (job, provider, choice, streamId) => {
        if (!isKeyId(provider) || fromDesk.has(provider)) return mustDesk('Esta IA', () => parts.ai.run(job, provider, choice, streamId, emit));
        const controller = new AbortController();
        if (streamId) running.set(streamId, controller);
        try {
          return await (await keys()).runWithKey(provider, job, choice, controller.signal, (text) => streamId && emit({ id: streamId, text }));
        } finally {
          if (streamId) running.delete(streamId);
        }
      },
      cancel: async (streamId) => {
        if (!parts.ai.cancel(streamId)) running.get(streamId)?.abort();
      },
      onDelta: (listener) => {
        deltas.add(listener);
        return () => deltas.delete(listener);
      },
      limits: (provider) => ifDesk(() => parts.ai.limits(provider), null),
      keyStatus: async (id) => (await keys()).keyStatus(id),
      saveKey: async (id, key) => (await keys()).saveKey(id, key),
      removeKey: async (id) => (await keys()).removeKey(id),
    },
    player: {
      load: (videoId, options) => agent('load', videoId, { autoplay: options?.autoplay, start: options?.start }),
      prepare: (videoId) => agent('prepare', videoId),
      play: () => agent('play'),
      pause: () => agent('pause'),
      seek: (seconds) => agent('seek', seconds),
      // En el iPhone el volumen es de los botones: una página no puede cambiarlo.
      setVolume: VOLUME_BY_BUTTONS,
      setMuted: VOLUME_BY_BUTTONS,
      setVideoRect: (rect) => native({ op: 'player.rect', rect }),
      stop: () => agent('stop'),
      rate: (videoId, rating) => agent('rate', videoId, rating),
      queue: (queue) => agent('queue', queue),
      sync: () => agent<AgentSync | null>('sync').catch(() => null),
      onAdvance: (listener) => onNative((e) => e.type === 'player' && e.message.type === 'advanced' && listener({ rev: e.message.rev, index: e.message.index, videoId: e.message.videoId })),
      onState: (listener: (state: PlayerState) => void) => onNative((e) => e.type === 'player' && e.message.type === 'state' && listener(e.message.state)),
      onCommand: (listener) => onNative((e) => e.type === 'player' && e.message.type === 'command' && listener(e.message.command)),
    },
    system: {
      openExternal: (url) => native({ op: 'open', url }),
      version: () => native<string>({ op: 'version' }),
      share: (name, text) => native({ op: 'share', name, text }),
      setTheme: (theme) => native({ op: 'theme', theme }),
      reset: async ({ sessions }) => {
        await agent('stop').catch(() => undefined);
        if (!sessions) return;
        await (await keys()).forgetKeys();
        await native({ op: 'youtube.logout' });
        await desk.bridge.forget();
      },
      updates: {
        state: async () => ({ status: 'unsupported', version: 'iPhone' }),
        check: async () => ({ status: 'unsupported', version: 'iPhone' }),
        install: async () => undefined,
        onChange: () => () => undefined,
      },
    },
  };
}
