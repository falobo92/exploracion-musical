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
  | 'wikidata'
  | 'bandcamp'
  | 'discogs'
  | 'spotify'
  | 'ai'
  | 'manual';

/** Una fuente que se puede abrir, y qué dice de la canción. */
export interface EvidenceSource {
  /** «Sexo con amor, en Wikipedia». */
  label: string;
  url: string;
  /** Lo que demuestra: «La nombra en «Banda sonora»». */
  says: string;
  /** Las palabras de la fuente. */
  quote?: string;
}

/** Por qué una canción responde a lo que se pidió. Se guarda con ella. */
export interface Evidence {
  /** Lo que se pidió. */
  premise: string;
  /** Por qué lo cumple, en una frase. */
  claim: string;
  /** De qué va la obra, el hecho o el artista que la une con lo pedido. */
  context?: string;
  sources: EvidenceSource[];
  /** La canción que nombra la fuente y la grabación que suena. */
  match: { asked: { artist: string; title: string }; found: { artist: string; title: string; album?: string }; kind: 'exact' | 'variant' | 'artist' | 'work' };
  /** `verified`: una fuente lo dice entero. `partial`: consta solo una parte. `insufficient`: nada lo demuestra. */
  status: 'verified' | 'partial' | 'insufficient';
  /** Se dedujo de los datos de la canción en los catálogos: se rehace si cambian. */
  auto?: true;
  checkedAt: number;
}

export interface Track {
  /** Id estable dentro de la app: `yt:<videoId>` si ya es reproducible, o `q:<artista-título>` si aún no. */
  id: string;
  title: string;
  artist: string;
  /** Id del canal/artista en YouTube Music. */
  artistId?: string;
  /** Se encontró solo por el nombre, y en YouTube Music hay varios artistas que se llaman igual. */
  nameShared?: boolean;
  album?: string;
  year?: string;
  /** El año procede de la sugerencia del modelo y falta confirmarlo en un catálogo. */
  estimatedYear?: boolean;
  durationSec?: number;
  thumbnail?: string;
  /** Id de vídeo de YouTube: lo que se reproduce. */
  videoId?: string;
  /** `song` = canción del catálogo de YouTube Music; `video` = vídeo de YouTube. */
  kind?: 'song' | 'video';
  spotifyUri?: string;
  /** País de origen del artista (ISO-3166 alfa-2), si se conoce con certeza. */
  countryCode?: string;
  /** Catálogo que documenta el lugar de nacimiento o formación. */
  /** «youtube»: lo dice la presentación del artista en YouTube Music. */
  countrySource?: ArtistCatalog | 'youtube';
  /** Ciudad o región de origen del artista, cuando se conoce. */
  city?: string;
  /** La ciudad la propuso la IA o no coincide con la del catálogo. */
  cityUnchecked?: boolean;
  /** País del contexto en que se encontró (la búsqueda o la escena); se usa si no se sabe el real. */
  countryHint?: string;
  /** Estilo o escena con el que se encontró. */
  style?: string;
  /** Procedencia de la evidencia de pertenencia a la escena. */
  genreSource?: ArtistCatalog | 'wikipedia' | 'ai';
  /** El título o el disco nombran el estilo pedido («Cueca larga»), o también de dónde es («Cueca chilena»). */
  titleSays?: 'style' | 'origin';
  /** Por qué aparece (texto corto). */
  note?: string;
  /** Tipo, estilo, ciudad o época del artista. */
  about?: string;
  aboutSource?: ArtistCatalog | 'ai';
  /** Ficha pública del artista cuando hay un identificador fiable. */
  aboutUrl?: string;
  origin?: DiscoveryOrigin;
  /** Si la propuso tu IA: cuánta seguridad declaró. Ordena, pero nunca cuenta como comprobación. */
  certainty?: 'alta' | 'media';
  /** YouTube no contestaba y no se pudo buscar su grabación: se busca al tocarla. */
  unheard?: boolean;
  /** Reproducciones/visitas que informa YouTube (aprox.), para medir qué tan conocida es. */
  views?: number;
  /** Público del artista en YouTube Music (del artista, no de esta canción). */
  audience?: Audience;
  /** Año del primer lanzamiento que YouTube Music muestra de este artista. */
  artistSince?: number;
  /** Entró para completar una selección con filtro de popularidad, sin datos para comprobarlo. */
  popularityUnchecked?: boolean;
  /** Entró sin poder confirmar el país del artista en el catálogo (búsqueda estricta por país). */
  countryUnchecked?: boolean;
  /** Por qué responde a la búsqueda, con sus fuentes. */
  evidence?: Evidence;
  /** Ninguna fuente lo demuestra entero, pero hay señales: por varios caminos a la vez o por uno solo, con sus motivos. */
  match?: { tier: 'strong' | 'maybe'; why: string[]; /** No es el estilo pedido, sino algo que lo toca: cuál. */ near?: string };
  /** La búsqueda la había dejado fuera y la persona la agregó: ninguna comprobación la vuelve a quitar. */
  kept?: boolean;
  /** Tempo aproximado (pulsaciones por minuto), estimado por IA o verificado. */
  bpm?: number;
  bpmSource?: 'ai' | 'verified';
  /** Instrumentos destacados de la pista (estimados por IA o créditos verificados en MusicBrainz). */
  instruments?: string[];
  instrumentsSource?: 'ai' | 'verified';
  /** Si se pidió cómo debe sonar o cuánto durar: qué consta de esta canción, y dónde. */
  sound?: SoundProof;
}

