/**
 * Puente seguro entre la interfaz y el proceso principal.
 * La interfaz solo ve `window.atlas`, nunca Node ni Electron.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type AtlasBridge, type InvokeChannel } from '@shared/bridge';

function invoke<T>(channel: InvokeChannel, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(IPC.invoke, channel, ...args) as Promise<T>;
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
    onChange: (listener) => subscribe(IPC.accountsChanged, listener),
  },
  ytm: {
    search: (query, options) => invoke('ytm.search', query, options),
    searchPlaylists: (query, limit) => invoke('ytm.searchPlaylists', query, limit),
    playlistTracks: (id, limit) => invoke('ytm.playlistTracks', id, limit),
    radio: (videoId, limit) => invoke('ytm.radio', videoId, limit),
    suggestions: (input) => invoke('ytm.suggestions', input),
    myPlaylists: () => invoke('ytm.myPlaylists'),
    likedSongs: (limit) => invoke('ytm.likedSongs', limit),
    createPlaylist: (title, description, ids) => invoke('ytm.createPlaylist', title, description, ids),
    rate: (videoId, rating) => invoke('ytm.rate', videoId, rating),
  },
  spotify: {
    search: (query, limit) => invoke('spotify.search', query, limit),
    myPlaylists: () => invoke('spotify.myPlaylists'),
    playlistTracks: (id, limit) => invoke('spotify.playlistTracks', id, limit),
    createPlaylist: (name, description, tracks) => invoke('spotify.createPlaylist', name, description, tracks),
    open: (target) => invoke('spotify.open', target),
  },
  musicbrainz: {
    artists: (query) => invoke('musicbrainz.artists', query),
    recordings: (ids, years) => invoke('musicbrainz.recordings', ids, years),
    locate: (name) => invoke('musicbrainz.locate', name),
    identify: (names, options) => invoke('musicbrainz.identify', names, options),
    areaCountries: (ids) => invoke('musicbrainz.areaCountries', ids),
  },
  ai: {
    status: () => invoke('ai.status'),
    login: (provider) => invoke('ai.login', provider),
    run: (job, provider, choice, streamId) => invoke('ai.run', job, provider, choice, streamId),
    cancel: (streamId) => invoke('ai.cancel', streamId),
    onDelta: (listener) => subscribe(IPC.aiDelta, listener),
    limits: (provider) => invoke('ai.limits', provider),
  },
  knowledge: {
    summary: (topic, options) => invoke('knowledge.summary', topic, options),
  },
  player: {
    load: (videoId, options) => invoke('player.load', videoId, options),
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
  system: {
    openExternal: (url) => invoke('system.openExternal', url),
    version: () => invoke('system.version'),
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
