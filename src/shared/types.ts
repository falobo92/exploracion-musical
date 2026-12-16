/**
 * Tipos compartidos entre el proceso principal (Electron), el preload y la interfaz.
 * Nada aquí depende de claves de API: todo sale de tus sesiones iniciadas o de fuentes abiertas.
 */

/** De dónde salió una pista durante la exploración. */
export type DiscoveryOrigin =
  | 'ytm-search'
  | 'ytm-playlist'
  | 'ytm-radio'
  | 'ytm-library'
  | 'musicbrainz'
  | 'spotify'
  | 'ai'
  | 'manual';

export interface Track {
  /** Id estable dentro de la app: `yt:<videoId>` si ya es reproducible, o `q:<artista-título>` si aún no. */
  id: string;
  title: string;
  artist: string;
  /** Id del canal/artista en YouTube Music. */
  artistId?: string;
  album?: string;
  year?: string;
  durationSec?: number;
  thumbnail?: string;
  /** Id de vídeo de YouTube: lo que se reproduce. */
  videoId?: string;
  /** `song` = canción del catálogo de YouTube Music; `video` = vídeo de YouTube. */
  kind?: 'song' | 'video';
  spotifyUri?: string;
  /** País de origen del artista (ISO-3166 alfa-2), si se conoce con certeza. */
  countryCode?: string;
  /** País del contexto en que se encontró (la búsqueda o la escena); se usa si no se sabe el real. */
  countryHint?: string;
  /** Estilo o escena con el que se encontró. */
  style?: string;
  /** Por qué aparece (texto corto). */
  note?: string;
  origin?: DiscoveryOrigin;
}

export type ServiceId = 'youtube' | 'spotify';

export interface AccountStatus {
  connected: boolean;
  name?: string;
  avatar?: string;
  handle?: string;
  /** p. ej. "Premium" en Spotify, si se pudo leer. */
  plan?: string;
  error?: string;
}

export type AccountsState = Record<ServiceId, AccountStatus>;

export interface PlaylistSummary {
  id: string;
  title: string;
  author?: string;
  thumbnail?: string;
  count?: string;
  url?: string;
  service: ServiceId;
}

export interface CreatedPlaylist {
  id: string;
  url: string;
  added: number;
  total: number;
}

export type PlayerStatus = 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error';

export interface PlayerState {
  videoId: string | null;
  status: PlayerStatus;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  /** Se está reproduciendo un anuncio (cuentas sin Premium). */
  isAd: boolean;
  error?: string;
}

/** Comandos que llegan "desde fuera" (teclas multimedia, fin de pista, bandeja). */
export type PlayerCommand = 'next' | 'previous' | 'toggle' | 'ended';

export interface MusicBrainzArtist {
  id: string;
  name: string;
  countryCode?: string;
  area?: string;
  begin?: string;
  end?: string;
  tags: string[];
  disambiguation?: string;
  score: number;
}

export interface ArtistLocation {
  name: string;
  countryCode?: string;
  area?: string;
  tags: string[];
}

export interface AiStatus {
  available: boolean;
  models: string[];
  error?: string;
}

export interface AiSuggestion {
  artist: string;
  title: string;
  countryCode?: string;
  country?: string;
  year?: string;
  style?: string;
  note?: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