/** `ok`: consta en una fuente. `said`: lo dice tu IA o lo sugiere una señal. `missing`: no se sabe. `against`: una fuente lo contradice. */
export interface SoundProof {
  state: 'ok' | 'said' | 'missing' | 'against';
  /** «Su formación no incluye guitarra». */
  says: string;
  source?: 'wikipedia' | 'musicbrainz' | 'deezer';
  url?: string;
  /** La frase o las líneas que lo dicen. */
  quote?: string;
}

export type ServiceId = 'youtube' | 'spotify';

export interface AccountStatus {
  connected: boolean;
  name?: string;
  avatar?: string;
  handle?: string;
  /** p. ej. "Premium" en Spotify, si se pudo leer. */
  plan?: string;
  /** Sesión rota o permiso denegado: la cuenta NO está conectada. */
  error?: string;
  /**
   * Cuenta con sesión pero con un problema pasajero: «limited» (Spotify pidió esperar, ver retryAt),
   * «offline» (sin red) o «unavailable» (el servicio no respondió). No se muestra como «Conectado» sin más.
   */
  issue?: 'limited' | 'offline' | 'unavailable';
  /** Con issue «limited»: momento (ms desde 1970) en que se podrá volver a consultar. */
  retryAt?: number;
  /** Texto breve del problema pasajero. */
  notice?: string;
  /** Exportación en curso a esta cuenta (lista que se está creando). */
  exportProgress?: { done: number; total: number };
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
  /** La lista se creó pero la exportación se cortó a la mitad; `failure` dice por qué. */
  partial?: boolean;
  failure?: string;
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
  /** YouTube pidió una verificación (captcha o consentimiento) en una ventana aparte. */
  verifying?: boolean;
  /** El navegador no deja que empiece solo: hay que tocar el vídeo una vez. Solo con el reproductor incrustado. */
  needsTap?: boolean;
  /** Si lo que suena trae imagen. Sin definir: aún no se sabe (o el reproductor web, que no puede saberlo). */
  hasVideo?: boolean;
  /** Kilobits por segundo del sonido que está llegando de verdad. Solo en el escritorio. */
  kbps?: number;
}

/** Comandos que llegan "desde fuera" (teclas multimedia, fin de pista, bandeja). */
export type PlayerCommand = 'next' | 'previous' | 'toggle' | 'ended';

export interface MusicBrainzRecording {
  artistId: string;
  title: string;
  year: string;
}

export interface MusicBrainzArtist {
  id: string;
  name: string;
  countryCode?: string;
  area?: string;
  /** Ciudad de residencia y de origen, si constan. */
  places?: string[];
  begin?: string;
  end?: string;
  tags: string[];
  disambiguation?: string;
  /** Group, Person, Orchestra… */
  type?: string;
  score: number;
}

/**
 * `bandcamp`: lo que el propio artista declara en su página (dónde está, qué hace).
 * `discogs`: sus discos en el catálogo local; el país es donde empezó a publicar.
 */
export type ArtistCatalog = 'musicbrainz' | 'wikidata' | 'bandcamp' | 'discogs';

/** Público de un artista en YouTube Music: oyentes al mes o, si no los da, suscriptores. */
export interface Audience {
  count: number;
  kind: 'monthly' | 'subscribers';
}

/** Un artista de YouTube Music, tal como sale al buscar su nombre. */
export interface ArtistListing {
  id: string;
  name: string;
  audience?: Audience;
  thumbnail?: string;
}

/** Un disco en la página de un artista de YouTube Music. */
export interface PageRelease {
  id: string;
  title: string;
  year?: string;
  kind: 'album' | 'ep' | 'single';
  thumbnail?: string;
}

