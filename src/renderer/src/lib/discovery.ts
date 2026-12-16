import type { AtlasBridge } from '@shared/bridge';
import type { AccountsState, AiPick, ArtistIdentity, MusicBrainzArtist, Popularity, Track } from '@shared/types';
import type { PicksMeta } from '@shared/aiTasks';
import { normalize, overlap, shuffle, trackKey } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import type { Interpretation } from './interpret';
import { chooseIdentity, describeArtist, genresOf, identifyArtists, identityKey, resolveAreaCountries } from './identity';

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

/** Artista principal normalizado (la clave con la que se compara la fama). */
export function artistKeyOf(artist: string): string {
  return normalize(artist.split(',')[0] ?? artist);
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
 * Busca en YouTube Music la canción exacta (artista + título). El artista tiene que coincidir:
 * un tema con el mismo nombre de otra persona no sirve.
 */
export async function resolveOnYouTube(
  bridge: AtlasBridge,
  artist: string,
  title: string,
  exclude?: ReadonlySet<string>,
): Promise<Track | null> {
  const results = (await bridge.ytm.search(`${artist} ${title}`, { limit: 8 }))
    .filter(isSingleTrack)
    .filter((r) => !exclude?.has(r.videoId ?? ''));
  const scored = results
    .map((r) => {
      const titleScore = overlap(title, r.title);
      // En vídeos el artista suele ir en el título («Artista - Tema»).
      const artistScore = Math.max(overlap(artist, r.artist), overlap(artist, r.title));
      return { r, titleScore, artistScore, score: titleScore * 0.5 + artistScore * 0.4 + (r.kind === 'song' ? 0.1 : 0) };
    })
    .filter((x) => x.artistScore >= 0.6 && x.titleScore >= 0.5)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.r ?? null;
}

/** Canción representativa de un artista de MusicBrainz en YouTube Music. */
async function trackForArtist(bridge: AtlasBridge, artist: MusicBrainzArtist): Promise<Track | null> {
  const results = (await bridge.ytm.search(artist.name, { limit: 8 })).filter(isSingleTrack);
  const key = normalize(artist.name);
  return (
    results.find((r) => normalize(r.artist) === key) ??
    results.find((r) => overlap(artist.name, r.artist) >= 0.67) ??
    results.find((r) => overlap(artist.name, `${r.artist} ${r.title}`) >= 0.99) ??
    null
  );
}

/**
 * Qué tan conocido es cada artista: las canciones del catálogo no traen reproducciones,
 * así que se mira su vídeo más visto en YouTube (una búsqueda por artista).
 */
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

export async function probeArtistFame(bridge: AtlasBridge, artists: string[], signal?: AbortSignal): Promise<Map<string, number>> {
  const fame = new Map<string, number>();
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
      const key = normalize(name);
      const theirs = found.filter((r) => r.views !== undefined && (overlap(name, r.artist) >= 0.67 || normalize(r.title).includes(key)));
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
  const decade = c.decade ? ` ${c.decade}s` : '';
  const scenes = c.countryCode ? (SCENES[c.countryCode] ?? []) : [];

  // «chile», «música de Chile»: solo un país, sin estilo ni ánimo → sus escenas, como en el mapa.
  const placeOnly =
    !country && interp && interp.places.length === 1 && !interp.tags.length && !interp.instruments.length && !interp.activity && !interp.mood && !interp.avoid.length;
  if (c.text.trim() && interp && placeOnly) return planTargets({ ...c, text: '', countryCode: interp.places[0], decade: c.decade || interp.decade || '' }, null, random);

  if (c.text.trim() && interp) {
    const queries = interp.queries.length ? interp.queries : [c.text.trim()];
    const where = country && !interp.countries.includes(country.code) ? ` ${country.name}` : '';
    const code = country?.code ?? interp.countries[0];
    return queries.slice(0, 3).map((q, i) => ({
      query: `${q}${where}${decade}`.trim(),
      countryCode: code,
      tags: i === 0 ? interp.tags.slice(0, 2) : [],
      label: interp.chips[0],
    }));
  }

  if (country) {
    const chosen: Scene[] = c.scene ? scenes.filter((s) => s.label === c.scene) : shuffle(scenes, random).slice(0, 3);
    if (chosen.length === 0) return [{ query: `música de ${country.name}${decade}`, countryCode: country.code, tags: [], label: country.name }];
    return chosen.map((scene) => ({ query: `${scene.query}${decade}`, countryCode: country.code, tags: scene.tags, label: scene.label }));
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Espera una tarea como mucho `ms` (lo que no llegue a tiempo se ignora). */
const within = (task: Promise<unknown>, ms: number) => Promise.race([task.catch(() => undefined), sleep(ms)]);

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
  const { bridge, signal } = ctx;
  const count = Math.max(5, Math.min(criteria.count || 20, 60));
  // Escritorio (con tu sesión) y web (vía su servidor) pueden buscar en YouTube Music.
  const desktop = bridge.platform === 'desktop' || bridge.platform === 'web';
  const interp = ctx.interpretation ?? null;
  const log: DiscoveryLog = {
    queries: [],
    playlists: [],
    atlas: [],
    aiPicks: 0,
    aiVerified: 0,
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
    selection: '',
  };
  // País pedido (en el mapa o con nombre en la frase): solo entran artistas de allí, comprobados.
  const strict = criteria.countryCode ? [criteria.countryCode] : (interp?.places ?? []);
  log.strict = strict;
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
  const progress = (m: string) => ctx.onProgress?.(m);
  const perArtist = count <= 12 ? 1 : 2;
  /** Mientras la IA escribe, solo se muestran sus canciones (lo demás completa al final). */
  let aiRunning = Boolean(ctx.ai);
  const aiTier = (): Track[] => aiSlots.filter((t): t is Track => t !== null && t !== undefined);

  /** skip = no se sabe quién es y no hay cómo comprobarlo (canal, recopilación o vídeo subido por alguien). */
  type Verdict = 'ok' | 'other' | 'unknown' | 'pending' | 'skip';
  /** ¿Es del país pedido? Sin país pedido, todo vale. */
  const verdict = (t: Track): Verdict => {
    if (!strict.length) return 'ok';
    if (t.origin === 'musicbrainz') return t.countryCode && strict.includes(t.countryCode) ? 'ok' : 'other';
    const aiSays = t.origin === 'ai' && t.countryCode && strict.includes(t.countryCode);
    const found = identities.get(identityKey(t.artist));
    // Tu IA dijo que es de allí: entra ya; si MusicBrainz luego dice otra cosa, sale.
    if (found === undefined) return aiSays ? 'ok' : 'pending';
    const chosen = chooseIdentity(found, strict);
    if (chosen?.identity.countryCode && strict.includes(chosen.identity.countryCode)) return 'ok';
    if (found?.some((a) => a.countryCode)) return 'other';
    // MusicBrainz no lo conoce: si tu IA lo propuso como de ese país, se le cree (la IA sí lo conoce).
    if (aiSays) return 'ok';
    // Canales con nombre de género o de país («Nueva canción chilena», «Chile Music»): no son artistas.
    if (looksLikeChannel(t.artist, strict)) return 'skip';
    // En los vídeos subidos por cualquiera, el «artista» suele ser el canal o el título al revés.
    if (t.kind === 'video') return 'skip';
    return 'unknown';
  };
  /** Añade quién es el artista (ciudad, estilo, época) y su país comprobado. */
  const describe = (t: Track): Track => {
    const found = identities.get(identityKey(t.artist));
    const chosen = chooseIdentity(found, strict.length ? strict : t.countryHint ? [t.countryHint] : []);
    if (!chosen) return t;
    const about = (chosen.ambiguous ? undefined : describeArtist(chosen.identity)) ?? t.about;
    const countryCode = chosen.certain ? chosen.identity.countryCode ?? t.countryCode : t.countryCode;
    return { ...t, about, countryCode };
  };
  const allGroups = () => [aiTier(), ...front, ...groups];
  /** La IA primero, en su orden; después lo que sugirió buscar; al final las búsquedas propias. */
  const tiers = (): Track[][][] => (aiRunning ? [[aiTier()]] : [[aiTier()], front, groups]);
  const merged = (keep: (t: Track) => boolean): Track[] =>
    mergeResults([tiers().flatMap((tier) => mergeResults(tier.map((g) => g.filter(keep)), count * 3, perArtist))], count * 3, perArtist);

  /** Candidatas antes de filtrar por popularidad; en búsqueda estricta, las verificadas primero. */
  const candidates = (final = false): { pool: Track[]; unknown: Set<string> } => {
    if (!strict.length) return { pool: merged(() => true), unknown: new Set() };
    const ok = merged((t) => verdict(t) === 'ok');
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
    const fromAi = clean.filter((t) => aiIds.has(t.id));
    const aiKept = fromAi.filter((t) => aiFits(t, criteria.popularity));
    const rest = clean.filter((t) => !aiIds.has(t.id));
    const { kept, dropped } = applyPopularity(rest, criteria.popularity, Math.max(0, count - aiKept.length), fame);
    log.droppedByPopularity = dropped + fromAi.length - aiKept.length;
    let out = [...aiKept, ...kept];
    if (unknown.size) {
      const sure = out.filter((t) => !unknown.has(t.id));
      const maybe = out.filter((t) => unknown.has(t.id)).slice(0, Math.max(0, Math.min(Math.floor(count / 4), count - sure.length)));
      out = [...sure, ...maybe];
      log.unverified = maybe.length;
    }
    return out.slice(0, count).map(describe);
  };
  const emit = () => ctx.onPartial?.(finalize());

  /** En búsqueda estricta, cada artista nuevo se comprueba en MusicBrainz (por lotes). */
  const queued = new Set<string>();
  let identifying: Promise<unknown> = Promise.resolve();
  const MAX_IDENTIFY = 90;
  const requestIdentity = (tracks: Track[]) => {
    const names: string[] = [];
    for (const t of tracks) {
      if (t.origin === 'musicbrainz' || queued.size >= MAX_IDENTIFY) continue;
      const key = identityKey(t.artist);
      if (!key || queued.has(key)) continue;
      queued.add(key);
      names.push(t.artist);
    }
    if (!names.length) return;
    identifying = identifying
      .then(() =>
        identifyArtists(bridge, names, {
          signal,
          onChunk: (found) => {
            for (const [k, v] of found) identities.set(k, v);
            emit();
          },
        }),
      )
      .catch(() => undefined);
  };

  const push = (incoming: Track[], priority = false) => {
    const tracks = ctx.exclude ? incoming.filter((t) => !ctx.exclude!(t)) : incoming;
    log.droppedKnown += incoming.length - tracks.length;
    if (!tracks.length) return;
    (priority ? front : groups).push(tracks);
    // Mientras la IA escribe, MusicBrainz se reserva para sus canciones.
    if (strict.length && !aiRunning) requestIdentity(tracks);
    emit();
  };
  const safely = async (label: string, job: () => Promise<void>) => {
    try {
      check(signal);
      await job();
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      errors.push(error);
      console.warn(`[explorar] ${label}`, error);
    }
  };

  const wide = criteria.popularity === 'hidden' || criteria.popularity === 'cult';
  const targets = planTargets(criteria, interp, random);
  const perTarget = Math.ceil((count * (wide ? 2.4 : 1.6)) / Math.max(1, targets.length));

  const searchJob = (query: string, extra: Partial<Track>, limit: number, priority = false) =>
    safely('ytm', async () => {
      if (!desktop) return;
      log.queries.push(query);
      if (!aiRunning) progress(`Buscando «${query}» en YouTube Music…`);
      const found = (await bridge.ytm.search(query, { limit })).filter(isSingleTrack);
      push(annotate(shuffle(found, random).slice(0, limit), { ...extra, note: extra.note ?? `Encontrada buscando «${query}»` }), priority);
    });

  const playlistJob = (query: string, extra: Partial<Track>, take: number) =>
    safely('listas', async () => {
      if (!desktop) return;
      const lists = await bridge.ytm.searchPlaylists(query, 4);
      const list = shuffle(lists.slice(0, 3), random)[0];
      if (!list) return;
      log.playlists.push(list.title);
      progress(`Escuchando la lista «${list.title}»…`);
      const tracks = (await bridge.ytm.playlistTracks(list.id, 80)).filter(isSingleTrack);
      push(annotate(shuffle(tracks, random).slice(0, take), { ...extra, note: `De la lista «${list.title}», armada por una persona`, origin: 'ytm-playlist' }));
    });

  const atlasJob = (target: Target, take: number) =>
    safely('atlas', async () => {
      const country = countryByCode(target.countryCode);
      if (!country && !target.tags.length) return;
      log.atlas.push([target.label, country?.name].filter(Boolean).join(' · '));
      progress(`Consultando el atlas abierto de artistas${country ? ` de ${country.name}` : ''}…`);
      const decade = Number(criteria.decade);
      const artists = await bridge.musicbrainz.artists({
        countryCode: target.countryCode,
        tags: target.tags.slice(0, 2),
        beginFrom: decade ? decade - 15 : undefined,
        beginTo: decade ? decade + 9 : undefined,
        limit: 60,
      });
      const usable = shuffle(artists.filter((a) => a.name.length < 60), random).slice(0, take);
      // Ya vienen verificados: quedan como identidad conocida (para describir y resumir).
      for (const a of usable) if (!identities.get(identityKey(a.name))?.length) identities.set(identityKey(a.name), [a]);
      if (!desktop) {
        push(usable.map((a) => ({
          id: `mb:${a.id}`,
          title: a.tags[0] ? `Escuchar (${a.tags[0]})` : 'Escuchar',
          artist: a.name,
          countryCode: a.countryCode ?? target.countryCode,
          style: target.label ?? a.tags[0],
          about: describeArtist({ ...a, countryCode: a.countryCode ?? target.countryCode }),
          note: [a.area, a.begin && `desde ${a.begin.slice(0, 4)}`].filter(Boolean).join(' · '),
          origin: 'musicbrainz' as const,
        })));
        return;
      }
      const resolved = await mapLimit(usable, 6, async (artist) => {
        const track = await trackForArtist(bridge, artist).catch(() => null);
        if (!track) return null;
        return {
          ...track,
          countryCode: artist.countryCode ?? target.countryCode,
          style: target.label ?? artist.tags[0],
          about: describeArtist({ ...artist, countryCode: artist.countryCode ?? target.countryCode }),
          note: [artist.area ?? country?.name, artist.begin && `activo desde ${artist.begin.slice(0, 4)}`, artist.tags.slice(0, 2).join(', ')].filter(Boolean).join(' · '),
          origin: 'musicbrainz' as const,
        } satisfies Track;
      }, signal);
      push(resolved.filter((t): t is NonNullable<typeof t> => t !== null));
    });

  /** Las demás fuentes: listas armadas por personas, el atlas abierto y tu Spotify. */
  let wideStarted = false;
  const wideSources = (): Array<Promise<void>> => {
    if (wideStarted) return [];
    wideStarted = true;
    const jobs: Array<Promise<void>> = [];
    targets.forEach((target, i) => {
      const extra: Partial<Track> = { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' };
      if (i === 0 || criteria.popularity !== 'known') jobs.push(playlistJob(target.query, extra, Math.max(4, Math.ceil(perTarget / 2))));
      if (target.countryCode || target.tags.length) jobs.push(atlasJob(target, Math.ceil(perTarget / 2) + (wide ? 3 : 1)));
    });
    if (ctx.accounts.spotify.connected && criteria.text.trim()) {
      jobs.push(
        safely('spotify', async () => {
          progress('Buscando en tu Spotify…');
          const q = targets[0]?.query ?? criteria.text;
          const found = await bridge.spotify.search(q, Math.min(40, count + 10));
          push(annotate(shuffle(found, random).slice(0, perTarget), { countryHint: targets[0]?.countryCode, note: `Encontrada en Spotify buscando «${q}»` }));
        }),
      );
    }
    return jobs;
  };

  try {
    // ── 1) Búsquedas rápidas por reglas (y, sin IA, todas las fuentes) ──
    const fast: Array<Promise<void>> = targets.map((target) =>
      searchJob(target.query, { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' }, perTarget + (wide ? 14 : 8)),
    );
    if (!ctx.ai) fast.push(...wideSources());

    // ── 2) Tu IA: cada canción se busca en YouTube Music en cuanto la escribe ──
    let aiJob: Promise<void> = Promise.resolve();
    if (ctx.ai) {
      progress('Tu IA está eligiendo las canciones…');
      const resolving: Array<Promise<void>> = [];
      let active = 0;
      const waiting: Array<() => void> = [];
      const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
        if (active >= 6) await new Promise<void>((resolve) => waiting.push(resolve));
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
              for (const q of meta.queries.slice(0, 2)) {
                aiQueries.push(searchJob(q, { countryHint: meta.countries[0], note: `Búsqueda sugerida por tu IA: «${q}»`, origin: 'ai' }, perTarget + 6, true));
              }
            },
            onPick: (pick) => {
              const index = log.aiPicks++;
              aiSlots[index] = null;
              if (signal?.aborted) return;
              resolving.push(
                slot(async () => {
                  const found = desktop ? await resolveOnYouTube(bridge, pick.artist, pick.title).catch(() => null) : null;
                  if (signal?.aborted || (!found && desktop)) return;
                  const base: Track = found ?? { id: trackKey(pick.artist, pick.title), title: pick.title, artist: pick.artist };
                  const track: Track = {
                    ...base,
                    countryCode: pick.countryCode ?? base.countryCode,
                    year: pick.year ?? base.year,
                    note: pick.why,
                    origin: 'ai' as const,
                  };
                  if (ctx.exclude?.(track)) {
                    log.droppedKnown++;
                    return;
                  }
                  aiSlots[index] = track;
                  aiIds.add(track.id);
                  log.aiVerified++;
                  if (strict.length) requestIdentity([track]);
                  progress(`Tu IA va eligiendo: ${log.aiVerified} canciones encontradas…`);
                  emit();
                }),
              );
            },
          });
        } catch (error) {
          errors.push(error);
        }
        await Promise.all(resolving);
        aiRunning = false;
        check(signal);
        // ¿Faltan canciones (o la IA falló)? Ahora sí, el resto de fuentes.
        const need = count - finalize().length;
        if (need > 0) {
          progress('Completando la selección…');
          if (strict.length) requestIdentity(allGroups().flat());
          await Promise.all([...aiQueries, ...(need > count / 3 || !log.aiVerified ? wideSources() : [])]);
        } else {
          await within(Promise.all(aiQueries), 1500);
        }
        emit();
      })();
    }

    await Promise.all([...fast, aiJob]);
    aiRunning = false;

    // ── 2b) País: termina de comprobar los artistas pendientes (con tiempo máximo) ──
    if (strict.length) {
      const pending = queued.size - [...queued].filter((k) => identities.has(k)).length;
      if (pending > 0) progress(`Comprobando el país de ${pending} artistas en MusicBrainz…`);
      await within(identifying, ctx.ai ? 5000 : 12_000);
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
        const fixed = await resolveAreaCountries(bridge, [...cityOnly.values()], { signal, max: 6 });
        if (fixed) emit();
        check(signal);
      }
    }

    // ── 3) Popularidad: comprueba a los artistas de los que no hay reproducciones ──
    // Solo hace falta para lo que no eligió tu IA (ella ya eligió por popularidad).
    const missing = count - finalize(true).filter((t) => aiIds.has(t.id)).length;
    if (desktop && criteria.popularity !== 'any' && missing > 0) {
      const pool = candidates(true).pool.filter((t) => !avoids(t, avoid) && !aiIds.has(t.id));
      const seen = new Map<string, number>();
      for (const t of pool) if (t.views !== undefined) seen.set(artistKeyOf(t.artist), Math.max(seen.get(artistKeyOf(t.artist)) ?? 0, t.views));
      const limit = artistLimit(criteria.popularity);
      const doubts = new Map<string, string>();
      for (const t of pool) {
        const key = artistKeyOf(t.artist);
        const max = seen.get(key);
        // En «conocida» basta con saber de quién no hay datos; en los demás, de todos los que aún parecen pequeños.
        const doubt = criteria.popularity === 'known' ? max === undefined : max === undefined || max <= limit;
        if (doubt && !doubts.has(key)) doubts.set(key, (t.artist.split(',')[0] ?? t.artist).trim());
      }
      if (doubts.size) {
        const names = [...doubts.values()].slice(0, Math.min(36, missing * 2 + 4));
        progress(`Comprobando qué tan conocidos son ${names.length} artistas…`);
        const probing = probeArtistFame(bridge, names, signal).then((found) => {
          fame = found;
          log.fameChecked = found.size;
        });
        await within(probing, 7000);
      }
    }
  } catch (error) {
    if (error instanceof Cancelled) return { tracks: finalize(), log };
    throw error;
  }

  // ── 4) Quién es cada artista: ciudad, estilo y época (y su país, si no se pidió uno) ──
  if (!signal?.aborted) {
    const shown = finalize(true);
    const unknownArtists = shown.filter((t) => t.origin !== 'musicbrainz' && !identities.has(identityKey(t.artist)));
    if (unknownArtists.length) {
      progress('Buscando quién es cada artista…');
      await within(
        identifyArtists(bridge, unknownArtists.map((t) => t.artist), {
          signal,
          onChunk: (found) => {
            for (const [k, v] of found) identities.set(k, v);
          },
        }),
        4000,
      );
    }
  }

  const tracks = finalize(true);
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
    log.verified = tracks.filter((t) => verdict(t) === 'ok').length;
  }
  log.selection = summarizeSelection(
    tracks.map((t) => chooseIdentity(identities.get(identityKey(t.artist)), strict.length ? strict : t.countryHint ? [t.countryHint] : [])),
    strict,
  );
  if (tracks.length === 0 && errors.length) throw errors[0];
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
  if (log.aiVerified) parts.push(`Tu IA propuso ${log.aiPicks} canciones y comprobé que ${log.aiVerified} existen en YouTube Music.`);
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
