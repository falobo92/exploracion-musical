import type { IndieQuery, IndieRelease } from './bandcamp';
import type { ArchiveItem, ArchiveQuery, ArchiveSummary } from './archiveOrg';
import type { ArchivalQuery, ArchivalRelease } from './musicbrainz';
import type { RadioQuery, RadioStation } from './radioBrowser';
import type { CrateDisc, CrateInfo, CratePast, CrateQuery } from './crates';
import type { KeyProviderId, KeyStatus } from './aiApi';
import type { Years } from './searchIntent';
import type { AiChoice, AiJob } from './aiTasks';
import type { WikiOptions } from './wikipedia';
import type { TagQuery, TaggedSong } from './listenbrainz';
import type { WikiDoc, WikiPageQuery } from './wikiPages';
import type { WikiSceneArtist, WikiSceneOptions } from './wikiScene';
import type { SpotifyPkceStatus } from './spotifyPkce';
import type { DeskPlay, LinkPairing, LinkStatus, LinkWindowRequest } from './link';
import type { AgentQueue, AgentSync } from './native';
import type {
  AccountsState,
  AiLimits,
  AiProviderId,
  AiRunResult,
  AiStatus,
  KnowledgeSummary,
  ArtistIdentity,
  ArtistListing,
  ArtistPage,
  ArtistLookup,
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
  /** Solo el catálogo de la app: artistas de cualquiera de estos países, repartidos entre ellos. */
  countries?: string[];
  /** Región con música propia (id de `REGIONS`): se busca por sus ciudades, no por el país entero. */
  region?: string;
  /** Cuando hay más artistas de los que caben: los más documentados o los menos. */
  fame?: 'high' | 'low';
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
 * El teléfono implementa esta misma interfaz: solo, y sumando la del computador cuando está emparejado.
 */
export interface MusicBrainzStatus {
  open: boolean;
  since: number;
  retryAt?: number;
  probing?: boolean;
  reason?: string;
}

/** Los fallos transitorios de los catálogos atraviesan el IPC como datos. */
/**
 * Los canales cuya respuesta viaja envuelta en `CatalogInvokeResult`: un servicio de fuera caído es algo previsto y no
 * una excepción que registrar. El proceso principal y el preload leen esta misma lista.
 */
const WRAPPED = ['musicbrainz.', 'wikidata.', 'indie.', 'archive.', 'radio.', 'ai.run'];
export const isWrappedChannel = (channel: string): boolean => WRAPPED.some((prefix) => channel.startsWith(prefix));

export type CatalogInvokeResult<T> = { ok: true; value: T } | { ok: false; message: string };

export interface AtlasBridge {
  /**
   * `phone`: la app de iPhone. `linked`: el navegador del teléfono abriendo lo que sirve tu computador.
   * En los dos, tus cuentas funcionan; en `web`, no.
   */
  platform: 'desktop' | 'web' | 'phone' | 'linked';

  accounts: {
    get(): Promise<AccountsState>;
    /** Abre la ventana de inicio de sesión oficial del servicio. Resuelve al cerrarla. */
    login(service: ServiceId): Promise<AccountsState>;
    logout(service: ServiceId): Promise<AccountsState>;
    /** Plan B para Spotify: el valor de la cookie «sp_dc» copiado de tu navegador (solo escritorio). */
    spotifyCookie(value: string): Promise<AccountsState>;
    /** Conectar Spotify con tu propia app vía OAuth 2.0 + PKCE (loopback 127.0.0.1). */
    spotifyPkce?(clientId: string): Promise<AccountsState>;
    /** Estado actual de la conexión PKCE de Spotify. */
    spotifyPkceStatus?(): Promise<SpotifyPkceStatus>;
    onChange(listener: (state: AccountsState) => void): () => void;
  };

  ytm: {
    search(query: string, options?: YtmSearchOptions): Promise<Track[]>;
    searchPlaylists(query: string, limit?: number): Promise<PlaylistSummary[]>;
    playlistTracks(playlistId: string, limit?: number): Promise<Track[]>;
    /** Radio de YouTube Music a partir de una canción (personalizada si hay sesión). */
    radio(videoId: string, limit?: number): Promise<Track[]>;
    /** Canciones principales (y lanzamientos recientes) de un artista concreto en YouTube Music. */
    /** Con `years`, abre los discos de esa época en vez de los más nuevos. */
    artistSongs(artistName: string, limit?: number, artistId?: string, years?: Years): Promise<Track[]>;
    /** Artistas con ese nombre en YouTube Music y el público de cada uno. */
    artists?(name: string): Promise<ArtistListing[]>;
    /** Discos, descripción y artistas afines de un artista. `null` si nadie se llama así. */
    artistPage?(name: string, artistId?: string): Promise<ArtistPage | null>;
    /** Las canciones de un disco (`PageRelease.id`). */
    album?(id: string): Promise<Track[]>;
    suggestions(input: string): Promise<string[]>;
    /** Una lista de paso con estos vídeos, sin cuenta, para abrirla en la app de YouTube Music. Solo la página la necesita. */
    passList?(videoIds: string[]): Promise<string | null>;
    myPlaylists(): Promise<PlaylistSummary[]>;
    likedSongs(limit?: number): Promise<Track[]>;
    createPlaylist(title: string, description: string, videoIds: string[]): Promise<CreatedPlaylist>;
    rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void>;
  };

  spotify: {
    search(query: string, limit?: number): Promise<Track[]>;
    /** Listas públicas hechas por personas. Solo con la conexión oficial (tu propia app de Spotify). */
    searchPlaylists?(query: string, limit?: number): Promise<PlaylistSummary[]>;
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
    /** Estado del cortacircuitos de MusicBrainz (si está pausado tras varios 503/timeouts). */
    status?(): Promise<MusicBrainzStatus>;
    /** Créditos verificados de instrumentos de una grabación (carril de fondo). */
    credits?(artist: string, title: string): Promise<string[]>;
    /** Lanzamientos de un sello discográfico (respaldo C7 sin Discogs local). */
    labelReleases?(label: string, limit?: number): Promise<ArchivalRelease[]>;
    /** Lanzamientos arqueológicos con conteo real de ediciones (editionsCount). */
    archivalReleases?(query: ArchivalQuery): Promise<ArchivalRelease[]>;
  };

  /** Catálogo alternativo, consultado mediante búsqueda indexada e identificadores estructurados. */
  wikidata?: {
    artists(query: MusicBrainzQuery): Promise<ArtistIdentity[]>;
    identify(artists: ArtistLookup[]): Promise<Record<string, ArtistIdentity[]>>;
  };

  /** Discos que publican los propios artistas (Bandcamp): bandas nuevas y rarezas que ningún catálogo ficha. */
  indie?: {
    releases(query: IndieQuery): Promise<IndieRelease[]>;
  };

  /** Los discos de Discogs guardados en este equipo (solo escritorio, si se creó el archivo). */
  crates?: {
    info(): Promise<CrateInfo | null>;
    dig(query: CrateQuery): Promise<CrateDisc[]>;
    /** ¿Ese vídeo sigue existiendo y se puede reproducir aquí? */
    alive(videoId: string): Promise<boolean>;
    /** Los discos fechados de cada artista. */
    past(names: string[]): Promise<Record<string, CratePast[]>>;
    /** Los discos de un artista, del más antiguo al más nuevo. Con ese nombre puede haber más de uno. */
    discs(name: string): Promise<CrateDisc[]>;
    /** Discos de un sello discográfico (C7 y Arqueología). */
    byLabel?(label: string, limit?: number): Promise<CrateDisc[]>;
    /** Excavación arqueológica local (1900–1995). */
    archaeology?(query: CrateQuery): Promise<CrateDisc[]>;
  };

  /** Internet Archive / The Great 78 Project (sin claves de API). */
  archive?: {
    search(query: ArchiveQuery): Promise<ArchiveSummary[]>;
    item(id: string): Promise<ArchiveItem | null>;
  };

  /** Radio Browser API (emisoras mundiales HTTPS en vivo, sin claves de API). */
  radio?: {
    stations(query: RadioQuery): Promise<RadioStation[]>;
  };

  /** El catálogo de artistas que viaja con la app: responde al instante y sin red. */
  catalog?: {
    artists(query: MusicBrainzQuery): Promise<ArtistIdentity[]>;
    identify(artists: ArtistLookup[]): Promise<Record<string, ArtistIdentity[]>>;
  };

  /**
   * Tu IA: con tu cuenta (Claude Code, Codex o Antigravity CLI, solo en el escritorio), con una clave
   * (Gemini, Groq…) u Ollama en tu equipo. La interfaz nunca ve tus credenciales.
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
    /** Claves de las IA que funcionan con una: guardar, quitar o ver su estado. La clave nunca vuelve. */
    keyStatus(id: KeyProviderId): Promise<KeyStatus>;
    saveKey(id: KeyProviderId, key: string): Promise<KeyStatus>;
    removeKey(id: KeyProviderId): Promise<KeyStatus>;
    /** Los límites de uso de tu plan que informa la herramienta (null si no los da). */
    limits(provider: AiProviderId): Promise<AiLimits | null>;
  };

  /** Conocimiento abierto (Wikipedia) para acompañar una exploración cuando no hay IA. */
  knowledge: {
    summary(topic: string, options?: string | WikiOptions): Promise<KnowledgeSummary | null>;
    /** Candidatos de una escena; W2-5 los incorpora al puente con caché. */
    scene?(options: WikiSceneOptions): Promise<WikiSceneArtist[]>;
    /** Artículos y categorías con su texto, para comprobar en ellos lo pedido. */
    pages?(query: WikiPageQuery): Promise<WikiDoc[]>;
    /** Canciones que la comunidad de MusicBrainz etiquetó así. */
    tagged?(query: TagQuery): Promise<TaggedSong[]>;
    /**
     * Tempo y duración según Deezer, en el mismo orden. `null`: no se encontró. Sin `bpm`: la tiene, pero no
     * publica su tempo.
     */
    tempos?(songs: Array<{ artist: string; title: string }>): Promise<Array<{ id?: number; url?: string; bpm?: number; seconds?: number; failed?: true } | null>>;
  };

  player: {
    load(videoId: string, options?: { kind?: 'song' | 'video'; autoplay?: boolean; start?: number }): Promise<void>;
    /** Deja la siguiente a medio cargar, sin sonar. */
    prepare?(videoId: string): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    seek(seconds: number): Promise<void>;
    setVolume(volume: number): Promise<void>;
    setMuted(muted: boolean): Promise<void>;
    /**
     * El teléfono sigue la lista solo, con la pantalla apagada: hay que contarle qué viene.
     * Quien tiene `queue` avisa en `onAdvance` cuando pasa a otra, y cuenta en `sync` lo que hizo dormida la interfaz.
     */
    queue?(queue: AgentQueue): Promise<void>;
    sync?(): Promise<AgentSync | null>;
    onAdvance?(listener: (event: { rev: number; index: number; videoId: string }) => void): () => void;
    /** Muestra el vídeo en ese rectángulo (coordenadas de la ventana) u ocúltalo con `null`. */
    setVideoRect(rect: Rect | null): Promise<void>;
    stop(): Promise<void>;
    /** «Me gusta» desde la página de YouTube Music con tu sesión (solo escritorio). */
    rate(videoId: string, rating: 'like' | 'dislike' | 'none'): Promise<void>;
    onState(listener: (state: PlayerState) => void): () => void;
    onCommand(listener: (command: PlayerCommand) => void): () => void;
  };

  /** Atender a tu teléfono desde este equipo (solo escritorio). */
  link?: {
    status(): Promise<LinkStatus>;
    enable(): Promise<LinkStatus>;
    disable(): Promise<LinkStatus>;
    pair(): Promise<LinkPairing>;
    cancelPairing(): Promise<void>;
    revoke(id: string): Promise<LinkStatus>;
    setKeepAwake(on: boolean): Promise<LinkStatus>;
    /** Cambia el usuario y la contraseña de la página; los teléfonos vuelven a entrar. */
    setLogin(user: string, password: string): Promise<LinkStatus>;
    /** Une este computador a la web de Vercel, con el usuario y la contraseña de allá. */
    joinWeb(url: string, user: string, password: string): Promise<LinkStatus>;
    leaveWeb(): Promise<LinkStatus>;
    onChange(listener: (status: LinkStatus) => void): () => void;
    /** El teléfono pide algo que vive en la ventana (biblioteca, cola). */
    onRequest(listener: (request: LinkWindowRequest) => void): () => void;
    reply(id: string, ok: boolean, value: unknown): Promise<void>;
  };

  /** Tu computador visto desde el teléfono. */
  desk?: DeskBridge;

  system: {
    openExternal(url: string): Promise<void>;
    version(): Promise<string>;
    /** Comparte un archivo de texto con otra app (el menú del teléfono). Donde no existe, se descarga. */
    share?(name: string, text: string): Promise<void>;
    /** Cambia el tema nativo de la ventana en escritorio (`system`, `light` o `dark`). */
    setTheme?(theme: 'system' | 'light' | 'dark'): Promise<void>;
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

export interface DeskState {
  /** Hay un computador emparejado. */
  paired: boolean;
  /** Ahora mismo contesta. */
  online: boolean;
  name?: string;
}

export interface DeskBridge {
  state(): DeskState;
  /** Vuelve a mirar si contesta. */
  check(): Promise<DeskState>;
  /** Empareja con el texto del QR, o con la dirección y el código escritos a mano. */
  pair(url: string, code: string): Promise<DeskState>;
  /** Entra con usuario y contraseña (solo la página que sirve el computador). */
  login?(user: string, password: string): Promise<DeskState>;
  /** Abre la cámara para leer el QR (solo la app). */
  scan?(): Promise<string | null>;
  forget(): Promise<DeskState>;
  onChange(listener: (state: DeskState) => void): () => void;
  /** Junta la biblioteca de los dos y devuelve la mezcla. */
  syncLibrary<T>(data: T): Promise<T>;
  /** Pone a sonar esta lista en el computador. */
  play(play: DeskPlay): Promise<void>;
}

/** Lista de métodos invocables por IPC (`servicio.método`). */
export type InvokeChannel =
  | 'accounts.get'
  | 'accounts.login'
  | 'accounts.logout'
  | 'accounts.spotifyCookie'
  | 'accounts.spotifyPkce'
  | 'accounts.spotifyPkceStatus'
  | 'ytm.search'
  | 'ytm.searchPlaylists'
  | 'ytm.playlistTracks'
  | 'ytm.radio'
  | 'ytm.artistSongs'
  | 'ytm.artists'
  | 'ytm.artistPage'
  | 'ytm.album'
  | 'ytm.suggestions'
  | 'ytm.myPlaylists'
  | 'ytm.likedSongs'
  | 'ytm.createPlaylist'
  | 'ytm.rate'
  | 'spotify.search'
  | 'spotify.searchPlaylists'
  | 'spotify.myPlaylists'
  | 'spotify.playlistTracks'
  | 'spotify.createPlaylist'
  | 'spotify.open'
  | 'musicbrainz.artists'
  | 'musicbrainz.recordings'
  | 'musicbrainz.locate'
  | 'musicbrainz.identify'
  | 'musicbrainz.areaCountries'
  | 'musicbrainz.status'
  | 'musicbrainz.credits'
  | 'musicbrainz.labelReleases'
  | 'musicbrainz.archivalReleases'
  | 'wikidata.artists'
  | 'wikidata.identify'
  | 'indie.releases'
  | 'crates.info'
  | 'crates.dig'
  | 'crates.alive'
  | 'crates.past'
  | 'crates.discs'
  | 'crates.byLabel'
  | 'crates.archaeology'
  | 'archive.search'
  | 'archive.item'
  | 'radio.stations'
  | 'ai.status'
  | 'ai.login'
  | 'ai.run'
  | 'ai.cancel'
  | 'ai.limits'
  | 'ai.keyStatus'
  | 'ai.saveKey'
  | 'ai.removeKey'
  | 'knowledge.summary'
  | 'knowledge.scene'
  | 'knowledge.pages'
  | 'knowledge.tagged'
  | 'knowledge.tempos'
  | 'player.load'
  | 'player.prepare'
  | 'player.play'
  | 'player.pause'
  | 'player.seek'
  | 'player.setVolume'
  | 'player.setMuted'
  | 'player.setVideoRect'
  | 'player.stop'
  | 'player.rate'
  | 'link.status'
  | 'link.enable'
  | 'link.disable'
  | 'link.pair'
  | 'link.cancelPairing'
  | 'link.revoke'
  | 'link.setKeepAwake'
  | 'link.setLogin'
  | 'link.joinWeb'
  | 'link.leaveWeb'
  | 'link.reply'
  | 'system.openExternal'
  | 'system.version'
  | 'system.setTheme'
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
  linkChanged: 'atlas:link-changed',
  linkRequest: 'atlas:link-request',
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