/** La página de un artista: sus discos, lo que se dice de él y a quién se parece según lo que oye su público. */
export interface ArtistPage {
  id: string;
  name: string;
  /** Hay varios artistas con ese nombre y no se sabe si es este. */
  shared?: boolean;
  description?: string;
  audience?: Audience;
  /** Sus canciones más oídas. */
  songs: string[];
  releases: PageRelease[];
  related: ArtistListing[];
}

/** Un disco publicado por el propio artista: sirve para dar con él en YouTube Music y fechar la canción. */
export interface OwnRelease {
  title: string;
  track?: string;
  year?: string;
  url: string;
  label?: string;
  /** El vídeo de esa canción que figura en la ficha del disco. */
  video?: { id: string; seconds: number };
}

/** Perfil de un artista en un catálogo musical o de conocimiento abierto. */
export interface ArtistIdentity {
  name: string;
  /** Las fichas anteriores a la integración eran de MusicBrainz. */
  source?: ArtistCatalog;
  musicBrainzId?: string;
  wikidataId?: string;
  youtubeIds?: string[];
  /** Nacionalidad documentada, útil como pista cuando no consta el origen geográfico. */
  countryHint?: string;
  countryCode?: string;
  /** Ciudad, región o país donde se formó o nació. */
  area?: string;
  /** Ciudad de origen y de residencia, cuando constan las dos (para reconocer una región). */
  places?: string[];
  /** Id de MusicBrainz de esa ciudad o región, cuando no trae país (para averiguarlo). */
  areaId?: string;
  /** Group, Person, Orchestra, Choir… */
  type?: string;
  begin?: string;
  end?: string;
  tags: string[];
  disambiguation?: string;
  score: number;
  /** Página del artista o del disco, cuando la ficha viene de Bandcamp. */
  url?: string;
  releases?: OwnRelease[];
}

/** Los identificadores exactos evitan resolver a un homónimo solo por nombre. */
export interface ArtistLookup {
  name: string;
  wikidataId?: string;
  youtubeId?: string;
}

export interface ArtistLocation {
  name: string;
  countryCode?: string;
  area?: string;
  tags: string[];
}

/** Qué tan conocida debe ser la música que se busca. */
export type Popularity = 'hidden' | 'cult' | 'any' | 'known';

/**
 * Asistentes de IA que la app puede usar con TU cuenta, sin claves:
 * se apoya en las herramientas oficiales de línea de comandos que inicias tú
 * (Claude Code, Antigravity CLI para Gemini, Codex CLI con ChatGPT) o en Ollama local.
 * En la versión web: Gemini con tu clave gratis de Google AI Studio (`geminiKey`) o la AI Gateway
 * de tu cuenta de Vercel (`gateway`).
 */
/** Servicios con clave propia que hablan el formato de OpenAI (src/shared/aiApi.ts). */
export type CompatAiId = 'groq' | 'openrouter' | 'mistral' | 'deepseek';

export type AiProviderId = 'claude' | 'gemini' | 'chatgpt' | 'ollama' | 'gateway' | 'geminiKey' | CompatAiId;

export interface AiProviderStatus {
  id: AiProviderId;
  /** Nombre visible: "Claude", "Gemini", "ChatGPT", "Ollama". */
  label: string;
  /** La herramienta está instalada en este equipo. */
  installed: boolean;
  /** Hay una sesión iniciada (null = no se pudo saber sin gastar un mensaje). */
  signedIn: boolean | null;
  version?: string;
  /** Cuenta o plan, si la herramienta lo informa. */
  account?: string;
  /** Comando para instalarla, para mostrarlo si falta. */
  install?: string;
  /** Modelos disponibles para elegir (Ollama: los descargados; Codex y Antigravity: los de tu cuenta). */
  models?: string[];
  error?: string;
}

export interface AiStatus {
  providers: AiProviderStatus[];
}

