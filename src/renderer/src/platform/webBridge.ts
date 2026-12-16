import { encodeBridgeError, type AtlasBridge } from '@shared/bridge';
import type { AccountsState } from '@shared/types';
import { MusicBrainzClient } from '@shared/musicbrainz';
import { ollamaStatus, ollamaSuggest } from '@shared/ollama';
import { IframePlayer } from './iframePlayer';

/**
 * Puente para el navegador (modo demo, futuro PWA/móvil). Sin tus sesiones no puede buscar en
 * YouTube Music ni en Spotify (el navegador lo impide), pero sí explora MusicBrainz y reproduce
 * con el reproductor embebido de YouTube lo que ya tenga id de vídeo.
 */
const desktopOnly = (what: string) => () =>
  Promise.reject(new Error(encodeBridgeError('UNSUPPORTED', `${what} está disponible en la app de escritorio.`)));

const DISCONNECTED: AccountsState = { youtube: { connected: false }, spotify: { connected: false } };

export function createWebBridge(): AtlasBridge {
  const mb = new MusicBrainzClient((url, init) => fetch(url, init));
  let player: IframePlayer | null = null;
  const getPlayer = () => (player ??= new IframePlayer());

  return {
    platform: 'web',
    accounts: {
      get: async () => DISCONNECTED,
      login: desktopOnly('Conectar cuentas'),
      logout: async () => DISCONNECTED,
      onChange: () => () => undefined,
    },
    ytm: {
      search: desktopOnly('Buscar en YouTube Music'),
      searchPlaylists: desktopOnly('Buscar listas'),
      playlistTracks: desktopOnly('Abrir listas'),
      radio: desktopOnly('La radio de YouTube Music'),
      suggestions: async () => [],
      myPlaylists: desktopOnly('Tu biblioteca'),
      likedSongs: desktopOnly('Tus Me gusta'),
      createPlaylist: desktopOnly('Guardar listas'),
      rate: desktopOnly('Me gusta'),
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
    },
    ai: {
      status: () => ollamaStatus((url, init) => fetch(url, init)),
      suggest: async (prompt, count, model) => {
        const status = await ollamaStatus((url, init) => fetch(url, init));
        const chosen = model ?? status.models[0];
        if (!chosen) throw new Error(encodeBridgeError('UNSUPPORTED', 'No hay IA local (Ollama) disponible.'));
        return ollamaSuggest((url, init) => fetch(url, init), prompt, count, chosen);
      },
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
    },
  };
}
