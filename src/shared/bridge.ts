import type { Years } from './searchIntent';
import type { AiChoice, AiJob } from './aiTasks';
import type { WikiOptions } from './wikipedia';
import type {
  AccountsState,
  AiLimits,
  AiProviderId,
  AiRunResult,
  AiStatus,
  KnowledgeSummary,
  ArtistIdentity,
  ArtistLocation,
  CreatedPlaylist,
  MusicBrainzArtist,
  MusicBrainzRecording,
  PlayerCommand,
  PlayerState,
  PlaylistSummary,
  Rect,
  ServiceId,
  Track,
  UpdateState,
} from './types';

export interface MusicBrainzQuery {
  groupsOnly?: boolean;
  countryCode?: string;
  tags?: string[];
  /** Año de inicio del artista (formación o nacimiento), rango inclusivo. */
  beginFrom?: number;
  beginTo?: number;
  limit?: number;
  offset?: number;
}

export interface YtmSearchOptions {
  limit?: number;
  /** `song` usa el catálogo de YouTube Music; `video` busca vídeos. Por defecto ambos. */
  kinds?: Array<'song' | 'video'>;
}

/**
 * Contrato único de la plataforma. La app de escritorio lo implementa en el proceso
 * principal (con tus sesiones); el modo navegador tiene una versión reducida.
 * Una futura app móvil solo tendría que implementar esta interfaz.
 */
export interface AtlasBridge {
  platform: 'desktop' | 'web';

  accounts: {
    get(): Promise<AccountsState>;
    /** Abre la ventana de inicio de sesión oficial del servicio. Resuelve al cerrarla. */
    login(service: ServiceId): Promise<AccountsState>;
    logout(service: ServiceId): Promise<AccountsState>;
    /** Plan B para Spotify: el valor de la cookie «sp_dc» copiado de tu navegador (solo escritorio). */
    spotifyCookie(value: string): Promise<AccountsState>;
    onChange(listener: (state: AccountsState) => void): () => void;
  };

  ytm: {
    search(query: string, options?: YtmSearchOptions): Promise<Track[]>;
    searchPlaylists(query: string, limit?: number): Promise<PlaylistSummary[]>;
    playlistTracks(playlistId: string, limit?: number): Promise<Track[]>;
    /** Radio de YouTube Music a partir de una canción (personalizada si hay sesión). */
    radio(videoId: string, limit?: number): Promise<Track[]>;
    suggestions(input: string): Promise<string[]>;
    myPlaylists(): Promise<PlaylistSummary[]>;
    likedSongs(limit?: number): Promise<Track[]>;
    createPlaylist(title: string, description: string, videoIds: string[]): Promise<CreatedPlaylist>;
    rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void>;
  };

  spotify: {
    search(query: string, limit?: number): Promise<Track[]>;
    myPlaylists(): Promise<PlaylistSummary[]>;
    playlistTracks(playlistId: string, limit?: number): Promise<Track[]>;
    createPlaylist(name: string, description: string, tracks: Track[]): Promise<CreatedPlaylist>;
    /** Abre una pista en la app de Spotify (o en la web si no está instalada). */
    open(target: { uri?: string; query?: string }): Promise<void>;
  };

  musicbrainz: {
    artists(query: MusicBrainzQuery): Promise<MusicBrainzArtist[]>;
    recordings(artistIds: string[], years: Years): Promise<MusicBrainzRecording[]>;
    locate(artistName: string): Promise<ArtistLocation | null>;
    /**
     * Busca varios artistas a la vez (una consulta por lote). Devuelve, por nombre normalizado,
     * los artistas de MusicBrainz con ese nombre exacto (puede haber homónimos), el más probable primero.
     * Con `background`, espera a que no haya consultas de una búsqueda en curso.
     */
    identify(names: string[], options?: { background?: boolean }): Promise<Record<string, ArtistIdentity[]>>;
    /** País (código ISO) de ciudades o regiones de MusicBrainz, por id de área. */
    areaCountries(ids: string[]): Promise<Record<string, string | null>>;
  };

  /**
   * Tu IA, con tu cuenta y sin claves: Claude Code, Codex (ChatGPT) o Antigravity CLI (Gemini) instalados
   * en tu equipo, u Ollama local. La app nunca ve tus credenciales.
   */
  ai: {
    status(): Promise<AiStatus>;
    /** Abre el inicio de sesión oficial de la herramienta. Resuelve con el estado nuevo. */
    login(provider: AiProviderId): Promise<AiStatus>;
    /**
     * Ejecuta una tarea (canciones, nota, ficha o pregunta) con la IA y el modelo elegidos.
     * Si se da `streamId`, el texto llega por partes en `onDelta` mientras se escribe.
     */
    run(job: AiJob, provider: AiProviderId, choice?: AiChoice, streamId?: string): Promise<AiRunResult>;
    /** Detiene una tarea en curso. */
    cancel(streamId: string): Promise<void>;
    onDelta(listener: (event: { id: string; text: string }) => void): () => void;
    /** Los límites de uso de tu plan que informa la herramienta (null si no los da). */
    limits(provider: AiProviderId): Promise<AiLimits | null>;
  };

