/**
 * Puente seguro entre la interfaz y el proceso principal.
 * La interfaz solo ve `window.atlas`, nunca Node ni Electron.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type AtlasBridge, type InvokeChannel, type CatalogInvokeResult } from '@shared/bridge';

function invoke<T>(channel: InvokeChannel, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(IPC.invoke, channel, ...args) as Promise<T>;
}

async function invokeCatalog<T>(channel: InvokeChannel, ...args: unknown[]): Promise<T> {
  const result = await invoke<CatalogInvokeResult<T>>(channel, ...args);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: AtlasBridge = {
  platform: 'desktop',
  accounts: {
    get: () => invoke('accounts.get'),
    login: (service) => invoke('accounts.login', service),
    logout: (service) => invoke('accounts.logout', service),
    spotifyCookie: (value) => invoke('accounts.spotifyCookie', value),
    spotifyPkce: (clientId) => invoke('accounts.spotifyPkce', clientId),
    spotifyPkceStatus: () => invoke('accounts.spotifyPkceStatus'),
    onChange: (listener) => subscribe(IPC.accountsChanged, listener),
  },
  ytm: {
    search: (query, options) => invoke('ytm.search', query, options),
    searchPlaylists: (query, limit) => invoke('ytm.searchPlaylists', query, limit),
    playlistTracks: (id, limit) => invoke('ytm.playlistTracks', id, limit),
    radio: (videoId, limit) => invoke('ytm.radio', videoId, limit),
    artistSongs: (artistName, limit, artistId, years) => invoke('ytm.artistSongs', artistName, limit, artistId, years),
    artists: (name) => invoke('ytm.artists', name),
    artistPage: (name, artistId) => invoke('ytm.artistPage', name, artistId),
    album: (id) => invoke('ytm.album', id),
    suggestions: (input) => invoke('ytm.suggestions', input),
    myPlaylists: () => invoke('ytm.myPlaylists'),
    likedSongs: (limit) => invoke('ytm.likedSongs', limit),
    createPlaylist: (title, description, ids) => invoke('ytm.createPlaylist', title, description, ids),
    rate: (videoId, rating) => invoke('ytm.rate', videoId, rating),
  },
  spotify: {
    search: (query, limit) => invoke('spotify.search', query, limit),
    searchPlaylists: (query, limit) => invoke('spotify.searchPlaylists', query, limit),
    myPlaylists: () => invoke('spotify.myPlaylists'),
    playlistTracks: (id, limit) => invoke('spotify.playlistTracks', id, limit),
    createPlaylist: (name, description, tracks) => invoke('spotify.createPlaylist', name, description, tracks),
    open: (target) => invoke('spotify.open', target),
  },
  musicbrainz: {
    artists: (query) => invokeCatalog('musicbrainz.artists', query),
    recordings: (ids, years) => invokeCatalog('musicbrainz.recordings', ids, years),
    locate: (name) => invokeCatalog('musicbrainz.locate', name),
    identify: (names, options) => invokeCatalog('musicbrainz.identify', names, options),
    areaCountries: (ids) => invokeCatalog('musicbrainz.areaCountries', ids),
    status: () => invokeCatalog('musicbrainz.status'),
    credits: (artist, title) => invokeCatalog('musicbrainz.credits', artist, title),
    labelReleases: (label, limit) => invokeCatalog('musicbrainz.labelReleases', label, limit),
    archivalReleases: (query) => invokeCatalog('musicbrainz.archivalReleases', query),
  },
  wikidata: {
    artists: (query) => invokeCatalog('wikidata.artists', query),
    identify: (artists) => invokeCatalog('wikidata.identify', artists),
  },
  indie: {
    releases: (query) => invokeCatalog('indie.releases', query),
  },
  crates: {
    info: () => invoke('crates.info'),
    dig: (query) => invoke('crates.dig', query),
    alive: (videoId) => invoke('crates.alive', videoId),
    past: (names) => invoke('crates.past', names),
    discs: (name) => invoke('crates.discs', name),
    byLabel: (label, limit) => invoke('crates.byLabel', label, limit),
    archaeology: (query) => invoke('crates.archaeology', query),
  },
  archive: {
    search: (query) => invokeCatalog('archive.search', query),
    item: (id) => invokeCatalog('archive.item', id),
  },
  radio: {
    stations: (query) => invokeCatalog('radio.stations', query),
  },
  ai: {
    status: () => invoke('ai.status'),
    login: (provider) => invoke('ai.login', provider),
    // Las cancelaciones llegan como resultado `{ ok: false }` (Electron no las registra como error).
    run: (job, provider, choice, streamId) => invokeCatalog('ai.run', job, provider, choice, streamId),
    cancel: (streamId) => invoke('ai.cancel', streamId),
    onDelta: (listener) => subscribe(IPC.aiDelta, listener),
    limits: (provider) => invoke('ai.limits', provider),
    keyStatus: (id) => invoke('ai.keyStatus', id),
    saveKey: (id, key) => invoke('ai.saveKey', id, key),
    removeKey: (id) => invoke('ai.removeKey', id),
  },
  knowledge: {
    summary: (topic, options) => invoke('knowledge.summary', topic, options),
    scene: (options) => invoke('knowledge.scene', options),
    pages: (query) => invoke('knowledge.pages', query),
    tagged: (query) => invoke('knowledge.tagged', query),
    tempos: (songs) => invoke('knowledge.tempos', songs),
  },
  player: {
    load: (videoId, options) => invoke('player.load', videoId, options),
    prepare: (videoId) => invoke('player.prepare', videoId),
    play: () => invoke('player.play'),
    pause: () => invoke('player.pause'),
    seek: (seconds) => invoke('player.seek', seconds),
    setVolume: (volume) => invoke('player.setVolume', volume),
    setMuted: (muted) => invoke('player.setMuted', muted),
    setVideoRect: (rect) => invoke('player.setVideoRect', rect),
    stop: () => invoke('player.stop'),
    rate: (videoId, rating) => invoke('player.rate', videoId, rating),
    onState: (listener) => subscribe(IPC.playerState, listener),
    onCommand: (listener) => subscribe(IPC.playerCommand, listener),
  },
  link: {
    status: () => invoke('link.status'),
    enable: () => invoke('link.enable'),
    disable: () => invoke('link.disable'),
    pair: () => invoke('link.pair'),
    cancelPairing: () => invoke('link.cancelPairing'),
    revoke: (id) => invoke('link.revoke', id),
    setKeepAwake: (on) => invoke('link.setKeepAwake', on),
    setLogin: (user, password) => invoke('link.setLogin', user, password),
    joinWeb: (url, user, password) => invoke('link.joinWeb', url, user, password),
    leaveWeb: () => invoke('link.leaveWeb'),
    onChange: (listener) => subscribe(IPC.linkChanged, listener),
    onRequest: (listener) => subscribe(IPC.linkRequest, listener),
    reply: (id, ok, value) => invoke('link.reply', id, ok, value),
  },
  system: {
    openExternal: (url) => invoke('system.openExternal', url),
    version: () => invoke('system.version'),
    setTheme: (theme) => invoke('system.setTheme', theme),
    reset: (options) => invoke('system.reset', options),
    updates: {
      state: () => invoke('system.updateState'),
      check: () => invoke('system.updateCheck'),
      install: () => invoke('system.updateInstall'),
      onChange: (listener) => subscribe(IPC.updateChanged, listener),
    },
  },
};

contextBridge.exposeInMainWorld('atlas', bridge);
