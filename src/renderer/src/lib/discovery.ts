import type { AtlasBridge } from '@shared/bridge';
import type { AccountsState, AiPick, ArtistIdentity, MusicBrainzArtist, Popularity, Track } from '@shared/types';
import type { PicksMeta } from '@shared/aiTasks';
import { normalize, overlap, shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import { interpret, type Interpretation } from './interpret';
import { bestRecording, sameArtist, spotifyTrackQuery, titleKey } from '@shared/trackMatch';
import { yearLabel } from '@shared/searchIntent';
import { IDENTIFY_BATCH, artistLookupKey } from '@shared/musicbrainz';
import { decodeBridgeError } from '@shared/bridge';
import { relevance, releaseFits } from './relevance';
import { chooseIdentity, describeArtist, genresOf, identifyArtists, identityKey, knownIdentities, resolveAreaCountries } from './identity';

/**
 * Motor de exploración sin claves.
 *
 * Una exploración nace de una frase («rock con zampoñas»), de un lugar del mapa o del azar.
 * Fuentes, de la más rápida a la más lenta:
 *  1. YouTube Music (con tu sesión): búsquedas y listas armadas por personas.
 *  2. MusicBrainz (base abierta): artistas reales del país/estilo/época → su canción en YouTube Music.
 *  3. Tu IA (si conectaste Claude, ChatGPT, Gemini u Ollama): canciones concretas, que se buscan
 *     en YouTube Music una a una mientras la IA las escribe. Con IA, sus canciones van primero y
 *     lo demás solo completa.
 * Al final se filtra por popularidad usando las reproducciones que informa YouTube.
 */

export interface Criteria {
  /** Frase libre: «música para hacer aseo», «rock sin guitarras»… */
  text: string;
  /** Lugar elegido (ISO alfa-2). */
  countryCode: string;
  /** Escena concreta del país (etiqueta de `SCENES`). */
  scene: string;
  /** Década ("1970"). */
  decade: string;
  popularity: Popularity;
  count: number;
}

export const EMPTY_CRITERIA: Criteria = {
  text: '',
  countryCode: '',
  scene: '',
  decade: '',
  popularity: 'hidden',
  count: 20,
};

export const POPULARITY: Array<{ id: Popularity; label: string; hint: string; max?: number; min?: number }> = [
  { id: 'hidden', label: 'Desconocida', hint: 'Menos de 50 mil reproducciones', max: 50_000 },
  { id: 'cult', label: 'De culto', hint: 'Entre 50 mil y 1 millón', min: 50_000, max: 1_000_000 },
  { id: 'any', label: 'Cualquiera', hint: 'Sin filtro de popularidad' },
  { id: 'known', label: 'Conocida', hint: 'Más de 1 millón de reproducciones', min: 1_000_000 },
];

export function popularityInfo(id: Popularity) {
  return POPULARITY.find((p) => p.id === id) ?? POPULARITY[2];
}

export function hasAnyFilter(c: Criteria): boolean {
  return Boolean(c.text.trim() || c.countryCode || c.scene || c.decade);
}

/** Título corto de una exploración, para listas guardadas y el historial. */
export function describeCriteria(c: Criteria): string {
  const parts: string[] = [];
  if (c.text.trim()) parts.push(c.text.trim());
  const country = countryByCode(c.countryCode);
  if (c.scene && country) parts.push(`${c.scene} · ${country.name}`);
  else if (country) parts.push(country.name);
  if (c.decade) parts.push(`años ${c.decade.slice(2)}`);
  return parts.join(' · ') || 'Sorpresa del mundo';
}

/* ───────────────────────── Filtros de calidad ───────────────────────── */

/** Descarta mezclas de una hora, karaokes, tutoriales y compilados: queremos canciones. */
const NOT_A_SONG =
  /(?<![\p{L}\p{N}])(backing ?track|karaoke|tutorial|lesson|clase de|c[oó]mo tocar|full album|[aá]lbum completo|disco completo|megamix|mix|enganchados|compilado|compilation|grandes [eé]xitos|greatest hits|1 hora|1 hour|vol\.? ?\d+|royalty[- ]free|no copyright|copyright free|sin copyright|background music|stock music|m[uú]sica de fondo|bass boosted|sped up|slowed|nightcore|8d audio|sound ?check|reaction|reacci[oó]n|review|rese[nñ]a|unboxing|slow ?jam remix)(?![\p{L}\p{N}])/iu;

export function isSingleTrack(track: Track): boolean {
  if (track.durationSec && (track.durationSec > 15 * 60 || track.durationSec < 40)) return false;
  return !NOT_A_SONG.test(track.title);
}

/** «rock sin guitarras»: fuera las pistas que nombran lo que no se quiere (filtro débil, solo títulos). */
export function avoids(track: Track, words: string[]): boolean {
  if (!words.length) return false;
  const hay = ` ${normalize(`${track.title} ${track.artist}`)} `;
  return words.some((w) => {
    const n = normalize(w);
    return n.length > 2 && new RegExp(`(?<![a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(hay);
  });
}

/** Máximo de reproducciones que puede tener un artista para entrar en cada nivel. */
export function artistLimit(popularity: Popularity): number {
  return popularity === 'hidden' ? 800_000 : popularity === 'cult' ? 25_000_000 : Infinity;
}

/** Artista principal normalizado (la clave con la que se compara la fama; la misma que la de identidad). */
export function artistKeyOf(artist: string): string {
  return artistLookupKey(artist);
}

/**
 * Un nombre escrito («Mauricio Redolés», «Georgia on my mind») manda: el país, la escena o la década
 * que quedaron marcados en el mapa no lo filtran.
 */
export function scopeCriteria(c: Criteria, interp: Interpretation | null): Criteria {
  return interp?.free && (c.countryCode || c.scene || c.decade) ? { ...c, countryCode: '', scene: '', decade: '' } : c;
}

/**
 * Filtra por popularidad. Las reproducciones de una subida concreta no siempre reflejan la fama
 * de la canción, así que también se mira el máximo visto por artista entre todos los candidatos.
 */
export function applyPopularity(
  tracks: Track[],
  popularity: Popularity,
  want: number,
  /** Fama comprobada aparte: máximo de reproducciones de cada artista (clave `artistKeyOf`). */
  fame?: Map<string, number>,
): { kept: Track[]; dropped: number } {
  if (popularity === 'any') return { kept: tracks, dropped: 0 };
  const range = popularityInfo(popularity);
  const artistMax = new Map<string, number>(fame);
  for (const t of tracks) {
    if (t.views === undefined) continue;
    const key = artistKeyOf(t.artist);
    artistMax.set(key, Math.max(artistMax.get(key) ?? 0, t.views));
  }
  const limit = artistLimit(popularity);
  const fits = (t: Track) => {
    const max = artistMax.get(artistKeyOf(t.artist)) ?? 0;
    if (max > limit) return false;
    if (popularity === 'known') return (t.views ?? max) >= (range.min ?? 0);
    // Sin dato de la pista: se juzga por la fama del artista (si se conoce).
    if (t.views === undefined) return popularity !== 'cult' || max === 0 || max >= (range.min ?? 0);
    return t.views >= (range.min ?? 0) && t.views <= (range.max ?? Infinity);
  };
  const kept = tracks.filter(fits);
  if (kept.length >= Math.min(want, Math.ceil(tracks.length * 0.35))) return { kept, dropped: tracks.length - kept.length };
  // Muy pocos: completa con los más cercanos al rango pedido.
  const target = popularity === 'known' ? 5_000_000 : popularity === 'cult' ? 300_000 : 10_000;
  // Sin dato de reproducciones van al final: no sabemos si encajan.
  const distance = (t: Track) => {
    const views = t.views ?? artistMax.get(artistKeyOf(t.artist));
    return views === undefined ? 99 : Math.abs(Math.log10(views + 1) - Math.log10(target));
  };
  // Para completar se estira el rango de la pista, nunca el límite del artista.
  const rest = tracks
    .filter((t) => !kept.includes(t) && (artistMax.get(artistKeyOf(t.artist)) ?? 0) <= limit)
    .sort((a, b) => distance(a) - distance(b));
  const filled = [...kept, ...rest.slice(0, Math.max(0, want - kept.length))];
  return { kept: filled, dropped: tracks.length - filled.length };
}

function annotate(tracks: Track[], extra: Partial<Track>): Track[] {
  return tracks.map((t) => ({ ...t, ...Object.fromEntries(Object.entries(extra).filter(([k, v]) => v !== undefined && !(k === 'countryCode' && t.countryCode))) }));
}

/**
 * Busca en YouTube Music la canción exacta (artista + título) en una sola llamada paralela
 * de canciones y vídeos. `bestRecording` prioriza siempre las canciones oficiales de catálogo.
 */
export async function resolveOnYouTube(
  bridge: AtlasBridge,
  artist: string,
  title: string,
  exclude?: ReadonlySet<string>,
  _signal?: AbortSignal,
): Promise<Track | null> {
  const tracks = await bridge.ytm.search(`${artist} ${title}`, { limit: 12, kinds: ['song', 'video'] });
  return bestRecording(tracks.filter((t) => isSingleTrack(t) && !exclude?.has(t.videoId ?? '')), artist, title);
}

async function trackForArtist(bridge: AtlasBridge, artist: MusicBrainzArtist): Promise<Track | null> {
  const results = await bridge.ytm.search(artist.name, { limit: 8, kinds: ['song'] });
  return results.find((r) => isSingleTrack(r) && sameArtist(artist.name, r.artist)) ?? null;
}

/** Popularidad del artista a partir de sus vídeos de YouTube. */
const FAME_KEY = 'atlas.fame.v1';
const fameCache: Map<string, number> = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FAME_KEY) : null;
    return new Map<string, number>(raw ? (JSON.parse(raw) as Array<[string, number]>) : []);
  } catch {
    return new Map<string, number>();
  }
})();
let fameSaveTimer: ReturnType<typeof setTimeout> | null = null;
/** La fama cambia poco: se recuerda entre sesiones (las últimas 3000). */
function saveFame() {
  if (typeof localStorage === 'undefined' || fameSaveTimer) return;
  fameSaveTimer = setTimeout(() => {
    fameSaveTimer = null;
    try {
      localStorage.setItem(FAME_KEY, JSON.stringify([...fameCache].slice(-3000)));
    } catch {
      // sin espacio: no pasa nada
    }
  }, 1500);
}

export async function probeArtistFame(
  bridge: AtlasBridge,
  artists: string[],
  signal?: AbortSignal,
  /** Se va llenando a medida que llegan las respuestas: si se corta por tiempo, lo ya sabido sirve. */
  fame = new Map<string, number>(),
): Promise<Map<string, number>> {
  const todo: string[] = [];
  for (const name of artists) {
    const cached = fameCache.get(artistKeyOf(name));
    if (cached === undefined) todo.push(name);
    else if (cached >= 0) fame.set(artistKeyOf(name), cached);
  }
  await mapLimit(
    todo,
    6,
    async (name) => {
      const found = await bridge.ytm.search(name, { limit: 8, kinds: ['video'] }).catch(() => [] as Track[]);
      const key = artistLookupKey(name);
      // Suyo: mismo artista, o su nombre como palabra en el título de un vídeo («Kudai - Sin despertar»).
      // Un nombre corto («Sol», «Luna») en un título no prueba nada.
      const inTitle = (title: string) => key.length >= 4 && ` ${normalize(title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${key} `);
      const theirs = found.filter((r) => r.views !== undefined && (sameArtist(name, r.artist) || overlap(name, r.artist) >= 0.67 || inTitle(r.title)));
      const max = theirs.length ? Math.max(...theirs.map((r) => r.views!)) : -1;
      fameCache.set(artistKeyOf(name), max);
      saveFame();
      if (max >= 0) fame.set(artistKeyOf(name), max);
    },
    signal,
  );
  return fame;
}

class Cancelled extends Error {}

function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new Cancelled('cancelado');
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      check(signal);
      const item = items[i++];
      out.push(await fn(item));
    }
  });
  await Promise.all(workers);
  return out;
}

const CHANNEL_WORDS = /(^|\s)(music|musica|musik|cancion|canciones|records|discos|tv|radio|mix|hits|tributo|tribute|channel|canal|playlist|compilado|karaoke|lyrics|letras|clasicos|exitos|oldies|folclore|folklore|various artists|varios artistas)(\s|$)/;

/** ¿El «artista» parece un canal o una recopilación (nombre de género, de país o genérico)? */
export function looksLikeChannel(artist: string, countries: string[] = []): boolean {
  // «Post-Punk • Coldwave • Darkwave», «Cumbia | Éxitos»: listas de géneros, no nombres.
  if (/\s[•|·]\s|\s\/\s/.test(artist)) return true;
  const name = normalize(artist);
  if (CHANNEL_WORDS.test(name)) return true;
  const words = name.split(/\s+/);
  return countries.some((code) => {
    const country = normalize(countryByCode(code)?.name ?? '');
    if (country.length < 4 || country.includes(' ')) return false;
    const stem = country.slice(0, Math.max(4, country.length - 1));
    // Gentilicios: «chilena», «peruanos», «mexicano»… (el nombre del país solo, como «Perú Negro», no cuenta).
    return words.some((w) => w.startsWith(stem) && w.length > country.length);
  });
}

/** Intercala fuentes (variedad), quita duplicados y limita canciones por artista. */
export function mergeResults(groups: Track[][], count: number, perArtist = 2): Track[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const artistCount = new Map<string, number>();
  const out: Track[] = [];
  const queues = groups.map((g) => [...g]);
  let progressed = true;
  while (out.length < count && progressed) {
    progressed = false;
    for (const q of queues) {
      while (q.length) {
        const t = q.shift()!;
        const artistKey = normalize(t.artist.split(',')[0] ?? t.artist);
        const titleKey = `${artistKey}::${normalize(t.title)}`;
        if (seenIds.has(t.id) || seenTitles.has(titleKey)) continue;
        if ((artistCount.get(artistKey) ?? 0) >= perArtist) continue;
        seenIds.add(t.id);
        seenTitles.add(titleKey);
        artistCount.set(artistKey, (artistCount.get(artistKey) ?? 0) + 1);
        out.push(t);
        progressed = true;
        break;
      }
      if (out.length >= count) break;
    }
  }
  return out;
}

/* ───────────────────────── Plan de búsqueda ───────────────────────── */

interface Target {
  query: string;
  countryCode?: string;
  /** Etiquetas MusicBrainz para el atlas. */
  tags: string[];
  label?: string;
}

/** Convierte frase + lugar + época en búsquedas concretas (sin IA). */
export function planTargets(c: Criteria, interp: Interpretation | null, random: () => number = Math.random): Target[] {
  const country = countryByCode(c.countryCode);
  // La frase ya trae su época («rock de los 80»): no se le suma otra.
  const decade = c.decade && !interp?.intent?.released && !interp?.intent?.formed && !interp?.decade ? ` ${c.decade}s` : '';
  const scenes = c.countryCode ? (SCENES[c.countryCode] ?? []) : [];

  // «chile», «música de Chile»: solo un país, sin estilo ni ánimo → sus escenas, como en el mapa.
  // No si la frase dice más («música chilena de los 70», «música vasca», «cumbia villera»).
  const placeOnly =
    !country && interp && !interp.intent?.emerging && !interp.intent?.released && !interp.intent?.formed && !interp.intent?.bands && interp.places.length === 1 && !interp.tags.length && !interp.instruments.length && !interp.activity && !interp.mood && !interp.avoid.length &&
    !interp.decade && !interp.region && !interp.rest?.length;
  if (c.text.trim() && interp && placeOnly) return planTargets({ ...c, text: '', countryCode: interp.places[0], decade: c.decade || interp.decade || '' }, null, random);

  if (c.text.trim() && interp) {
    const queries = interp.queries.length ? interp.queries : [c.text.trim()];
    const where = country && !interp.countries.includes(country.code) ? ` ${country.name}` : '';
    const code = country?.code ?? interp.countries[0];
    return queries.slice(0, 3).map((q, i) => ({
      query: `${q}${where}${decade}`.trim(),
      countryCode: code,
      // Sin país, solo los estilos: «cumbia OR psychedelic» en MusicBrainz trae sobre todo rock psicodélico.
      tags: i === 0 ? (interp.countries.length ? interp.tags : interp.genres?.length ? interp.genres : interp.tags).slice(0, 2) : [],
      label: interp.chips[0],
    }));
  }

  if (country) {
    const chosen: Scene[] = c.scene ? scenes.filter((s) => s.label === c.scene) : shuffle(scenes, random).slice(0, 3);
    if (chosen.length === 0) return [{ query: `música de ${country.name}${decade}`, countryCode: country.code, tags: [], label: country.name }];
    // Muchas escenas ya traen su época («rock chileno ochentas»): no se les suma otra.
    const dated = (q: string) => /\d0s?\b|(?:19|20)\d\d|sesent|setent|ochent|novent/.test(q);
    return chosen.map((scene) => ({ query: dated(scene.query) ? scene.query : `${scene.query}${decade}`, countryCode: country.code, tags: scene.tags, label: scene.label }));
  }

  if (c.decade) return [{ query: `rarezas musicales${decade}`, tags: [], label: `Años ${c.decade.slice(2)}` }];
  return [{ query: 'música del mundo rarezas', tags: [] }];
}

/* ───────────────────────── Exploración ───────────────────────── */

export interface DiscoveryLog {
  queries: string[];
  playlists: string[];
  atlas: string[];
  aiPicks: number;
  aiVerified: number;
  period?: string;
  emergingFrom?: number;
  spotify: number;
  estimated: number;
  droppedByPopularity: number;
  /** Artistas cuya fama se comprobó aparte. */
  fameChecked: number;
  droppedByAvoid: number;
  /** Pistas descartadas por ser de artistas que ya conoces. */
  droppedKnown: number;
  /** Países pedidos explícitamente (búsqueda estricta). */
  strict: string[];
  /** Artistas cuyo país se comprobó en MusicBrainz y coincide. */
  verified: number;
  /** Artistas descartados por ser de otro país (con ejemplos «Nombre (País)»). */
  droppedOtherCountry: number;
  droppedExamples: string[];
  /** Canales, recopilaciones y vídeos sin artista comprobable que se dejaron fuera. */
  droppedUnsure: number;
  /** Canciones que entraron sin poder verificar su país. */
  unverified: number;
  /** MusicBrainz no respondió: canciones que entraron sin comprobar país ni época. */
  unchecked: number;
  /** Por qué no se pudo usar Spotify en esta búsqueda (si se intentó). */
  spotifyProblem?: string;
  /** Resumen de quiénes suenan (ciudades, estilos, épocas), con datos de MusicBrainz. */
  selection: string;
}

/** Tu IA como fuente: avisa de cada canción en cuanto la escribe. */
export interface AiSource {
  run(handlers: { onMeta: (meta: PicksMeta) => void; onPick: (pick: AiPick) => void }): Promise<void>;
}

export interface DiscoveryContext {
  bridge: AtlasBridge;
  accounts: AccountsState;
  signal?: AbortSignal;
  /** Interpretación sin IA de la frase (si hay frase). */
  interpretation?: Interpretation | null;
  /** Tu IA: sus canciones van primero y se verifican mientras llegan. */
  ai?: AiSource;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  /** Deja fuera pistas (p. ej. artistas que ya escuchaste, para «Absolutamente nuevo»). */
  exclude?: (track: Track) => boolean;
}

/** Libera los temporizadores al terminar, también si el usuario cancela. */
async function within(task: Promise<unknown>, ms: number, signal?: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void;
  const timeout = new Promise<void>((resolve) => {
    stop = resolve;
    timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
  try {
    await Promise.race([task.catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop!);
  }
}

function describeAiPick(pick: AiPick): string | undefined {
  const parts = [pick.genre, pick.city, pick.debut ? `desde ${pick.debut}` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** ¿Encaja una canción propuesta por la IA en la popularidad pedida? Solo se descarta con datos claros. */
export function aiFits(track: Track, popularity: Popularity): boolean {
  if (popularity === 'any' || track.views === undefined) return true;
  if (popularity === 'known') return track.views >= 100_000;
  return track.views <= artistLimit(popularity);
}

export async function discover(
  criteria: Criteria,
  ctx: DiscoveryContext,
  random: () => number = Math.random,
): Promise<{ tracks: Track[]; log: DiscoveryLog }> {
  const { bridge } = ctx;
  const work = new AbortController();
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, work.signal]) : work.signal;
  const count = Math.max(5, Math.min(criteria.count || 20, 60));
  const interp = ctx.interpretation ?? (criteria.text.trim() ? interpret(criteria.text) : null);
  criteria = scopeCriteria(criteria, interp);
  const rules = relevance(criteria.text, criteria.decade, interp);
  // Si lo que se escribió es el nombre de un artista, sus canciones entran aunque sea famoso.
  // («Daft Punk» también: «punk» es un estilo, pero «Daft» no se entiende, así que puede ser un nombre).
  const asked = interp?.free || interp?.rest?.length ? artistLookupKey(criteria.text) : '';
  const named = (t: Track) => Boolean(asked) && artistLookupKey(t.artist) === asked;
  const spotify = ctx.accounts.spotify.connected && !ctx.accounts.spotify.error;
  const log: DiscoveryLog = {
    queries: [],
    playlists: [],
    atlas: [],
    aiPicks: 0,
    aiVerified: 0,
    spotify: 0,
    estimated: 0,
    droppedByPopularity: 0,
    droppedByAvoid: 0,
    fameChecked: 0,
    droppedKnown: 0,
    strict: [],
    verified: 0,
    droppedOtherCountry: 0,
    droppedExamples: [],
    droppedUnsure: 0,
    unverified: 0,
    unchecked: 0,
    selection: '',
  };
  // País pedido (en el mapa o con nombre en la frase): solo entran artistas de allí, comprobados.
  const strict = criteria.countryCode ? [criteria.countryCode] : (interp?.places ?? []);
  log.strict = strict;
  log.period = rules.released && yearLabel(rules.released);
  log.emergingFrom = rules.emerging ? rules.formed?.from : undefined;
  const needsIdentity = strict.length > 0 || rules.needsIdentity;
  /** Año dentro del período; con una década, también sin año (se juzga por su artista). */
  const dated = (t: Track) => releaseFits(t, rules.released, rules.undatedOk);
  const undated = (t: Track) => Boolean(rules.released) && !/^\d{4}/.test(t.year ?? '');
  const suggested = new Map<Track, AiPick>();
  const recordingYears = new Map<string, string>();
  const recordingKey = (artist: string, title: string) => identityKey(artist) + '::' + titleKey(title);
  /** Lo que MusicBrainz sabe de cada artista (null = no se pudo consultar). */
  const identities = new Map<string, ArtistIdentity[] | null>();
  let fame: Map<string, number> | undefined;
  let avoid = interp?.avoid ?? [];

  /** Canciones de tu IA ya encontradas, en el orden en que las propuso. */
  const aiSlots: Array<Track | null> = [];
  const aiIds = new Set<string>();
  /** Búsquedas sugeridas por la IA (completan) y búsquedas propias (último recurso). */
  const front: Track[][] = [];
  const groups: Track[][] = [];
  const errors: unknown[] = [];
  const progress = (m: string) => { if (!signal.aborted) ctx.onProgress?.(m); };
  const perArtist = count <= 12 ? 1 : 2;
  /** Mientras la IA escribe, solo se muestran sus canciones (salvo si tarda más de 3.5 s sin entregar ninguna). */
  let aiRunning = Boolean(ctx.ai);
  let showFastWhileWaiting = false;
  const aiTier = (): Track[] => aiSlots.filter((t): t is Track => t !== null && t !== undefined);

  /** skip = no se sabe quién es y no hay cómo comprobarlo (canal, recopilación o vídeo subido por alguien). */
  type Verdict = 'ok' | 'other' | 'unknown' | 'pending' | 'skip';
  /** ¿Es del país pedido? Sin país pedido, todo vale. */
  const verdict = (t: Track): Verdict => {
    if (!strict.length) return 'ok';
    if (t.countryCode && !strict.includes(t.countryCode)) return 'other';
    if (t.origin === 'musicbrainz') return t.countryCode && strict.includes(t.countryCode) ? 'ok' : 'other';
    const code = suggested.get(t)?.countryCode;
    const aiSays = code && strict.includes(code);
    const found = identities.get(identityKey(t.artist));
    // Tu IA dijo que es de allí: entra ya; si MusicBrainz luego dice otra cosa, sale.
    if (found === undefined) return aiSays && !rules.focused ? 'ok' : 'pending';
    const chosen = chooseIdentity(found, strict);
    if (chosen && !chosen.ambiguous && chosen.identity.countryCode && strict.includes(chosen.identity.countryCode)) return 'ok';
    // Homónimos y el de allí no es el más conocido (Tryo de Francia y de Chile): no se sabe cuál es.
    if (chosen?.ambiguous && found?.some((a) => a.countryCode && strict.includes(a.countryCode))) return aiSays && !rules.focused ? 'ok' : 'unknown';
    if (found?.some((a) => a.countryCode)) return 'other';
    // Para fechas o artistas emergentes se exige evidencia del país en el catálogo.
    if (rules.focused) return 'unknown';
    if (aiSays) return 'ok';
    // Canales con nombre de género o de país («Nueva canción chilena», «Chile Music»): no son artistas.
    if (looksLikeChannel(t.artist, strict)) return 'skip';
    // En los vídeos subidos por cualquiera, el «artista» suele ser el canal o el título al revés.
    if (t.kind === 'video') return 'skip';
    return 'unknown';
  };
  /** Añade quién es el artista (ciudad, estilo, época) y su país comprobado. */
  const describe = (t: Track): Track => {
    const confirmed = recordingYears.get(recordingKey(t.artist, t.title));
    if (confirmed) t = { ...t, year: confirmed, estimatedYear: false };
    const found = identities.get(identityKey(t.artist));
    const chosen = chooseIdentity(found, strict.length ? strict : t.countryHint ? [t.countryHint] : []);
    if (!chosen) return t;
    const about = (chosen.ambiguous ? undefined : describeArtist(chosen.identity)) ?? t.about;
    const countryCode = chosen.certain ? chosen.identity.countryCode ?? t.countryCode : t.countryCode;
    const city = (!chosen.ambiguous ? chosen.identity.area : undefined) ?? t.city;
    return { ...t, about, countryCode, city };
  };
  const allGroups = () => [aiTier(), ...front, ...groups];
  const relevant = (t: Track) => {
    if (!dated(t)) return false;
    const found = identities.get(identityKey(t.artist));
    if (rules.needsIdentity && found === undefined) return false;
    const identity = chooseIdentity(found, strict);
    const known = identity?.ambiguous ? undefined : identity?.identity;
    const pick = suggested.get(t);
    // Sin año, solo con pruebas de que el artista estaba en actividad en esa década.
    if (undated(t) && !pick && !rules.activeIn(known)) return false;
    return rules.fitsArtist(known, Boolean(pick), pick?.debut);
  };
  /** La IA primero, en su orden; después lo que sugirió buscar; al final las búsquedas propias. */
  const tiers = (): Track[][][] => (aiRunning && !rules.focused && (!showFastWhileWaiting || aiTier().length > 0) ? [[aiTier()]] : [[aiTier()], front, groups]);
  const merged = (keep: (t: Track) => boolean): Track[] =>
    mergeResults([tiers().flatMap((tier) => mergeResults(tier.map((g) => g.filter((t) => keep(t) && relevant(t))), count * 3, perArtist))], count * 3, perArtist);

  /** Candidatas antes de filtrar por popularidad; en búsqueda estricta, las verificadas primero. */
  const candidates = (final = false): { pool: Track[]; unknown: Set<string> } => {
    if (!strict.length) return { pool: merged(() => true), unknown: new Set() };
    const ok = merged((t) => verdict(t) === 'ok');
    if (rules.focused) return { pool: ok, unknown: new Set() };
    const okIds = new Set(ok.map((t) => t.id));
    // Sin verificar: solo al final, para completar, y como mucho una de cada cuatro.
    const wanted: Verdict[] = final ? ['unknown', 'pending'] : ['unknown'];
    const unknown = merged((t) => wanted.includes(verdict(t))).filter((t) => !okIds.has(t.id));
    return { pool: [...ok, ...unknown], unknown: new Set(unknown.map((t) => t.id)) };
  };

  const finalize = (final = false): Track[] => {
    const { pool, unknown } = candidates(final);
    const clean = pool.filter((t) => !avoids(t, avoid));
    log.droppedByAvoid = pool.length - clean.length;
    // Lo de tu IA ya viene pensado para esa popularidad: solo sale si los datos lo contradicen.
    // El artista escrito, con todas sus canciones (sin el límite por artista de la mezcla).
    const pinned = asked
      ? mergeResults([allGroups().flat().filter((t) => named(t) && dated(t) && !avoids(t, avoid))], count, count)
      : [];
    const pinnedIds = new Set(pinned.map((t) => t.id));
    const fromAi = clean.filter((t) => aiIds.has(t.id) && !named(t) && !pinnedIds.has(t.id));
    const aiKept = [...pinned, ...fromAi.filter((t) => aiFits(t, criteria.popularity))];
    const rest = clean.filter((t) => !aiIds.has(t.id) && !named(t) && !pinnedIds.has(t.id));
    const { kept, dropped } = applyPopularity(rest, criteria.popularity, Math.max(0, count - aiKept.length), fame);
    log.droppedByPopularity = dropped + fromAi.length - (aiKept.length - pinned.length);
    let out = [...aiKept, ...kept];
    if (unknown.size) {
      const sure = out.filter((t) => !unknown.has(t.id));
      const maybe = out.filter((t) => unknown.has(t.id)).slice(0, Math.max(0, Math.min(Math.floor(count / 4), count - sure.length)));
      out = [...sure, ...maybe];
      log.unverified = maybe.length;
    }
    if (rules.released) {
      // Un año de catálogo tiene prioridad sobre uno sugerido por el modelo, y este sobre ninguno.
      const rank = (t: Track) => (undated(t) ? 2 : t.estimatedYear && !recordingYears.has(recordingKey(t.artist, t.title)) ? 1 : 0);
      out.sort((a, b) => rank(a) - rank(b));
    }
    return out.slice(0, count).map(describe);
  };
  const emit = () => { if (!signal.aborted) ctx.onPartial?.(finalize()); };

  // No encolar una consulta por cada línea de la IA. Llenar lotes y vaciar el último
  // al terminar la búsqueda, o si la IA hace una pausa.
  const queued = new Set<string>();
  const pendingNames: string[] = [];
  let identifying: Promise<unknown> = Promise.resolve();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const enoughWaiters = new Set<() => void>();
  const notifyEnough = () => {
    for (const checkReady of enoughWaiters) checkReady();
  };
  const waitUntilEnough = (test: () => boolean) => {
    if (test() || signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const checkReady = () => {
        if (!signal.aborted && !test()) return;
        enoughWaiters.delete(checkReady);
        signal.removeEventListener('abort', checkReady);
        resolve();
      };
      enoughWaiters.add(checkReady);
      signal.addEventListener('abort', checkReady, { once: true });
    });
  };
  // Como mucho dos lotes de esta búsqueda en la cola de MusicBrainz: si se cancela, el resto ni sale.
  let lanes = 2;
  const waiting: Array<() => void> = [];
  const takeLane = () => (lanes > 0 ? (lanes--, Promise.resolve()) : new Promise<void>((resolve) => waiting.push(resolve)));
  const freeLane = () => { const next = waiting.shift(); if (next) next(); else lanes++; };
  const flushIdentities = () => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!pendingNames.length || signal.aborted) return;
    const names = pendingNames.splice(0);
    // Los lotes van en paralelo: la cola de MusicBrainz los espacia y se solapan sus respuestas.
    const batch = (async () => {
      await takeLane();
      try {
        if (signal.aborted) return;
        await identifyArtists(bridge, names, {
          signal,
          onChunk: (found) => {
            if (signal.aborted) return;
            for (const [k, v] of found) if (!identities.has(k)) identities.set(k, v);
            notifyEnough();
            emit();
          },
        });
      } finally {
        freeLane();
      }
    })();
    identifying = Promise.all([identifying, batch]);
  };
  const requestIdentity = (tracks: Track[]) => {
    // Prehidratar síncronamente desde la caché local de identidades: 0 ms para artistas conocidos.
    const cached = knownIdentities(tracks.map((t) => t.artist));
    for (const [k, v] of cached) if (!identities.has(k)) identities.set(k, v);
    for (const t of tracks) {
      if (t.origin === 'musicbrainz' || queued.size >= 80) continue;
      const key = identityKey(t.artist);
      if (!key || queued.has(key) || identities.has(key)) continue;
      queued.add(key);
      pendingNames.push(t.artist);
      if (pendingNames.length === IDENTIFY_BATCH) flushIdentities();
    }
    if (pendingNames.length && !flushTimer) flushTimer = setTimeout(flushIdentities, 250);
  };

  const push = (incoming: Track[], priority = false) => {
    if (signal.aborted) return;
    // Sin año se guardan igual (solo se descarta un año que no corresponde): la selección exige la
    // fecha, pero si MusicBrainz no responde sirven para completar, avisadas.
    const matching = incoming.filter((t) => isSingleTrack(t) && releaseFits(t, rules.released, true));
    const tracks = ctx.exclude ? matching.filter((t) => !ctx.exclude!(t)) : matching;
    log.droppedKnown += matching.length - tracks.length;
    if (!tracks.length) return;
    (priority ? front : groups).push(tracks);
    if (needsIdentity && (!aiRunning || rules.focused)) requestIdentity(tracks.filter(dated));
    emit();
  };
  const safely = async (label: string, job: () => Promise<void>) => {
    try {
      check(signal);
      await job();
    } catch (error) {
      if (signal.aborted || error instanceof Cancelled) return;
      errors.push(error);
      console.warn(`[explorar] ${label}`, error);
    }
  };

  const wide = criteria.popularity === 'hidden' || criteria.popularity === 'cult';
  const targets = planTargets(criteria, interp, random);
  const perTarget = Math.ceil((count * (wide ? 2.4 : 1.6)) / Math.max(1, targets.length));

  const searchJob = (query: string, extra: Partial<Track>, limit: number, priority = false) =>
    safely('ytm', async () => {
      if (log.queries.some((q) => normalize(q) === normalize(query))) return;
      log.queries.push(query);
      if (!aiRunning) progress(`Buscando «${query}» en YouTube Music…`);
      const found = await bridge.ytm.search(query, { limit });
      push(annotate(found.slice(0, limit), { ...extra, note: extra.note ?? `Encontrada buscando «${query}»` }), priority);
    });

  /** Varias búsquedas parecidas suelen dar la misma lista: cada una toma una distinta. */
  const usedLists = new Set<string>();
  /** Lo que no se tomó de cada lista abierta: la primera reserva si faltan canciones. */
  const leftovers: Track[][] = [];
  const playlistJob = (query: string, extra: Partial<Track>, take: number) =>
    safely('listas', async () => {
      const lists = await bridge.ytm.searchPlaylists(query, 6);
      check(signal);
      const list = lists.find((l) => !usedLists.has(l.id) && !usedLists.has(normalize(l.title)));
      if (!list) return;
      usedLists.add(list.id);
      usedLists.add(normalize(list.title));
      log.playlists.push(list.title);
      progress(`Escuchando la lista «${list.title}»…`);
      const tracks = shuffle((await bridge.ytm.playlistTracks(list.id, 80)).filter((t) => isSingleTrack(t) && releaseFits(t, rules.released, true)), random);
      const annotated = annotate(tracks, { ...extra, note: `De la lista «${list.title}», armada por una persona`, origin: 'ytm-playlist' });
      push(annotated.slice(0, take));
      if (annotated.length > take) leftovers.push(annotated.slice(take));
    });

  // Un Spotify lento o sin permisos no debe detener la búsqueda. Las coincidencias
  // exactas sirven también para recuperar el año y para exportar la misma grabación.
  let spotifyAvailable = spotify;
  let spotifyQueries = 0;
  let spotifySlow = 0;
  const fromSpotify = async (q: string): Promise<Track[]> => {
    if (!spotifyAvailable || signal.aborted || spotifyQueries >= 12) return [];
    spotifyQueries++;
    let tracks: Track[] | undefined;
    let failed = false;
    // La primera consulta puede esperar a que Spotify renueve el acceso: más margen.
    await within(bridge.spotify.search(q, 10).then((found) => {
      tracks = found.filter(isSingleTrack);
    }).catch((error) => {
      failed = true;
      log.spotifyProblem = decodeBridgeError(error).message;
    }), spotifyQueries === 1 ? 5000 : 2500, signal);
    // Un error lo apaga para esta exploración; la espera no (renovar el acceso tarda unos segundos
    // y la siguiente consulta ya lo tiene), salvo que se repita.
    if (!failed && !tracks && ++spotifySlow >= 3) log.spotifyProblem = 'no respondió a tiempo';
    if (failed || (!tracks && spotifySlow >= 3)) spotifyAvailable = false;
    if (tracks) spotifySlow = 0;
    return tracks ?? [];
  };
  const resolveSong = async (artist: string, title: string) => {
    const yt = await resolveOnYouTube(bridge, artist, title, undefined, signal).catch(() => null);
    const catalogYear = recordingYears.get(recordingKey(artist, title));
    if (signal.aborted) return null;
    if (yt && (yt.year || catalogYear || !rules.released || !spotifyAvailable)) return yt;
    const sp = bestRecording(await fromSpotify(spotifyTrackQuery(artist, title)), artist, title);
    if (!yt || !sp) return yt ?? sp;
    return { ...yt, year: sp.year, spotifyUri: sp.spotifyUri };
  };

  const atlasJob = (target: Target, take: number) =>
    safely('atlas', async () => {
      const country = countryByCode(target.countryCode);
      if (!country && !target.tags.length) return;
      log.atlas.push([target.label, country?.name].filter(Boolean).join(' · '));
      progress(`Consultando el atlas abierto de artistas${country ? ` de ${country.name}` : ''}…`);
      const artists = await bridge.musicbrainz.artists({
        countryCode: target.countryCode,
        tags: target.tags.slice(0, 2),
        groupsOnly: rules.bands || Boolean(rules.formed),
        beginFrom: rules.formed?.from,
        beginTo: rules.formed?.to ?? rules.released?.to,
        limit: 60,
      });
      check(signal);
      const eligible = artists.filter((a) => a.name.length < 60 && rules.fitsArtist(a) && (!strict.length || strict.includes(a.countryCode ?? '')));
      const usable = shuffle(eligible, random).slice(0, rules.released ? Math.min(16, count) : take);
      if (!usable.length) return;
      for (const a of usable) identities.set(identityKey(a.name), [a]);

      // Con período explícito, buscar primero grabaciones fechadas, nunca el éxito
      // más popular de una banda activa en algún momento de la década.
      const recordings = rules.released
        ? await bridge.musicbrainz.recordings(usable.map((a) => a.id).sort(), rules.released)
        : [];
      check(signal);
      const byId = new Map(usable.map((a) => [a.id, a.name]));
      for (const r of recordings) {
        const name = byId.get(r.artistId);
        if (name && rules.fitsDate(r.year)) recordingYears.set(recordingKey(name, r.title), r.year);
      }
      await mapLimit(usable, 5, async (artist) => {
        const songs = shuffle(recordings.filter((r) => r.artistId === artist.id && rules.fitsDate(r.year)), random);
        const add = (track: Track, year = track.year) => {
          push([{
            ...track,
            year,
            countryCode: artist.countryCode,
            style: artist.tags[0] ?? target.label,
            about: describeArtist(artist),
            note: [artist.area ?? country?.name, artist.begin && `desde ${artist.begin.slice(0, 4)}`, artist.tags.slice(0, 2).join(', ')].filter(Boolean).join(' · '),
            origin: 'musicbrainz',
          }], rules.focused);
        };
        if (!rules.released) {
          const track = await trackForArtist(bridge, artist).catch(() => null);
          if (track) add(track);
          return;
        }
        for (const song of songs.slice(0, 2)) {
          check(signal);
          const found = await resolveSong(artist.name, song.title);
          if (found && (!found.year || rules.fitsDate(found.year))) {
            add(found, song.year);
            return;
          }
        }
        if (spotifyAvailable && !songs.length) {
          const q = `artist:"${artist.name.replace(/"/g, '')}" year:${yearLabel(rules.released).replace('–', '-')}`;
          const found = (await fromSpotify(q)).find((t) => sameArtist(artist.name, t.artist) && releaseFits(t, rules.released));
          if (found) return add(found);
        }
        // Década sin grabaciones fechadas en el catálogo: una canción del artista, si estaba activo entonces.
        if (rules.undatedOk && rules.activeIn(artist)) {
          const track = await trackForArtist(bridge, artist).catch(() => null);
          if (track && (!track.year || rules.fitsDate(track.year))) add(track);
        }
      }, signal);
    });

  /** No repetir la búsqueda del país sin género al probar otra redacción de la misma frase. */
  let wideStarted = false;
  const wideSources = (): Array<Promise<void>> => {
    if (wideStarted) return [];
    wideStarted = true;
    const jobs: Array<Promise<void>> = [];
    targets.forEach((target, i) => {
      const extra: Partial<Track> = { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' };
      if (i === 0 || (!rules.focused && criteria.popularity !== 'known')) jobs.push(playlistJob(target.query, extra, Math.max(4, Math.ceil(perTarget / 2))));
      if (target.tags.length || (i === 0 && target.countryCode)) jobs.push(atlasJob(target, Math.ceil(perTarget / 2) + (wide ? 3 : 1)));
    });
    // Spotify no distingue origen del artista de mercado de escucha. Si hay país
    // y fechas, las búsquedas se hacen por artista o grabación en resolveSong/atlasJob.
    if (spotify && criteria.text.trim() && !(strict.length && rules.focused)) {
      jobs.push(safely('spotify', async () => {
        const genre = interp?.genres?.[0];
        const q = rules.released
          ? [genre && `genre:"${genre}"`, `year:${yearLabel(rules.released).replace('–', '-')}`].filter(Boolean).join(' ')
          : targets[0]?.query ?? criteria.text;
        const found = await fromSpotify(q);
        push(annotate(found, { countryHint: targets[0]?.countryCode, origin: 'spotify', note: `Encontrada en Spotify buscando «${q}»` }));
      }));
    }
    return jobs;
  };

  let fastFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    // ── 1) Búsquedas rápidas por reglas (y, sin IA, todas las fuentes) ──
    const fast: Array<Promise<void>> = targets.map((target) =>
      searchJob(target.query, { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' }, perTarget + (wide ? 14 : 8)),
    );
    if (!ctx.ai || rules.focused) fast.push(...wideSources());
    const fastDone = within(Promise.all(fast), 6000, signal);

    // ── 2) Tu IA: cada canción se busca en YouTube Music en cuanto la escribe ──
    let aiJob: Promise<void> = Promise.resolve();
    if (ctx.ai) {
      progress('Tu IA está eligiendo las canciones…');
      fastFallbackTimer = setTimeout(() => {
        if (aiRunning && !aiTier().length && !signal.aborted) {
          showFastWhileWaiting = true;
          emit();
        }
      }, 3500);
      const resolving: Array<Promise<void>> = [];
      let active = 0;
      const waiting: Array<() => void> = [];
      const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
        if (active >= 8) await new Promise<void>((resolve) => waiting.push(resolve));
        active++;
        try {
          return await fn();
        } finally {
          active--;
          waiting.shift()?.();
        }
      };
      const aiQueries: Array<Promise<void>> = [];
      aiJob = (async () => {
        try {
          await ctx.ai!.run({
            onMeta: (meta) => {
              avoid = [...new Set([...avoid, ...meta.avoid])];
              // Las búsquedas que sugiere la IA completan la selección (se lanzan ya, sin esperar).
              if (signal.aborted || rules.focused) return;
              for (const q of meta.queries.slice(0, 2)) {
                aiQueries.push(searchJob(q, { countryHint: meta.countries[0], note: `Búsqueda sugerida por tu IA: «${q}»`, origin: 'ai' }, perTarget + 6, true));
              }
            },
            onPick: (pick) => {
              const index = log.aiPicks++;
              aiSlots[index] = null;
              if (signal.aborted || (pick.year && !rules.fitsDate(pick.year))) return;
              if (strict.length && pick.countryCode && !strict.includes(pick.countryCode)) return;
              resolving.push(
                slot(async () => {
                  if (signal.aborted) return;
                  const base = await resolveSong(pick.artist, pick.title);
                  if (signal.aborted || !base) return;
                  const track: Track = {
                    ...base,
                    album: base.album || pick.album,
                    countryCode: strict.length ? base.countryCode : base.countryCode ?? pick.countryCode,
                    countryHint: pick.countryCode ?? base.countryHint,
                    city: pick.city ?? base.city,
                    style: pick.genre ?? base.style,
                    about: describeAiPick(pick) ?? base.about,
                    year: base.year || pick.year,
                    estimatedYear: !base.year && Boolean(pick.year),
                    note: pick.why,
                    origin: 'ai' as const,
                  };
                  if (!dated(track)) return;
                  if (ctx.exclude?.(track)) {
                    log.droppedKnown++;
                    return;
                  }
                  suggested.set(track, pick);
                  aiSlots[index] = track;
                  aiIds.add(track.id);
                  log.aiVerified++;
                  if (needsIdentity) requestIdentity([track]);
                  progress(`Tu IA va eligiendo: ${log.aiVerified} canciones encontradas…`);
                  emit();
                }),
              );
            },
          });
        } catch (error) {
          errors.push(error);
        }
        await within(Promise.all(resolving), 6000, signal);
        aiRunning = false;
        clearTimeout(fastFallbackTimer);
        check(signal);
        // ¿Faltan canciones (o la IA falló)? Ahora sí, el resto de fuentes.
        const need = count - finalize().length;
        if (need > 0) {
          progress('Completando la selección…');
          if (needsIdentity) requestIdentity(allGroups().flat());
          await within(Promise.all([...aiQueries, ...(need > count / 3 || !log.aiVerified ? wideSources() : [])]), 4500, signal);
        }
        emit();
      })();
    }

    await aiJob;
    // Los trabajos generales ya están en curso. No esperar por ellos si la lista está completa.
    if (!ctx.ai || finalize().length < count) await fastDone;
    check(signal);
    aiRunning = false;

    const collectFameDoubts = () => {
      const missing = count - finalize(true).filter((t) => aiIds.has(t.id)).length;
      if (criteria.popularity === 'any' || missing <= 0) return [] as string[];
      const pool = candidates(true).pool.filter((t) => !avoids(t, avoid) && !aiIds.has(t.id) && !named(t));
      const seen = new Map<string, number>();
      for (const t of pool) if (t.views !== undefined) seen.set(artistKeyOf(t.artist), Math.max(seen.get(artistKeyOf(t.artist)) ?? 0, t.views));
      const limit = artistLimit(criteria.popularity);
      const doubts = new Map<string, string>();
      for (const t of pool) {
        const key = artistKeyOf(t.artist);
        if (fame?.has(key)) continue;
        const max = seen.get(key);
        const doubt = criteria.popularity === 'known' ? max === undefined : max === undefined || max <= limit;
        if (doubt && !doubts.has(key)) doubts.set(key, (t.artist.split(',')[0] ?? t.artist).trim());
      }
      return [...doubts.values()].slice(0, Math.min(36, missing * 2 + 4));
    };

    // ── 2b) País + popularidad inicial en paralelo (con tiempo máximo) ──
    if (needsIdentity) {
      flushIdentities();
      const pending = [...queued].filter((k) => !identities.has(k)).length;
      if (pending > 0) progress(`Comprobando datos de ${pending} artistas en MusicBrainz…`);
      // No esperar a comprobar a todos si ya hay de sobra comprobados (margen para la popularidad).
      const margin = criteria.popularity === 'any' ? count : count * 2;
      const enough = () => merged((t) => !strict.length || verdict(t) === 'ok').length >= margin;
      const initialDoubts = collectFameDoubts();
      let fameParallel: Promise<void> = Promise.resolve();
      if (initialDoubts.length) {
        fame ??= new Map<string, number>();
        fameParallel = within(probeArtistFame(bridge, initialDoubts, signal, fame), 2500, signal).then(() => {
          log.fameChecked = fame!.size;
        });
      }
      await Promise.all([within(Promise.race([identifying, waitUntilEnough(enough)]), 3500, signal), fameParallel]);
      check(signal);
      // Artistas que MusicBrainz ubica en una ciudad sin país («Santiago»): se averigua de qué país es.
      const cityOnly = new Map<string, ArtistIdentity[]>();
      for (const t of allGroups().flat()) {
        const v = verdict(t);
        if (v === 'ok' || v === 'pending') continue;
        const key = identityKey(t.artist);
        const list = identities.get(key);
        if (list?.some((a) => !a.countryCode && a.areaId)) cityOnly.set(key, list);
      }
      if (cityOnly.size) {
        progress('Ubicando las ciudades de origen…');
        await within(resolveAreaCountries(bridge, [...cityOnly.values()], { signal, max: 2 }), 1500, signal);
        emit();
        check(signal);
      }
    }

    // ── 2c) Faltan canciones: más fuentes antes de rendirse ──
    // Los filtros (país, época, popularidad) suelen dejar fuera la mayoría de lo que trae una
    // búsqueda general. Si no alcanza: el resto de las listas abiertas, otras listas, radios
    // de lo ya elegido y las demás búsquedas que se pensaron.
    if (finalize(true).length < count && !signal.aborted) {
      progress('Faltan canciones: buscando en más fuentes…');
      for (const rest of leftovers.splice(0)) push(rest);
      if (finalize(true).length < count) {
        const jobs: Array<Promise<void>> = [];
        const main = targets[0];
        if (main) {
          const extra: Partial<Track> = { countryHint: main.countryCode, style: main.label, origin: 'ytm-search' };
          // Con poca fama pedida, listas de rarezas; si no, otra lista de lo mismo.
          const variants = wide ? [`${main.query} underground`, `${main.query} joyas ocultas`] : [main.query, `${main.query} playlist`];
          for (const q of variants) jobs.push(playlistJob(q, extra, perTarget));
        }
        // Las búsquedas de la interpretación que no se usaron.
        const planned = new Set(log.queries.map(normalize));
        for (const q of (interp?.queries ?? []).filter((q) => !planned.has(normalize(q))).slice(0, 2)) {
          jobs.push(searchJob(q, { countryHint: main?.countryCode, style: main?.label, origin: 'ytm-search' }, perTarget + 10));
        }
        // Radios de lo que ya pasó los filtros: canciones parecidas, a menudo de la misma escena.
        const seeds = finalize(true).filter((t) => t.videoId && (!strict.length || verdict(t) === 'ok')).slice(0, 3);
        for (const seed of seeds) {
          jobs.push(safely('radio', async () => {
            const related = await bridge.ytm.radio(seed.videoId!, 40);
            check(signal);
            push(annotate(related.filter((t) => t.id !== seed.id), {
              countryHint: seed.countryCode ?? seed.countryHint,
              style: seed.style,
              origin: 'ytm-radio',
              note: `Parecida a «${seed.title}» de ${seed.artist}`,
            }));
          }));
        }
        await within(Promise.all(jobs), 4000, signal);
        check(signal);
        if (needsIdentity) {
          flushIdentities();
          const margin = criteria.popularity === 'any' ? count : count * 2;
          const enough = () => merged((t) => !strict.length || verdict(t) === 'ok').length >= margin;
          await within(Promise.race([identifying, waitUntilEnough(enough)]), 2500, signal);
          check(signal);
        }
      }
      emit();
    }

    // ── 3) Popularidad: comprueba a los artistas restantes de los que no hay reproducciones ──
    const remainingDoubts = collectFameDoubts();
    if (remainingDoubts.length) {
      progress(`Comprobando qué tan conocidos son ${remainingDoubts.length} artistas…`);
      fame ??= new Map<string, number>();
      await within(probeArtistFame(bridge, remainingDoubts, signal, fame), 2500, signal);
      log.fameChecked = fame.size;
    }
  } catch (error) {
    clearTimeout(fastFallbackTimer);
    clearTimeout(flushTimer);
    work.abort();
    if (error instanceof Cancelled) return { tracks: finalize(), log };
    throw error;
  }

  // ── 4) Quién es cada artista: prehidrata caché local sin bloquear; el resto corre en segundo plano (enrich.ts) ──
  if (!signal.aborted && !needsIdentity) {
    const shown = finalize(true);
    const cached = knownIdentities(shown.map((t) => t.artist));
    for (const [k, v] of cached) if (!identities.has(k)) identities.set(k, v);
  }

  clearTimeout(fastFallbackTimer);
  clearTimeout(flushTimer);
  work.abort();
  let tracks = finalize(true);
  // MusicBrainz no respondió (o no a tiempo) y casi nada quedó comprobado: mejor algo avisado que
  // nada. Entra solo lo que nadie contradice (país distinto, otra época, canales) y va al final.
  const unanswered = (t: Track) => {
    const found = identities.get(identityKey(t.artist));
    return found === undefined || found === null;
  };
  // Faltan canciones y hay candidatas que nadie pudo comprobar (MusicBrainz caído, lento o sin
  // consultar, como las pistas sin año cuando se piden años exactos): completar, avisando.
  if (needsIdentity && tracks.length < count && !ctx.signal?.aborted) {
    const shown = new Set(tracks.map((t) => t.id));
    // Emergentes: lo que ya tiene millones de reproducciones no lo es, se sepa o no quién es.
    const established = (t: Track) => Boolean(rules.emerging) && Math.max(t.views ?? 0, fame?.get(artistKeyOf(t.artist)) ?? 0) > 1_000_000;
    const rescue = allGroups().flat().filter((t) =>
      !shown.has(t.id) && unanswered(t) && releaseFits(t, rules.released, true) && !avoids(t, avoid) && !established(t) &&
      !(strict.length && t.countryCode && !strict.includes(t.countryCode)) && !looksLikeChannel(t.artist, strict));
    const extra = applyPopularity(mergeResults([rescue], count * 2, perArtist), criteria.popularity, count - tracks.length, fame).kept
      .slice(0, count - tracks.length)
      .map((t) => ({ ...t, countryCode: strict.length ? undefined : t.countryCode }));
    log.unchecked = extra.length;
    tracks = [...tracks, ...extra];
  }
  log.spotify = tracks.filter((t) => t.spotifyUri).length;
  log.estimated = tracks.filter((t) => t.estimatedYear).length;
  if (strict.length) {
    const artists = new Map<string, string>();
    for (const t of allGroups().flat()) {
      if (verdict(t) !== 'other') continue;
      const key = identityKey(t.artist);
      if (artists.has(key)) continue;
      const where = chooseIdentity(identities.get(key))?.identity.countryCode;
      artists.set(key, `${t.artist.split(',')[0].trim()}${where ? ` (${countryByCode(where)?.name ?? where})` : ''}`);
    }
    log.droppedOtherCountry = artists.size;
    log.droppedExamples = [...artists.values()].slice(0, 4);
    log.droppedUnsure = new Set(allGroups().flat().filter((t) => verdict(t) === 'skip').map((t) => identityKey(t.artist))).size;
    log.verified = tracks.filter((t) => strict.includes(t.countryCode ?? '')).length;
    log.unverified = tracks.length - log.verified;
  }
  log.selection = summarizeSelection(
    tracks.map((t) => chooseIdentity(identities.get(identityKey(t.artist)), strict.length ? strict : t.countryHint ? [t.countryHint] : [])),
    strict,
  );
  if (!tracks.length && errors.length && !allGroups().flat().length) throw errors[0];
  return { tracks, log };
}