  /** Conocimiento abierto (Wikipedia) para acompañar una exploración cuando no hay IA. */
  knowledge: {
    summary(topic: string, options?: string | WikiOptions): Promise<KnowledgeSummary | null>;
  };

  player: {
    load(videoId: string, options?: { kind?: 'song' | 'video'; autoplay?: boolean; start?: number }): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    seek(seconds: number): Promise<void>;
    setVolume(volume: number): Promise<void>;
    setMuted(muted: boolean): Promise<void>;
    /** Muestra el vídeo en ese rectángulo (coordenadas de la ventana) u ocúltalo con `null`. */
    setVideoRect(rect: Rect | null): Promise<void>;
    stop(): Promise<void>;
    /** «Me gusta» desde la página de YouTube Music con tu sesión (solo escritorio). */
    rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void>;
    onState(listener: (state: PlayerState) => void): () => void;
    onCommand(listener: (command: PlayerCommand) => void): () => void;
  };

  system: {
    openExternal(url: string): Promise<void>;
    version(): Promise<string>;
    /**
     * Restablece lo que vive fuera de la interfaz (escritorio): con `sessions`, cierra YouTube Music
     * y Spotify en la app; siempre olvida el tamaño de la ventana. La interfaz borra lo suyo y se recarga.
     */
    reset(options: { sessions: boolean }): Promise<void>;
    /** Actualizaciones automáticas (solo la app de escritorio instalada). */
    updates: {
      state(): Promise<UpdateState>;
      /** Busca ahora; si hay una versión nueva, la descarga en segundo plano. */
      check(): Promise<UpdateState>;
      /** Reinicia la app con la versión descargada. */
      install(): Promise<void>;
      onChange(listener: (state: UpdateState) => void): () => void;
    };
  };
}

/** Lista de métodos invocables por IPC (`servicio.método`). */
export type InvokeChannel =
  | 'accounts.get'
  | 'accounts.login'
  | 'accounts.logout'
  | 'accounts.spotifyCookie'
  | 'ytm.search'
  | 'ytm.searchPlaylists'
  | 'ytm.playlistTracks'
  | 'ytm.radio'
  | 'ytm.suggestions'
  | 'ytm.myPlaylists'
  | 'ytm.likedSongs'
  | 'ytm.createPlaylist'
  | 'ytm.rate'
  | 'spotify.search'
  | 'spotify.myPlaylists'
  | 'spotify.playlistTracks'
  | 'spotify.createPlaylist'
  | 'spotify.open'
  | 'musicbrainz.artists'
  | 'musicbrainz.recordings'
  | 'musicbrainz.locate'
  | 'musicbrainz.identify'
  | 'musicbrainz.areaCountries'
  | 'ai.status'
  | 'ai.login'
  | 'ai.run'
  | 'ai.cancel'
  | 'ai.limits'
  | 'knowledge.summary'
  | 'player.load'
  | 'player.play'
  | 'player.pause'
  | 'player.seek'
  | 'player.setVolume'
  | 'player.setMuted'
  | 'player.setVideoRect'
  | 'player.stop'
  | 'player.rate'
  | 'system.openExternal'
  | 'system.version'
  | 'system.reset'
  | 'system.updateState'
  | 'system.updateCheck'
  | 'system.updateInstall';

export const IPC = {
  invoke: 'atlas:invoke',
  accountsChanged: 'atlas:accounts-changed',
  playerState: 'atlas:player-state',
  playerCommand: 'atlas:player-command',
  updateChanged: 'atlas:update-changed',
  /** Texto de la IA mientras se escribe ({ id, text }). */
  aiDelta: 'atlas:ai-delta',
  /** Eventos que envía el preload de la vista del reproductor. */
  playerViewEvent: 'atlas:player-view-event',
} as const;

/** Error serializable que cruza el IPC con un código entendible por la interfaz. */
export type BridgeErrorCode = 'NOT_LOGGED_IN' | 'NETWORK' | 'NOT_FOUND' | 'UNSUPPORTED' | 'UPSTREAM' | 'UNKNOWN';

export function encodeBridgeError(code: BridgeErrorCode, message: string): string {
  return `[${code}] ${message}`;
}

export function decodeBridgeError(error: unknown): { code: BridgeErrorCode; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  // Electron antepone "Error invoking remote method 'x': Error: "
  const match = raw.match(/\[(NOT_LOGGED_IN|NETWORK|NOT_FOUND|UNSUPPORTED|UPSTREAM|UNKNOWN)\]\s*(.*)$/s);
  if (match) return { code: match[1] as BridgeErrorCode, message: match[2] };
  return { code: 'UNKNOWN', message: raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') };
}