/** Modelos que la versión web puede usar a través de la AI Gateway de Vercel. */
export const GATEWAY_MODELS = [
  { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5', hint: 'La más rápida y la más barata.' },
  { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5', hint: 'La más avanzada de estas: escribe mejor, pero tarda más y cuesta unas 20 veces más por consulta.' },
  { id: 'google/gemini-3-flash', label: 'Gemini 3 Flash', hint: 'Rápida y barata, con otra mirada.' },
] as const;

export const DEFAULT_GATEWAY_MODEL = GATEWAY_MODELS[0].id;

/** Una canción concreta propuesta por la IA (se verifica después en YouTube Music). */
export interface AiPick {
  artist: string;
  title: string;
  album?: string;
  countryCode?: string;
  city?: string;
  genre?: string;
  year?: string;
  /** Seguridad que declara la IA: «alta» si recuerda en qué disco salió la canción. */
  certainty?: 'alta' | 'media';
  /** Inicio del proyecto, solo cuando se pide un artista emergente. */
  debut?: string;
  /** Por qué encaja, en una frase. */
  why?: string;
  /** Tempo aproximado estimado por la IA (40–240). */
  bpm?: number;
  /** Instrumentos destacados estimados por la IA. */
  instruments?: string[];
  /** No es el estilo pedido: se inspira en él o lo roza. */
  touch?: boolean;
}

/** Descripción estructurada de la escena o criterio elegido. */
export interface ExploreDescription {
  summary: string;
  sound: string;
  context: string;
}

/** Lo que la IA entiende de una petición en lenguaje natural y cómo propone explorarla. */
export interface AiPlan {
  /** Título corto para la exploración ("Rock andino con zampoñas"). */
  title: string;
  /** Una frase: qué entendió. */
  interpretation: string;
  /** Texto (2–4 párrafos breves) sobre el estilo, su país o el criterio de selección. */
  story: string;
  /** Descripción estructurada en tres partes (origen de `story`). */
  description?: ExploreDescription;
  /** Búsquedas útiles para YouTube Music. */
  queries: string[];
  /** Países ISO-3166 alfa-2 relacionados. */
  countries: string[];
  /** Regiones o ciudades clave de la escena. */
  regions?: string[];
  /** Palabras que los títulos NO deberían tener (p. ej. "guitar" en "rock sin guitarras"). */
  avoid: string[];
  picks: AiPick[];
  /** Modelo que la escribió, si la herramienta lo dice («claude-opus-5-5», «gemini-3-flash»…). */
  model?: string;
}

/** Un dato de la ficha. `sure` es lo que declara la IA: no equivale a una comprobación. */
export interface TrackInfoFact {
  text: string;
  sure: boolean;
}

/** Lo que escribe la IA en «Sobre la canción». */
export interface TrackInfoData {
  song: string;
  artist: string;
  /** Qué pasaba en la música de ese lugar cuando salió. */
  era?: string;
  /** Cuánto dice conocer esta canción la propia IA. */
  known?: 'bien' | 'poco' | 'nada';
  facts: TrackInfoFact[];
}

/** Tokens que gastó una llamada a la IA (lo que informe cada herramienta). */
export interface AiUsage {
  input: number;
  output: number;
  /** Tokens de entrada leídos de la caché del proveedor (más baratos o gratis). */
  cached?: number;
  /** Costo informado (solo si la herramienta lo dice; con suscripción no se paga por consulta). */
  costUsd?: number;
}

/** Una ventana de límite de uso de tu plan («5 horas», «7 días»). */
export interface AiLimitWindow {
  /** five_hour, seven_day, seven_day_opus… o primary/secondary en Codex. */
  id: string;
  label: string;
  /** 0–100. */
  usedPct: number;
  /** Cuándo se reinicia (ms desde epoch). */
  resetsAt?: number;
  /** allowed, allowed_warning, rejected… */
  status?: string;
}

/** Límites de uso de tu plan según la propia herramienta, en un momento dado. */
export interface AiLimits {
  provider: AiProviderId;
  /** Cuándo se leyeron (ms). */
  at: number;
  windows: AiLimitWindow[];
}

/** Resultado de una llamada a la IA (el texto también llega por partes mientras se escribe). */
export interface AiRunResult {
  text: string;
  /** Modelo que respondió, si la herramienta lo dice. */
  model?: string;
  usage?: AiUsage;
  limits?: AiLimits;
  /** Duración total (ms). */
  ms: number;
}

/** Resumen enciclopédico (Wikipedia) para acompañar una exploración sin IA. */
export interface KnowledgeSummary {
  title: string;
  extract: string;
  url: string;
  lang: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Estado de las actualizaciones automáticas de la app de escritorio. */
export interface UpdateState {
  /**
   * - unsupported: la web, el modo de desarrollo o Linux fuera de un AppImage.
   * - idle: aún no se ha buscado. current: no hay nada nuevo.
   * - checking / downloading: en curso. ready: descargada, se instala al reiniciar.
   */
  status: 'unsupported' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'error';
  /** Versión instalada. */
  version: string;
  /** Versión nueva encontrada (al descargar o lista para instalar). */
  available?: string;
  /** Avance de la descarga, de 0 a 100. */
  progress?: number;
  /** Última búsqueda, en milisegundos. */
  checkedAt?: number;
  error?: string;
}

/** Una emisora del mundo que guardaste: lo justo para volver a sonar sin preguntar de nuevo al directorio. */
export interface SavedStation {
  id: string;
  name: string;
  url: string;
  country: string;
  countryCode: string;
  homepage?: string;
  favicon?: string;
  state?: string;
  tags: string[];
  codec?: string;
  bitrate?: number;
  savedAt: number;
}