/** «Ciudades: Santiago (6), Concepción (2). Estilos: rock (5)… Bandas formadas entre 1969 y 2015.» */
export function summarizeSelection(chosen: Array<{ identity: ArtistIdentity; certain: boolean; ambiguous?: boolean } | undefined>, strict: string[] = []): string {
  const known = chosen.filter((c): c is NonNullable<typeof c> => Boolean(c) && !c!.ambiguous);
  if (known.length < 3) return '';
  const top = (counts: Map<string, number>, n: number) =>
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([name, k]) => (k > 1 ? `${name} (${k})` : name))
      .join(', ');
  const countries = new Map<string, number>();
  const cities = new Map<string, number>();
  const styles = new Map<string, number>();
  const years: number[] = [];
  for (const { identity, certain } of known) {
    const country = certain ? countryByCode(identity.countryCode)?.name : undefined;
    if (country) countries.set(country, (countries.get(country) ?? 0) + 1);
    if (identity.area && identity.area !== country && !countryByCode(identity.countryCode ?? '')?.name.includes(identity.area)) {
      cities.set(identity.area, (cities.get(identity.area) ?? 0) + 1);
    }
    const genre = genresOf(identity)[0];
    if (genre) styles.set(genre, (styles.get(genre) ?? 0) + 1);
    const begin = Number(identity.begin?.slice(0, 4));
    if (begin && (identity.type ?? '').toLowerCase() === 'group') years.push(begin);
  }
  const parts: string[] = [];
  const total = chosen.length;
  if (strict.length) {
    const where = strict.map((c) => countryByCode(c)?.name ?? c).join(' y ');
    const sure = known.filter((c) => c.certain && strict.includes(c.identity.countryCode ?? '')).length;
    parts.push(`${sure} de ${total} artistas tienen su origen en ${where} comprobado en MusicBrainz.`);
  } else if (countries.size) {
    parts.push(`Países: ${top(countries, 5)}.`);
  }
  if (cities.size) parts.push(`${cities.size === 1 ? 'Ciudad' : 'Ciudades'}: ${top(cities, 5)}.`);
  if (styles.size) parts.push(`Estilos: ${top(styles, 4)}.`);
  if (years.length >= 2) {
    const min = Math.min(...years);
    const max = Math.max(...years);
    parts.push(min === max ? `Bandas formadas en ${min}.` : `Bandas formadas entre ${min} y ${max}.`);
  }
  return parts.join(' ');
}

/** Explica, sin IA, cómo se armó la selección. */
export function describeMethod(c: Criteria, log: DiscoveryLog): string {
  const parts: string[] = [];
  if (log.period) parts.push(`Busqué publicaciones de ${log.period}.`);
  if (log.estimated) parts.push('Los años con «?» son estimaciones de la IA.');
  if (log.emergingFrom) parts.push(`Para artistas emergentes consideré proyectos iniciados desde ${log.emergingFrom}.`);
  if (log.spotify) parts.push(`Encontré ${log.spotify} de estas grabaciones en Spotify.`);
  if (log.spotifyProblem) parts.push(`No pude usar Spotify en esta búsqueda (${log.spotifyProblem.replace(/[.\s]+$/, '')}).`);
  if (log.strict.length) {
    const where = log.strict.map((code) => countryByCode(code)?.name ?? code).join(' y ');
    parts.push(
      [
        `Comprobé en MusicBrainz el país de cada artista: ${log.verified} ${log.verified === 1 ? 'canción es' : 'canciones son'} de artistas de ${where}.`,
        log.droppedOtherCountry
          ? `Descarté ${log.droppedOtherCountry} ${log.droppedOtherCountry === 1 ? 'artista' : 'artistas'} de otros países${log.droppedExamples.length ? ` (${log.droppedExamples.join(', ')})` : ''}.`
          : '',
        log.droppedUnsure
          ? `También dejé fuera ${log.droppedUnsure} ${log.droppedUnsure === 1 ? 'canal o vídeo' : 'canales o vídeos'} sin un artista que se pudiera comprobar.`
          : '',
        log.unverified ? `${log.unverified} ${log.unverified === 1 ? 'quedó' : 'quedaron'} sin verificar porque MusicBrainz no los conoce: van al final, con el país marcado con «?».` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  if (log.unchecked) parts.push(`Para completar, ${log.unchecked} ${log.unchecked === 1 ? 'canción va' : 'canciones van'} al final sin comprobar su país ni su época (MusicBrainz no respondió a tiempo o no tiene sus datos).`);
  if (log.aiVerified) parts.push(`Tu IA propuso ${log.aiPicks} canciones y comprobé que ${log.aiVerified} existen en el catálogo.`);
  if (log.queries.length) parts.push(`Busqué ${log.queries.slice(0, 3).map((q) => `«${q}»`).join(', ')} en YouTube Music.`);
  if (log.playlists.length) parts.push(`Tomé canciones de ${log.playlists.length === 1 ? 'una lista armada' : 'listas armadas'} por personas (${log.playlists.slice(0, 2).map((p) => `«${p}»`).join(', ')}).`);
  if (log.atlas.length) parts.push(`Consulté MusicBrainz, un atlas abierto de artistas, para encontrar músicos reales${log.atlas[0] ? ` de ${log.atlas.filter(Boolean).slice(0, 2).join(' y ')}` : ''}${c.decade ? ` activos en los años ${c.decade.slice(2)}` : ''}.`);
  const pop = popularityInfo(c.popularity);
  if (c.popularity !== 'any') parts.push(`Me quedé con lo que suena a «${pop.label.toLowerCase()}» (${pop.hint.toLowerCase()} en YouTube)${log.droppedByPopularity ? ` y dejé fuera ${log.droppedByPopularity} demasiado ${c.popularity === 'known' ? 'poco conocidas' : 'conocidas'}` : ''}.`);
  if (log.fameChecked) parts.push(`Para ${log.fameChecked} artistas sin datos, miré cuántas reproducciones tiene su vídeo más visto.`);
  if (log.droppedByAvoid) parts.push(`Quité ${log.droppedByAvoid} cuyo título nombraba lo que no querías.`);
  if (log.droppedKnown) parts.push(`Dejé fuera ${log.droppedKnown} de artistas que ya están en tu historial, favoritas o listas.`);
  parts.push('Descarté mezclas largas, karaokes, tutoriales y música de fondo genérica.');
  return parts.join(' ');
}
