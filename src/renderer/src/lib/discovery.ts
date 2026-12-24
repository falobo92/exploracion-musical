import { cityName } from '@shared/cities';
import type { AtlasBridge } from '@shared/bridge';
import type { CrateDisc } from '@shared/crates';
import type { AccountsState, AiPick, ArtistIdentity, Audience, ArtistLookup, MusicBrainzArtist, MusicBrainzRecording, Popularity, Track } from '@shared/types';
import type { PicksMeta } from '@shared/aiTasks';
import { normalize, overlap, shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import { interpret, namesCountry, type Interpretation } from './interpret';
import { describeCodes, describeFilter, ofPlace, placeScope, samplePlaces, type PlaceFilter, type PlaceScope } from './placeFilter';
import { bestRecording, leadArtist, sameArtist, songKey, spotifyTrackQuery, titleKey, twinRecording } from '@shared/trackMatch';
import { inRegion, regionById } from '@shared/regions';
import { yearLabel } from '@shared/searchIntent';
import { plausibleTags } from '@shared/genreEra';
import { genreId } from '@shared/genreTree';
import { IDENTIFY_BATCH, artistLookupKey } from '@shared/musicbrainz';
import { decodeBridgeError } from '@shared/bridge';
import { isExcluded, asksForCovers, avoids, excludesSound, isSingleTrack, isUsefulList, listFitsExclusion, looksLikeChannel, type SongRules } from './quality';
import { rankTracks } from './ranking';
import type { LeftOut, WhyOut } from './leftOut';
import { ageOf, alreadyOut, leadName, pastOf } from './past';
import { genreFit, genreStrength, matchesGenre, relevance, releaseFits } from './relevance';
import { crateArtists } from './crates';
import { discCountry, styleProof, type CrateProof } from './crateProof';
import { bringsSong, indieArtists, indieCovers, indieSong } from './indie';
import { sceneIntent } from './sceneIntent';
import { artistReferences, chooseIdentity, chooseTrackIdentity as chooseCatalogTrackIdentity, describeArtist, genresOf, identifyArtists, identityKey, identitySource, identityUrl, knownIdentities, resolveAreaCountries } from './identity';

/**
 * Motor de exploración sin claves.
 *
 * Una exploración nace de una frase («rock con zampoñas»), de un lugar del mapa o del azar.
 * Fuentes, de la más rápida a la más lenta:
 *  1. YouTube Music (con tu sesión): búsquedas y listas armadas por personas.
 *  2. El catálogo de artistas que trae la app (Wikidata), al instante; MusicBrainz y Wikidata en vivo
 *     lo completan. Artistas reales del país/estilo/época → su canción en YouTube Music.
 *  3. Bandcamp: lo que publican por su cuenta las bandas nuevas o ignoradas por los catálogos.
 *     Discogs (solo escritorio, en este equipo): discos de cualquier época, con sus canciones.
 *  4. Tu IA (si conectaste Claude, ChatGPT, Gemini u Ollama): canciones concretas, que se buscan
 *     en YouTube Music una a una mientras la IA las escribe. Con IA, sus canciones van primero y
 *     lo demás solo completa.
 * Al final se filtra por popularidad: las reproducciones de la canción y el público del artista
 * (oyentes al mes o suscriptores) que informa YouTube Music.
 */

export interface Criteria {
  /** Frase libre: «música para hacer aseo», «rock sin guitarras»… */
  text: string;
  /** Lugar elegido (ISO alfa-2). */
  countryCode: string;
  /** Varios países, continentes o «todos menos…». Si está, `countryCode` va vacío. */
  area?: PlaceFilter;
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
  popularity: 'any',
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
  return Boolean(c.text.trim() || c.countryCode || c.area || c.scene || c.decade);
}

/** Título corto de una exploración, para listas guardadas y el historial. */
export function describeCriteria(c: Criteria): string {
  const parts: string[] = [];
  if (c.text.trim()) parts.push(c.text.trim());
  const country = countryByCode(c.countryCode);
  if (c.scene && country) parts.push(`${c.scene}, ${country.name}`);
  else if (country) parts.push(country.name);
  else if (c.area) parts.push(describeFilter(c.area));
  if (c.decade) parts.push(`años ${c.decade.slice(2)}`);
  return parts.join(', ') || 'Sorpresa del mundo';
}

/* ───────────────────────── Popularidad ───────────────────────── */

/** Máximo de reproducciones que puede tener un artista para entrar en cada nivel. */
export function artistLimit(popularity: Popularity): number {
  return popularity === 'hidden' ? 800_000 : popularity === 'cult' ? 25_000_000 : Infinity;
}

/** Artista principal normalizado (la clave con la que se compara la fama; la misma que la de identidad). */
export function artistKeyOf(artist: string): string {
  return artistLookupKey(artist);
}

/** Aplica un cambio: elegir un país (o quitarlo) reemplaza la selección de varios, y al revés. */
export function mergeCriteria(base: Criteria, patch: Partial<Criteria> | undefined): Criteria {
  const next = { ...base, ...patch };
  if (patch && 'area' in patch && patch.area) return { ...next, countryCode: '', scene: '' };
  if (patch && 'countryCode' in patch && !('area' in patch)) delete next.area;
  return next;
}

/**
 * Un nombre escrito («Mauricio Redolés», «Georgia on my mind») manda: el país, la escena o la década
 * que quedaron marcados en el mapa no lo filtran.
 */
export function scopeCriteria(c: Criteria, interp: Interpretation | null): Criteria {
  if (interp?.free && !interp.area && (c.countryCode || c.area || c.scene || c.decade)) return { ...c, countryCode: '', scene: '', decade: '', area: undefined };
  // «Rock africano» con un país marcado antes en el mapa: manda la frase.
  return interp?.area && (c.countryCode || c.scene) ? { ...c, countryCode: '', scene: '' } : c;
}

/**
 * El público del artista llevado a la escala de reproducciones de los niveles. Quien reúne 40 mil oyentes
 * al mes ronda las 800 mil reproducciones en lo más escuchado; YouTube Music muestra unas cuatro veces
 * más oyentes que suscriptores (Los Bunkers: 3,1 M y 790 mil; Candelabro: 70 mil y 18 mil).
 */
export const audienceViews = (a: Audience): number => (a.kind === 'monthly' ? a.count : a.count * 4) * 20;

function artistViews(tracks: Track[], fame?: Map<string, number>): Map<string, number> {
  const max = new Map([...(fame ?? [])].filter(([, views]) => views >= 0));
  for (const t of tracks) {
    const known = Math.max(t.views ?? -1, t.audience ? audienceViews(t.audience) : -1);
    if (known < 0) continue;
    const key = artistKeyOf(t.artist);
    max.set(key, Math.max(max.get(key) ?? known, known));
  }
  return max;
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
  const artistMax = artistViews(tracks, fame);
  const limit = artistLimit(popularity);
  const kept: Track[] = [];
  const unchecked: Track[] = [];
  for (const t of tracks) {
    const max = artistMax.get(artistKeyOf(t.artist));
    if (max !== undefined && max > limit) continue;
    if (t.views === undefined && max === undefined) {
      unchecked.push({ ...t, popularityUnchecked: true });
      continue;
    }
    // Con visitas de la pista se usa su rango; sin ellas, el máximo conocido del artista.
    const fits = t.views !== undefined ? aiFits(t, popularity) : max !== undefined && max >= (range.min ?? 0) && max <= limit;
    if (fits) kept.push(t.popularityUnchecked ? { ...t, popularityUnchecked: undefined } : t);
  }
  const filled = [...kept, ...unchecked.slice(0, Math.max(0, want - kept.length))];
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
  rules: SongRules = {},
  /** Lo que dura, si se sabe: reconoce la misma grabación con el artista escrito de otra forma. */
  seconds?: number,
): Promise<Track | null> {
  const seen: Track[] = [];
  const look = async (query: string, kind: 'song' | 'video') => {
    const tracks = (await bridge.ytm.search(query, { limit: 12, kinds: [kind] })).filter((t) => isSingleTrack(t, rules) && !exclude?.has(t.videoId ?? ''));
    seen.push(...tracks);
    return bestRecording(tracks, artist, title);
  };
  // Primero el catálogo; los vídeos, solo si no está. Pedir siempre los dos doblaba las consultas a YouTube.
  for (const kind of ['song', 'video'] as const) {
    const best = await look(`${artist} ${title}`, kind);
    if (best) return best;
  }
  // Con varios artistas o un paréntesis en el título, la frase entera a veces no trae la canción: se pide con lo esencial.
  const short = `${artist.split(/,| & | y | feat\.? /i)[0]} ${songKey(title)}`;
  const best = normalize(short) === normalize(`${artist} ${title}`) ? null : await look(short, 'song');
  // Al final y no antes: con su nombre no está en ninguna parte, quizá sí con el nombre escrito de otra forma.
  return best ?? twinRecording(seen, artist, title, seconds);
}

/** Una canción del artista; si se piden desconocidas, la primera que lo sea y no su gran éxito. */
async function trackForArtist(bridge: AtlasBridge, artist: Pick<ArtistIdentity, 'name' | 'youtubeIds'>, rules: SongRules = {}, popularity: Popularity = 'any'): Promise<Track | null> {
  const pick = (own: Track[]) => (popularity === 'any' ? undefined : own.find((t) => t.views !== undefined && aiFits(t, popularity))) ?? own[0];
  const channel = artist.youtubeIds?.[0];
  if (channel && bridge.ytm.artistSongs) {
    const direct = await bridge.ytm.artistSongs(artist.name, 8, channel).catch(() => []);
    const found = pick(direct.filter((r) => isSingleTrack(r, rules) && leadArtist(artist.name, r.artist)));
    if (found) return found;
  }
  const results = await bridge.ytm.search(artist.name, { limit: 8, kinds: ['song'] });
  // Sin canal conocido, una canción de un nombre repetido puede ser de otro.
  return pick(results.filter((r) => (channel || !r.nameShared) && isSingleTrack(r, rules) && leadArtist(artist.name, r.artist) &&
    (!artist.youtubeIds?.length || !r.artistId || artist.youtubeIds.includes(r.artistId)))) ?? null;
}

/** Popularidad del artista. La versión 1 miraba el vídeo más visto con su nombre, aunque fuera de otro. */
const FAME_KEY = 'atlas.fame.v2';
const FAME_MAX = 3000;
const FAME_RETRY_MS = 14 * 24 * 60 * 60_000;
type FameEntry = { views: number; checkedAt: number; audience?: Audience };
const fameCache: Map<string, FameEntry> = (() => {
  const cache = new Map<string, FameEntry>();
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem('atlas.fame.v1');
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FAME_KEY) : null;
    const entries = raw ? JSON.parse(raw) as Array<[string, FameEntry | number]> : [];
    for (const [key, entry] of entries.slice(-FAME_MAX)) {
      if (typeof entry === 'number') continue;
      if (entry && Number.isFinite(entry.views) && Number.isFinite(entry.checkedAt)) {
        if (entry.views > 0 || Date.now() - entry.checkedAt < FAME_RETRY_MS) cache.set(key, entry);
      }
    }
  } catch {
    // Caché antigua o ilegible: se volverá a sondear.
  }
  return cache;
})();
let fameSaveTimer: ReturnType<typeof setTimeout> | null = null;
/** La fama cambia poco: se recuerdan los artistas usados más recientemente. */
function saveFame() {
  if (typeof localStorage === 'undefined' || fameSaveTimer) return;
  fameSaveTimer = setTimeout(() => {
    fameSaveTimer = null;
    try {
      localStorage.setItem(FAME_KEY, JSON.stringify([...fameCache]));
    } catch {
      // sin espacio: no pasa nada
    }
  }, 1500);
}

function rememberFame(key: string, entry: FameEntry) {
  fameCache.delete(key);
  fameCache.set(key, entry);
  if (fameCache.size > FAME_MAX) fameCache.delete(fameCache.keys().next().value!);
  saveFame();
}

function cachedFame(key: string): number | undefined {
  const entry = fameCache.get(key);
  if (!entry) return undefined;
  if (entry.views <= 0 && Date.now() - entry.checkedAt >= FAME_RETRY_MS) {
    fameCache.delete(key);
    saveFame();
    return undefined;
  }
  rememberFame(key, entry);
  return entry.views;
}

/** Lo que ya se sabe de la fama de un artista, en la escala de reproducciones, sin consultar nada. */
export function knownFame(artist: string): number | undefined {
  const views = cachedFame(artistKeyOf(artist));
  return views !== undefined && views >= 0 ? views : undefined;
}

/** El público de un artista que ya se consultó en este equipo. */
export function knownAudience(artist: string): Audience | undefined {
  return fameCache.get(artistKeyOf(artist))?.audience;
}

/** Su ficha en YouTube Music: por canal si se sabe cuál es; si no, por nombre, cuando nadie más lo lleva. */
async function audienceOf(bridge: AtlasBridge, name: string, channel?: string): Promise<Audience | null | undefined> {
  if (!bridge.ytm.artists) return undefined;
  const list = await bridge.ytm.artists(name).catch(() => null);
  if (!list) return null;
  const same = list.filter((a) => artistKeyOf(a.name) === artistKeyOf(name));
  const linked = channel ? list.find((a) => a.id === channel) : undefined;
  if (linked) return linked.audience;
  const heard = same.filter((a) => a.audience && a.audience.count >= 1000);
  return heard.length > 1 ? undefined : (heard[0] ?? same[0])?.audience;
}

/**
 * Cuánta gente escucha a cada artista. Manda la cifra que YouTube Music publica del artista; solo si no la
 * da se estima con su vídeo más visto.
 */
export async function probeArtistFame(
  bridge: AtlasBridge,
  artists: string[],
  signal?: AbortSignal,
  /** Se va llenando a medida que llegan las respuestas: si se corta por tiempo, lo ya sabido sirve. */
  fame = new Map<string, number>(),
  /** Canal de YouTube Music de cada artista, por clave: distingue a dos con el mismo nombre. */
  channels?: ReadonlyMap<string, { youtubeId?: string }>,
): Promise<Map<string, number>> {
  const todo: string[] = [];
  const seen = new Set<string>();
  for (const name of artists) {
    const key = artistKeyOf(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const cached = cachedFame(key);
    if (cached === undefined) todo.push(name);
    else if (cached >= 0) fame.set(key, cached);
  }
  await mapLimit(
    todo,
    6,
    async (name) => {
      const key = artistLookupKey(name);
      const audience = await audienceOf(bridge, name, channels?.get(key)?.youtubeId);
      if (signal?.aborted) return;
      if (audience) {
        const views = audienceViews(audience);
        rememberFame(key, { views, checkedAt: Date.now(), audience });
        fame.set(key, views);
        return;
      }
      const found = await bridge.ytm.search(name, { limit: 8, kinds: ['video'] }).catch(() => undefined);
      if (!found || signal?.aborted) return;
      // Suyo: mismo artista, o su nombre como palabra en el título de un vídeo («Kudai - Sin despertar»).
      // Un nombre corto («Sol», «Luna») en un título no prueba nada.
      const inTitle = (title: string) => key.length >= 4 && ` ${normalize(title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${key} `);
      const theirs = found.filter((r) => r.views !== undefined && (sameArtist(name, r.artist) || overlap(name, r.artist) >= 0.67 || inTitle(r.title)));
      const max = theirs.length ? Math.max(...theirs.map((r) => r.views!)) : -1;
      rememberFame(key, { views: max, checkedAt: Date.now() });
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
        const artistKey = artistLookupKey(t.artist) || normalize(t.artist.split(',')[0] ?? t.artist);
        const song = `${artistKey}::${songKey(t.title) || normalize(t.title)}`;
        if (seenIds.has(t.id) || seenTitles.has(song)) continue;
        if ((artistCount.get(artistKey) ?? 0) >= perArtist) continue;
        seenIds.add(t.id);
        seenTitles.add(song);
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

/** «South African Blues» no es de Mali: el título nombra otro país y ninguno de los pedidos. */
export function namesOtherCountry(title: string, wanted: string[]): boolean {
  const { places } = interpret(title);
  return places.length > 0 && !places.some((code) => wanted.includes(code));
}

/** Varios países: la frase tal cual y, además, país por país, para que no gane siempre el más grande. */
function planAcross(c: Criteria, interp: Interpretation | null, random: () => number, scope: PlaceScope): Target[] {
  const dated = interp?.intent?.released || interp?.intent?.formed;
  const decade = dated ? ` ${yearLabel(dated)}` : interp?.decade || c.decade ? ` ${interp?.decade || c.decade}s` : '';
  const countries = scope.strict.length <= 5 ? scope.strict : samplePlaces(scope, scope.origin.length ? 3 : 4, random);
  const asks = Boolean(interp && (interp.genres?.length || interp.instruments.length || interp.activity || interp.mood || interp.rest.length));
  if (interp && asks) {
    const tags = interp.genres?.length || interp.instruments.length ? (interp.genres?.length ? interp.genres : interp.tags).slice(0, 2) : [];
    const label = interp.chips[0];
    // Con los países escritos uno a uno, las búsquedas de la frase ya son las de cada país.
    const general = scope.filter ? interp.queries.slice(0, 2).map((q, i): Target => ({ query: `${q}${q.includes(decade.trim()) ? '' : decade}`, tags: i ? [] : tags, label })) : [];
    const core = interp.core ?? interp.said ?? c.text.trim();
    return [...general, ...countries.map((code): Target => ({ query: `${core} ${countryByCode(code)!.name}${decade}`, countryCode: code, tags, label }))];
  }
  return countries.map((code): Target => {
    const scene = shuffle(SCENES[code] ?? [], random)[0];
    const name = countryByCode(code)!.name;
    if (!scene) return { query: `música de ${name}${decade}`, countryCode: code, tags: [], label: name };
    return { query: `${scene.query}${/\d0s?\b|(?:19|20)\d\d/.test(scene.query) ? '' : decade}`, countryCode: code, tags: scene.tags, label: scene.label };
  });
}

/** Convierte frase + lugar + época en búsquedas concretas (sin IA). */
export function planTargets(c: Criteria, interp: Interpretation | null, random: () => number = Math.random, scope: PlaceScope = placeScope(c, interp)): Target[] {
  if (scope.several) return planAcross(c, interp, random, scope);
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
    // Con dos estilos a la vez, nada busca mejor que las palabras de quien pregunta.
    const queries = interp.mixed ? [c.text.trim(), ...interp.queries] : interp.queries.length ? interp.queries : [c.text.trim()];
    const where = country && !interp.countries.includes(country.code) ? ` ${country.name}` : '';
    const code = country?.code ?? interp.countries[0];
    // «música para hacer aseo»: sus estilos son una sugerencia para buscar listas, no un género pedido.
    // Un catálogo por «funk» a secas traería a cualquiera (Dizzy Gillespie para barrer la casa).
    const suggestedOnly = !interp.genres?.length && !interp.instruments.length && !code;
    return queries.slice(0, 3).map((q, i) => ({
      query: `${q}${where}${decade}`.trim(),
      countryCode: code,
      // Sin país, solo los estilos: «cumbia OR psychedelic» en MusicBrainz trae sobre todo rock psicodélico.
      tags: i === 0 && !suggestedOnly ? (interp.countries.length ? interp.tags : interp.genres?.length ? interp.genres : interp.tags).slice(0, 2) : [],
      label: interp.chips[0],
    }));
  }

  if (country) {
    const chosen: Scene[] = c.scene ? scenes.filter((s) => s.label === c.scene) : shuffle(scenes, random).slice(0, 3);
    // Un estilo que no está en la lista del país se busca igual: nunca el país entero en su lugar.
    if (c.scene && !chosen.length) return [{ query: `${c.scene} ${country.name}${decade}`, countryCode: country.code, tags: [c.scene], label: c.scene }];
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
  /** Lugares y estilos consultados en el catálogo que trae la app. */
  catalog?: string[];
  wikidataAtlas?: string[];
  wikidataVerified?: number;
  /** Con el país que el propio artista declara en Bandcamp. */
  indieVerified?: number;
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
  /** Se pidió excluir un sonido y no había IA que lo supiera. */
  soundUnchecked?: boolean;
  /** Pistas descartadas por ser de artistas que ya conoces. */
  droppedKnown: number;
  /** Países pedidos explícitamente (búsqueda estricta). */
  strict: string[];
  /** El lugar tal como se pidió, si es una región («Escocia»). */
  place?: string;
  /** Lo mismo cuando son varios países: «Sudamérica menos Chile». */
  where?: string;
  /** De dónde es el estilo, si los artistas debían ser de otra parte. */
  foreign?: string;
  /** Canciones sin año en ningún catálogo, de artistas activos en el período. */
  undated?: number;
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
  /** Cantidad de canciones pedidas y encontradas (para avisar si la selección quedó corta). */
  requested?: number;
  found?: number;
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
  /** Bandcamp ya se consultó para esta misma frase (lo hizo la búsqueda por escena). */
  indieDone?: boolean;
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

/** «Disco de 1975, sello Zambia Music Parlour, según Discogs.» */
function crateNote(artist: ArtistIdentity): string {
  const disc = artist.releases?.[0];
  return `${[`Del disco «${disc?.title}»`, disc?.year, disc?.label && `sello ${disc.label}`].filter(Boolean).join(', ')}. Consta en Discogs.`;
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
  return parts.length ? parts.join(', ') : undefined;
}

/**
 * La seguridad de una propuesta de la IA, contrastada con lo encontrado: si nombró el disco en el que
 * YouTube Music la tiene, la recordaba de verdad; si nombró otro, su «alta» no se sostiene.
 */
export function aiCertainty(pick: AiPick, found: Pick<Track, 'album'>): 'alta' | 'media' {
  const album = (v?: string) => normalize(v ?? '').replace(/\s*[([].*$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const said = album(pick.album);
  const real = album(found.album);
  if (said && real) return said === real || said.includes(real) || real.includes(said) ? 'alta' : 'media';
  return pick.certainty ?? 'media';
}

/** ¿Las visitas conocidas de la canción encajan en el rango pedido? */
export function aiFits(track: Track, popularity: Popularity): boolean {
  if (popularity === 'any') return true;
  if (track.views === undefined) return false;
  const { min, max } = popularityInfo(popularity);
  return track.views >= (min ?? 0) && track.views <= (max ?? Infinity);
}

/** Con menos músicos que estos en todo el mundo, que un artista no figure en el estilo no dice nada. */
const DOCUMENTED_STYLE = 40;
async function wellDocumented(bridge: AtlasBridge, genres: string[]): Promise<boolean> {
  if (!genres.some((g) => genreId(g))) return false;
  if (!bridge.catalog) return true;
  const known = await bridge.catalog.artists({ tags: genres, limit: DOCUMENTED_STYLE }).catch(() => null);
  return !known || known.length >= DOCUMENTED_STYLE;
}

export async function discover(
  criteria: Criteria,
  ctx: DiscoveryContext,
  random: () => number = Math.random,
): Promise<{ tracks: Track[]; log: DiscoveryLog; leftOut?: LeftOut[] }> {
  const { bridge } = ctx;
  const work = new AbortController();
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, work.signal]) : work.signal;
  const count = Math.max(5, Math.min(criteria.count || 20, 60));
  const interp = ctx.interpretation ?? (criteria.text.trim() ? interpret(criteria.text) : null);
  criteria = scopeCriteria(criteria, interp);
  const scene = sceneIntent(criteria, interp);
  const rules = relevance(criteria.text, criteria.decade, interp, scene);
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
    requested: count,
    selection: '',
  };
  const allowFreestyle = Boolean(interp?.genres?.some((g) => /^(hip[- ]?hop|rap)$/i.test(g)));
  const songRules: SongRules = { allowFreestyle, allowCovers: asksForCovers(criteria.text), length: interp?.conditions?.length };
  // El canal de un vídeo no es su artista: «Cumbia Mix», «Rock Radio».
  const isSong = (t: Track) => isSingleTrack(t, songRules) && (t.kind !== 'video' || named(t) || !looksLikeChannel(t.artist));
  // País pedido (en el mapa o con nombre en la frase): solo entran artistas de allí, comprobados.
  const scope = placeScope(criteria, interp);
  const strict = scope.strict;
  log.strict = strict;
  log.where = scope.several ? scope.label : undefined;
  /** «Cueca chilena» de quien no es de Chile: la ficha del artista no dirá «cueca»; lo dice la canción. */
  const foreign = scope.origin.length > 0;
  log.foreign = scope.asked.length ? describeCodes(scope.asked) : undefined;
  const excluded = scope.filter?.mode === 'except' ? scope.filter.codes : [];
  /** Los países que merece la pena reconocer en un título; con medio mundo permitido, ninguno. */
  const near = strict.length <= 8 ? strict : [];
  // «punk escocés»: el país (Reino Unido) no basta, se comprueba la ciudad o la etiqueta del artista.
  const typedRegion = regionById(interp?.regionId);
  const region = typedRegion && strict.length === 1 && strict[0] === typedRegion.country ? typedRegion : undefined;
  log.place = region?.label;
  const genres = scene?.genres ?? interp?.genres ?? [];
  /** Un título que nombra el país no dice de dónde es la canción: «Voodoo Chile». */
  const placeWords = near.flatMap((code) => [countryByCode(code)?.name, countryByCode(code)?.nameEn])
    .map((name) => normalize(name ?? '')).filter((name) => name.length > 3);
  const spaced = (s: string) => ` ${normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const namesPlace = (t: Track) => placeWords.some((name) => spaced(t.title).includes(` ${name} `));
  const namesGenre = (t: Track) => genres.some((g) => spaced(`${t.artist} ${t.title}`).includes(spaced(g)));
  log.period = rules.released && yearLabel(rules.released);
  log.emergingFrom = rules.emerging ? rules.formed?.from : undefined;
  const needsIdentity = strict.length > 0 || rules.needsIdentity;
  /** Año dentro del período; con una década, también sin año (se juzga por su artista). */
  const dated = (t: Track) => releaseFits(t, rules.released, rules.undatedOk) && !oldSongs.has(t.id);
  /** Canciones que ya existían antes del período y bandas que ya publicaban, según Discogs. */
  const oldSongs = new Set<string>();
  const oldArtists = new Set<string>();
  const checkingPast = new Set<Promise<void>>();
  const undated = (t: Track) => Boolean(rules.released) && !/^\d{4}/.test(t.year ?? '');
  const suggested = new Map<Track, AiPick>();
  const recordingYears = new Map<string, string>();
  const recordingKey = (artist: string, title: string) => identityKey(artist) + '::' + titleKey(title);
  /** Lo que MusicBrainz sabe de cada artista (null = no se pudo consultar). */
  const identities = new Map<string, ArtistIdentity[] | null>();
  const references = new Map<string, ArtistLookup>();
  const referenceConflicts = new Set<string>();
  let fame: Map<string, number> | undefined;
  let avoid = interp?.avoid ?? [];

  /** Canciones de tu IA ya encontradas, en el orden en que las propuso. */
  const aiSlots: Array<Track | null> = [];
  const aiIds = new Set<string>();
  /** Lo que propuso tu IA y no llegó a la lista: sin esto, desaparecería sin explicación. */
  const lostPicks = new Map<number, LeftOut>();
  /** Búsquedas sugeridas por la IA (completan) y búsquedas propias (último recurso). */
  const front: Track[][] = [];
  const groups: Track[][] = [];
  const errors: unknown[] = [];
  const progress = (m: string) => { if (!signal.aborted) ctx.onProgress?.(m); };
  const perArtist = count <= 12 ? 1 : 2;
  /** Los catálogos pueden verificar artistas mientras la IA prepara su primera respuesta. */
  let aiRunning = Boolean(ctx.ai);
  let showFastWhileWaiting = false;
  const aiTier = (): Track[] => aiSlots.filter((t): t is Track => t !== null && t !== undefined);

  /** Los discos que Discogs conoce de cada artista: dicen el estilo y el país de esa canción, no solo de ese nombre. */
  const crateDiscs = new Map<string, CrateDisc[]>();
  const proofs = new Map<string, { style: CrateProof; second: CrateProof; country?: string }>();
  const proofOf = (t: Track) => {
    const discs = crateDiscs.get(identityKey(t.artist));
    if (!discs?.length) return undefined;
    let proof = proofs.get(t.id);
    if (!proof) {
      const from = discCountry(discs, [t]);
      proof = {
        style: styleProof(discs, t, genres, strict),
        // «Psicodélica» no describe toda una carrera: basta con unos cuantos discos.
        second: styleProof(discs, t, interp?.mixed && interp.tags[1] ? [interp.tags[1]] : [], strict, 1 / 6),
        country: from?.sure ? from.code : undefined,
      };
      proofs.set(t.id, proof);
    }
    return proof;
  };

  /** skip = no se sabe quién es y no hay cómo comprobarlo (canal, recopilación o vídeo subido por alguien). */
  type Verdict = 'ok' | 'other' | 'unknown' | 'pending' | 'skip';
  /** ¿Es del país pedido? Sin país pedido, todo vale. */
  const verdict = (t: Track): Verdict => {
    if (!strict.length) return 'ok';
    if (t.countryCode && !strict.includes(t.countryCode)) return 'other';
    if (!region && (t.origin === 'musicbrainz' || ((t.origin === 'wikidata' || bringsSong(t.origin)) && t.countryCode))) return t.countryCode && strict.includes(t.countryCode) ? 'ok' : 'other';
    const found = identities.get(identityKey(t.artist));
    const chosen = chooseTrackIdentity(t, strict);
    if (region && found?.length) {
      const inside = found.map((a) => inRegion(a, region) === 'yes');
      if (inside.every(Boolean) || (chosen && !chosen.ambiguous && inRegion(chosen.identity, region) === 'yes')) return 'ok';
      // Con la ficha de solo «Reino Unido» no se sabe si es de Escocia: no se afirma.
      return inside.some(Boolean) ? 'unknown' : 'other';
    }
    // La IA aporta una pista sobre el país. Solo el catálogo puede confirmarla.
    if (chosen?.certain && chosen.identity.countryCode && strict.includes(chosen.identity.countryCode)) return 'ok';
    // El disco que trae esta canción dice de cuál de los homónimos es, o de dónde es quien no tiene ficha.
    if (!region && !foreign && !chosen?.certain && strict.includes(proofOf(t)?.country ?? '')) return 'ok';
    // Homónimos y el de allí no es el más conocido (Tryo de Francia y de Chile): no se sabe cuál es.
    if (chosen?.ambiguous && found?.some((a) => a.countryCode && strict.includes(a.countryCode))) return 'unknown';
    if (found?.some((a) => a.countryCode)) return 'other';
    // Solo consta su ciudadanía, y es la de un país que no se quiere.
    if (found?.some((a) => a.countryHint && excluded.includes(a.countryHint))) return 'other';
    // Quien canta cueca y nadie sabe de dónde es será chileno casi siempre: no se cuela como duda.
    if (foreign && !suggested.has(t)) return found === undefined ? 'pending' : 'skip';
    // Para fechas o artistas emergentes se exige evidencia del país en el catálogo.
    if (rules.focused) return found === undefined ? 'pending' : 'unknown';
    // Canales con nombre de género o de país («Nueva canción chilena», «Chile Music»): no son artistas.
    if (looksLikeChannel(t.artist, near)) return 'skip';
    // En los vídeos subidos por cualquiera, el «artista» suele ser el canal o el título al revés.
    if (!suggested.has(t) && (t.kind === 'video' || namesPlace(t))) return 'skip';
    return found === undefined ? 'pending' : 'unknown';
  };
  const chooseTrackIdentity = (t: Track, prefer: string[]) => {
    const key = identityKey(t.artist);
    const chosen = chooseCatalogTrackIdentity(identities.get(key), t, prefer);
    if (chosen?.identity.source === 'wikidata' && referenceConflicts.has(key) && !chosen.identity.youtubeIds?.includes(t.artistId ?? '')) {
      return { ...chosen, certain: false, ambiguous: true };
    }
    return chosen;
  };
  /** Añade quién es el artista (ciudad, estilo, época) y su país comprobado. */
  const describe = (t: Track): Track => {
    const confirmed = recordingYears.get(recordingKey(t.artist, t.title));
    if (confirmed) t = { ...t, year: confirmed, estimatedYear: false };
    const chosen = chooseTrackIdentity(t, strict.length ? strict : t.countryHint ? [t.countryHint] : []);
    // Sin ficha que valga, el disco donde sale la canción.
    if (!chosen || (chosen.ambiguous && !region)) {
      const proof = proofOf(t);
      const country = proof?.country && !foreign && (!strict.length || strict.includes(proof.country)) ? proof.country : undefined;
      if (country || proof?.style.song) t = {
        ...t,
        ...(country && !t.countryCode ? { countryCode: country, countrySource: 'discogs' as const, countryUnchecked: undefined } : {}),
        ...(genres.length && (proof?.style.song || proof?.style.artist) ? { genreSource: 'discogs' as const } : {}),
      };
    }
    if (!chosen) return t;
    const about = chosen.ambiguous ? undefined : describeArtist(chosen.identity);
    const inPlace = !region || inRegion(chosen.identity, region) === 'yes';
    const countryCode = chosen.certain ? chosen.identity.countryCode ?? t.countryCode : !chosen.ambiguous && region && inPlace ? region.country : t.countryCode;
    const city = (!chosen.ambiguous ? chosen.identity.area : undefined) ?? t.city;
    const wantedGenres = scene?.genres.length ? scene.genres : genres;
    const proof = proofOf(t);
    const byDisc = Boolean(proof?.style.song || (proof?.style.artist && !genresOf(chosen.identity).length));
    const inGenre = !chosen.ambiguous && wantedGenres.length > 0 && matchesGenre(plausibleTags(chosen.identity), wantedGenres);
    return {
      ...t,
      ...(inGenre ? { genreSource: identitySource(chosen.identity) } : byDisc ? { genreSource: 'discogs' as const } : {}),
      ...(about ? { about, aboutSource: identitySource(chosen.identity), aboutUrl: identityUrl(chosen.identity) } : {}),
      countryCode,
      countrySource: chosen.certain || (!chosen.ambiguous && region && inPlace) ? identitySource(chosen.identity) : t.countrySource,
      city,
      countryUnchecked: (chosen.certain || (!chosen.ambiguous && region)) && inPlace ? undefined : t.countryUnchecked,
    };
  };
  const allGroups = () => [aiTier(), ...front, ...groups];
  // Casi ningún catálogo etiqueta la morenada o la champeta: ahí vale que lo diga la canción, su disco o la
  // lista que armó una persona. De dónde es el artista se comprueba igual.
  const rareStyle = Boolean(scene?.genres.length) && (foreign || !(await wellDocumented(bridge, scene!.genres)));
  const styleLists = new Set<string>();
  /** Lo que dice la propia canción: vale también cuando la ficha del artista habla de otra cosa. */
  const titleSays = (t: Track): Track['titleSays'] =>
    !rareStyle || !namesStyle(t) ? undefined : scope.asked.length && namesCountry(`${t.title} ${t.album ?? ''}`, scope.asked) ? 'origin' : 'style';
  const namesStyleOf = (t: Track) => rareStyle && (namesStyle(t) || styleLists.has(t.id));
  const namesStyle = (t: { title: string; album?: string }) => scene!.genres.some((g) => spaced(`${t.title} ${t.album ?? ''}`).includes(` ${spaced(g).trim()}`));
  // «Cumbia psicodélica»: las fichas dicen «cumbia» y poco más. Lo segundo lo dicen el título, el disco o la lista.
  const second = interp?.mixed ? [interp.chips?.[1], interp.tags[1]].flatMap((name) => (name ? spaced(name).trim().replace(/^ps/, 's').slice(0, 6) : [])).filter((stem) => stem.length >= 4) : [];
  const saysSecond = (t: { title: string; album?: string }) => second.some((stem) => spaced(`${t.title} ${t.album ?? ''}`).includes(stem));
  // Buscar el texto de una escena solo produce candidatas. El título de una canción, el nombre
  // de una lista y el countryHint que añade la búsqueda no acreditan pertenencia al género.
  const fitsScene = (t: Track): boolean => {
    if (!scene?.genres.length) return true;
    const chosen = chooseTrackIdentity(t, strict);
    const proof = proofOf(t)?.style;
    if (proof?.song) return true;
    if (chosen?.ambiguous) return false;
    if (rareStyle && (namesStyle(t) || styleLists.has(t.id))) return true;
    if ((t.origin === 'musicbrainz' || t.origin === 'wikidata' || bringsSong(t.origin)) && t.genreSource === t.origin) return true;
    const artist = chosen?.identity;
    if (matchesGenre(artist ? plausibleTags(artist) : [], scene.genres)) return true;
    const pick = suggested.get(t);
    if (artist && genresOf(artist).length && !(foreign && pick)) return false;
    // La ficha no dice qué hace: que falte el dato no es que haga otra cosa. Lo dicen sus discos o, si tu IA
    // la eligió para esta frase y se sabe que es de allí, entra y queda por confirmar.
    if (proof?.artist) return true;
    if (pick && !pick.genre && !proof?.known && strict.length && chosen?.certain && strict.includes(chosen.identity.countryCode ?? '')) return true;
    // Una propuesta concreta de la IA solo llega aquí si encontramos esa grabación por artista
    // y título. Si falta el catálogo de identidades, conserva el origen como pendiente.
    return Boolean(pick?.genre && matchesGenre([pick.genre], scene.genres) &&
      (!strict.length || (pick.countryCode && strict.includes(pick.countryCode)) ||
        (chosen?.certain && chosen.identity.countryCode && strict.includes(chosen.identity.countryCode))));
  };
  const relevant = (t: Track) => {
    if (!dated(t) || !fitsScene(t)) return false;
    const found = identities.get(identityKey(t.artist));
    if (rules.needsIdentity && found === undefined) return false;
    const identity = chooseTrackIdentity(t, strict);
    const known = identity?.ambiguous ? undefined : identity?.identity;
    const pick = suggested.get(t);
    // Sin año (o con uno de la IA que no corresponde), solo con pruebas de que el artista estaba
    // en actividad en esa década.
    if (undated(t) && (!pick || pick.year) && !rules.activeIn(known)) return false;
    // Un japonés que grabó una cueca no «hace cueca» según su ficha, y no por eso sobra.
    const guest = known && ((foreign && (pick || namesStyleOf(t))) || proofOf(t)?.style.song);
    return rules.fitsArtist(guest ? { ...known, tags: [] } : known, Boolean(pick || guest), pick?.debut);
  };
  /** La IA primero, en su orden; después lo que sugirió buscar; al final las búsquedas propias. */
  const tiers = (): Track[][][] => (aiRunning && !needsIdentity && !showFastWhileWaiting ? [[aiTier()]] : [[aiTier()], front, groups]);
  const merged = (keep: (t: Track) => boolean): Track[] =>
    mergeResults([tiers().flatMap((tier) => mergeResults(tier.map((g) => g.filter((t) => keep(t) && relevant(t))), count * 3, perArtist))], count * 3, perArtist);

  /** Lo que se sabe de la popularidad de cada artista, también de búsquedas anteriores. */
  const knownViews = (): Map<string, number> => {
    const seen = artistViews(allGroups().flat(), fame);
    if (rules.emerging || criteria.popularity !== 'any') {
      for (const t of allGroups().flat()) {
        const key = artistKeyOf(t.artist);
        const cached = cachedFame(key);
        if (cached !== undefined && cached >= 0) seen.set(key, Math.max(seen.get(key) ?? cached, cached));
      }
    }
    return seen;
  };
  /** Medio millón de oyentes al mes, o una canción con más de un millón de reproducciones: ya no es emergente. */
  const established = (t: Track, seen = knownViews()): boolean =>
    Boolean(rules.emerging) && (oldArtists.has(artistKeyOf(t.artist)) || (t.views ?? 0) > 1_000_000 || (seen.get(artistKeyOf(t.artist)) ?? 0) >= 10_000_000);
  /** Candidatas antes de filtrar por popularidad; en búsqueda estricta, las verificadas primero. */
  const candidates = (final = false): { pool: Track[]; unknown: Set<string> } => {
    if (!strict.length) return { pool: merged(() => true), unknown: new Set() };
    const ok = merged((t) => verdict(t) === 'ok');
    const okIds = new Set(ok.map((t) => t.id));
    if (rules.focused) {
      // Una banda de hace dos años no está en los catálogos. Si tu IA la propuso para esta escena y la
      // canción existe con su fecha, sale detrás de lo comprobado y dice qué falta por confirmar.
      const said = merged((t) => suggested.has(t) && verdict(t) === 'unknown' && Boolean(identities.get(identityKey(t.artist))) && !looksLikeChannel(t.artist, near) && !established(t)).filter((t) => !okIds.has(t.id));
      return { pool: [...ok, ...said], unknown: new Set(said.map((t) => t.id)) };
    }
    // Sin verificar: solo al final, para completar, y como mucho una de cada cuatro.
    const wanted: Verdict[] = (final || showFastWhileWaiting) && !foreign ? ['unknown', 'pending'] : ['unknown'];
    // Parecerse a una canción del país no la hace del país.
    const unknown = merged((t) => t.origin !== 'ytm-radio' && wanted.includes(verdict(t))).filter((t) => !okIds.has(t.id));
    return { pool: [...ok, ...unknown], unknown: new Set(unknown.map((t) => t.id)) };
  };

  const finalize = (final = false): Track[] => {
    const { pool, unknown } = candidates(final);
    const clean = pool.filter((t) => !avoids(t, avoid));
    log.droppedByAvoid = pool.length - clean.length;
    log.soundUnchecked = !log.aiVerified && !interp?.conditions && excludesSound(avoid);
    // El artista escrito, con todas sus canciones (sin el límite por artista de la mezcla).
    const pinned = asked
      ? mergeResults([allGroups().flat().filter((t) => named(t) && dated(t) && !avoids(t, avoid))], count, count)
      : [];
    const pinnedIds = new Set(pinned.map((t) => t.id));
    // Las propuestas de la IA tienen prioridad dentro de cada nivel de evidencia.
    const rest = clean.filter((t) => !named(t) && !pinnedIds.has(t.id));
    const ordered = [...rest.filter((t) => aiIds.has(t.id)), ...rest.filter((t) => !aiIds.has(t.id))];
    const { kept, dropped } = applyPopularity(ordered, criteria.popularity, ordered.length, artistViews(allGroups().flat(), fame));
    log.droppedByPopularity = dropped;
    let out = kept;
    if (unknown.size) {
      const sure = out.filter((t) => !unknown.has(t.id));
      const maybe = out
        .filter((t) => unknown.has(t.id))
        .slice(0, Math.max(0, Math.min(rules.focused ? count : Math.floor(count / 4), count - sure.length)))
        .map((t) => ({ ...t, countryUnchecked: true }));
      out = [...sure, ...maybe];
      log.unverified = maybe.length;
    }
    return ranked([...pinned, ...out].map((t) => {
      const says = titleSays(t);
      return { ...describe(t), ...(says ? { titleSays: says } : {}) };
    })).slice(0, count);
  };
  /** El orden de siempre: el artista escrito, lo comprobado y, dentro, quien mejor hace ese género. */
  const strengthOf = (t: Track): number | undefined => {
    if (!genres.length) return undefined;
    const identity = chooseTrackIdentity(t, strict);
    const proof = proofOf(t);
    if (proof && (proof.style.song || (proof.style.artist && !(identity && genresOf(identity.identity).length)))) {
      return second.length ? (proof.second.song || proof.second.artist || saysSecond(t) ? 0.95 : 0.5) : 0.9;
    }
    if (!identity || identity.ambiguous) return undefined;
    const tags = plausibleTags(identity.identity);
    // Se pidió la de Chile: primero la que dice serlo.
    if (scope.asked.length && titleSays(t) === 'origin') return 1;
    // Se sabe quién es, pero ningún catálogo dice que haga ese género: detrás de quienes sí.
    const strength = genreFit(tags, interp?.mixed ? interp.tags.slice(0, 3) : genres);
    if (second.length && strength) {
      const both = saysSecond(t) || styleLists.has(t.id) || matchesGenre(tags, [interp!.tags[1]]) || Boolean(proof?.second.song || proof?.second.artist);
      return both ? Math.max(0.9, strength) : Math.min(0.5, strength);
    }
    // Tu IA eligió esa canción para esta frase: no baja porque el artista haga además otras cosas.
    if (aiIds.has(t.id)) return Math.max(0.6, strength ?? 0);
    return scope.asked.length && strength ? Math.min(0.5, strength) : strength;
  };
  const ranked = (list: Track[]): Track[] => [
    ...list.filter(named),
    ...rankTracks(list.filter((t) => !named(t)), { strength: strengthOf, needsYear: Boolean(rules.released), needsCountry: strict.length > 0 }),
  ];
  const emit = () => { if (!signal.aborted) ctx.onPartial?.(finalize()); };

  /** Lo encontrado que no quedó, y por qué. Lo que se pidió evitar y lo que no es una canción no cuentan. */
  const leftOut = (chosen: Track[]): LeftOut[] => {
    const ids = new Set(chosen.map((t) => t.id));
    const all = mergeResults([allGroups().flat().filter((t) => !ids.has(t.id) && isSong(t) && !isExcludedArtist(t.artist) && !avoids(t, avoid) && !looksLikeChannel(t.artist, near))], 400, perArtist);
    const allKnown = allGroups().flat();
    const viewsByArtist = artistViews(allKnown, fame);
    const popular = new Set(applyPopularity(all, criteria.popularity, 0, viewsByArtist).kept.map((t) => t.id));
    const reason = (t: Track): WhyOut => {
      const place = verdict(t);
      if (place === 'other') return 'country';
      if (rules.released && !undated(t) && !dated(t)) return 'year';
      // Que ningún catálogo sepa su estilo no es lo mismo que hacer otro.
      if (!fitsScene(t)) {
        const who = chooseTrackIdentity(t, strict);
        return proofOf(t)?.style.known || (who && genresOf(who.identity).length) ? 'genre' : 'unsure';
      }
      if (!relevant(t)) return undated(t) ? 'year' : 'unsure';
      if (place !== 'ok') return 'unsure';
      if (criteria.popularity !== 'any' && !popular.has(t.id)) {
        // Sin reproducciones ni fama conocida del artista no hay prueba para descartarla por popularidad.
        return t.views !== undefined || viewsByArtist.get(artistKeyOf(t.artist)) !== undefined ? 'popularity' : 'unsure';
      }
      return 'spare';
    };
    const rows = [...lostPicks.values(), ...all.map((t): LeftOut => ({ track: describe(t), why: reason(t) }))];
    // Primero lo que propuso tu IA para esta frase; después, lo que más cerca estuvo de entrar.
    const closeness = (r: LeftOut) => (aiIds.has(r.track.id) || r.why === 'missing' ? 0 : r.why === 'spare' ? 1 : r.why === 'unsure' ? 2 : 3);
    return rows.map((r, i) => ({ r, i })).sort((a, b) => closeness(a.r) - closeness(b.r) || a.i - b.i).map(({ r }) => r).slice(0, 100);
  };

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
  // Reservar cupo de `queued` para las propuestas de la IA y los hallazgos de la fase `2c`.
  const BASE_IDENTITY_LIMIT = 60;
  const AI_IDENTITY_LIMIT = 100;
  const PHASE_2C_IDENTITY_LIMIT = 120;
  let inPhase2c = false;
  const flushIdentities = () => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!pendingNames.length || signal.aborted) return;
    // Repartir en lotes de `IDENTIFY_BATCH` para no bloquear una línea con decenas de nombres a la vez.
    while (pendingNames.length && !signal.aborted) {
      const names = pendingNames.splice(0, IDENTIFY_BATCH);
      // Los lotes van en paralelo: la cola de MusicBrainz los espacia y se solapan sus respuestas.
      const batch = (async () => {
        await takeLane();
        try {
          if (signal.aborted) return;
          await identifyArtists(bridge, names, {
            signal,
            references,
            places: strict,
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
    }
  };
  const requestIdentity = (tracks: Track[], limit = 80) => {
    // Prehidratar síncronamente desde la caché local de identidades: 0 ms para artistas conocidos.
    artistReferences(tracks, references, referenceConflicts);
    const cached = knownIdentities(tracks.map((t) => t.artist), references);
    for (const [k, v] of cached) if (!identities.has(k)) identities.set(k, v);
    for (const t of tracks) {
      if (t.origin === 'musicbrainz' || t.origin === 'wikidata' || t.origin === 'bandcamp' || (t.origin === 'discogs' && t.countryCode) || queued.size >= limit) continue;
      const key = identityKey(t.artist);
      if (!key || queued.has(key) || identities.has(key)) continue;
      queued.add(key);
      pendingNames.push(t.artist);
      if (pendingNames.length === IDENTIFY_BATCH) flushIdentities();
    }
    if (pendingNames.length && !flushTimer) flushTimer = setTimeout(flushIdentities, 250);
  };

  const excludedArtists = (interp?.excludeArtists ?? []).map(normalize).filter(Boolean);
  const isExcludedArtist = (artist: string): boolean => {
    if (!excludedArtists.length) return false;
    const normArtist = normalize(artist);
    return isExcluded(artist, excludedArtists) || excludedArtists.some((ex) => sameArtist(artist, ex) || normArtist.includes(ex));
  };

  const checkPast = (tracks: Track[]) => {
    if (!bridge.crates || (!rules.released && !rules.emerging)) return;
    const job = pastOf(bridge, tracks.map(leadName)).then((pasts) => {
      const before = oldSongs.size + oldArtists.size;
      for (const [artist, past] of pasts) {
        const own = tracks.filter((t) => leadName(t) === artist);
        for (const t of own) if (alreadyOut(past, t, rules.released)) oldSongs.add(t.id);
        if (rules.emerging && rules.formed && ageOf(past, own, rules.formed, strict[0]) === 'old') oldArtists.add(artistKeyOf(artist));
      }
      if (oldSongs.size + oldArtists.size > before) emit();
    }).finally(() => checkingPast.delete(job));
    checkingPast.add(job);
  };

  /** Los discos de quienes van llegando. Es un archivo de este equipo: contesta en milisegundos. */
  const checkCrates = (tracks: Track[]) => {
    if (!bridge.crates || (!strict.length && !scene?.genres.length)) return;
    const names = new Map(tracks.map((t) => [identityKey(t.artist), leadName(t)]));
    const todo = [...names].filter(([key]) => key && !crateDiscs.has(key));
    for (const [key] of todo) crateDiscs.set(key, []);
    if (!todo.length) return;
    const job = (async () => {
      // De a pocos, para no ocupar de golpe el proceso que también lleva el reproductor.
      for (let i = 0; i < todo.length && !signal.aborted; i += 6) {
        await Promise.all(todo.slice(i, i + 6).map(async ([key, name]) => { crateDiscs.set(key, await bridge.crates!.discs(name).catch(() => [])); }));
      }
      proofs.clear();
      notifyEnough();
      emit();
    })().finally(() => checkingPast.delete(job));
    checkingPast.add(job);
  };

  const push = (incoming: Track[], priority = false) => {
    if (signal.aborted) return;
    // Sin año se guardan igual (solo se descarta un año que no corresponde): la selección exige la
    // fecha, pero si MusicBrainz no responde sirven para completar, avisadas.
    const matching = incoming.filter((t) => isSong(t) && releaseFits(t, rules.released, true) && !isExcludedArtist(t.artist));
    const tracks = ctx.exclude ? matching.filter((t) => !ctx.exclude!(t)) : matching;
    log.droppedKnown += matching.length - tracks.length;
    if (!tracks.length) return;
    (priority ? front : groups).push(tracks);
    checkPast(tracks);
    checkCrates(tracks);
    if (needsIdentity) {
      const datedTracks = tracks.filter(dated);
      if (inPhase2c) requestIdentity(datedTracks, PHASE_2C_IDENTITY_LIMIT);
      else if (!aiRunning || rules.focused) requestIdentity(datedTracks, BASE_IDENTITY_LIMIT);
      else {
        // Adelantar dos lotes plausibles, reservando el resto del cupo para la IA y las listas.
        const { kept } = applyPopularity(datedTracks, criteria.popularity, datedTracks.length);
        requestIdentity(kept, 2 * IDENTIFY_BATCH);
      }
    }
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
  const targets = planTargets(criteria, interp, random, scope);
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
      const lists = (await bridge.ytm.searchPlaylists(query, 6)).filter((l) => isUsefulList(l.title, songRules) && listFitsExclusion(l.title, avoid));
      check(signal);
      const list = lists.find((l) => !usedLists.has(l.id) && !usedLists.has(normalize(l.title)));
      if (!list) return;
      usedLists.add(list.id);
      usedLists.add(normalize(list.title));
      log.playlists.push(list.title);
      progress(`Escuchando la lista «${list.title}»…`);
      const tracks = shuffle((await bridge.ytm.playlistTracks(list.id, 80)).filter((t) => isSong(t) && releaseFits(t, rules.released, true)), random);
      if ((rareStyle && namesStyle(list)) || saysSecond(list)) for (const t of tracks) styleLists.add(t.id);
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
      tracks = found.filter(isSong);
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
    const yt = await resolveOnYouTube(bridge, artist, title, undefined, songRules).catch(() => null);
    const catalogYear = recordingYears.get(recordingKey(artist, title));
    if (signal.aborted) return null;
    if (yt && (yt.year || catalogYear || !rules.released || !spotifyAvailable)) return yt;
    const sp = bestRecording(await fromSpotify(spotifyTrackQuery(artist, title)), artist, title);
    if (!yt || !sp) return yt ?? sp;
    return { ...yt, year: sp.year, spotifyUri: sp.spotifyUri };
  };

  /** Músicos reales de un lugar o de un estilo → su canción. `broad`: del país entero, hagan lo que hagan. */
  const atlasJob = (target: Target, take: number, broad = 0) =>
    safely('atlas', async () => {
      const country = countryByCode(target.countryCode);
      if (!country && !target.tags.length) return;
      progress(`Consultando el atlas abierto de artistas${country ? ` de ${country.name}` : ''}…`);
      const query = {
        countryCode: target.countryCode,
        region: region?.id,
        fame: wide ? 'low' as const : 'high' as const,
        tags: target.tags.slice(0, 2),
        groupsOnly: rules.bands || Boolean(rules.formed),
        beginFrom: rules.formed?.from,
        beginTo: rules.formed?.to ?? rules.released?.to,
        limit: 60,
      };
      const about = [target.label, log.place ?? country?.name ?? log.where].filter(Boolean).join(', ');
      const eligible = (a: ArtistIdentity) => a.name.length < 60 && rules.fitsArtist(a) &&
        (region ? inRegion(a, region) === 'yes' : !strict.length || strict.includes(a.countryCode ?? a.countryHint ?? ''));
      // Una región casi no sale en las búsquedas generales: el catálogo es su fuente principal.
      // Muchos músicos con ficha no tienen canciones en YouTube: del país entero se prueban más, hasta completar.
      const capacity = broad ? broad * (bridge.catalog ? 5 : 2) : rules.released || region ? Math.min(region ? 24 : 16, count) : take;
      // Variedad al azar, pero antes quienes hacen sobre todo ese estilo.
      const strong = (a: { tags: string[] }) => (genreStrength(a.tags, target.tags) >= 0.6 ? 0 : 1);
      // El catálogo de la app contesta al instante: sus canciones se buscan ya. Los que están en la red
      // aportan, a la vez, a quienes aquí no constan; pueden tardar o caerse sin retener nada.
      const local = ((await bridge.catalog?.artists({ ...query, countries: scope.several && !country ? strict : undefined, limit: 300 }).catch(() => [])) ?? []).filter(eligible).slice(0, capacity);
      check(signal);
      if (local.length) (log.catalog ??= []).push(about);
      const names = new Set(local.map((a) => identityKey(a.name)));
      const ready = bringSongs(target, local, [], broad);
      void ready.catch(() => undefined);
      if (broad && local.length) return ready;
      const missing = Math.max(capacity - local.length, Math.ceil(capacity / 3));

      let artists: MusicBrainzArtist[] = [];
      // Los dos a la vez: MusicBrainz tarda o se cae a menudo y no debe retener al otro.
      const fromWikidata = local.length >= capacity ? undefined : Promise.resolve(bridge.wikidata?.artists(query) ?? []).catch(() => [] as ArtistIdentity[]);
      const fromMusicBrainz = broad ? Promise.resolve() : bridge.musicbrainz.artists(query).then((found) => {
        artists = found;
        log.atlas.push(about);
      });
      // Falla más de la mitad de las veces: si el catálogo ya dio con quién empezar, casi no se le espera.
      if (bridge.wikidata || bridge.catalog) await within(fromMusicBrainz, local.length >= capacity ? 0 : local.length >= 6 ? 1500 : 5000, signal);
      else await fromMusicBrainz;
      check(signal);
      const mb = shuffle(artists.filter((a) => eligible(a) && !names.has(identityKey(a.name))), random).sort((a, b) => strong(a) - strong(b)).slice(0, missing)
        .map((a): ArtistIdentity => ({ ...a, countryCode: a.countryCode ?? region?.country, musicBrainzId: a.id, source: 'musicbrainz' }));
      let wd: ArtistIdentity[] = [];
      if (fromWikidata && local.length + mb.length < capacity) {
        for (const a of mb) names.add(identityKey(a.name));
        const alternative = await fromWikidata;
        check(signal);
        if (alternative.length) {
          (log.wikidataAtlas ??= []).push(about);
          wd = shuffle(alternative.filter((a) => eligible(a) && !names.has(identityKey(a.name))), random).slice(0, missing - mb.length);
        }
      }
      await Promise.all([ready, bringSongs(target, [...mb, ...wd], mb, broad)]);
    });

  /** Las canciones de esos músicos, con su ficha puesta. `mb`: los que MusicBrainz puede fechar. */
  const bringSongs = async (target: Target, usable: ArtistIdentity[], mb: ArtistIdentity[], broad: number): Promise<void> => {
    if (!usable.length) return;
    const country = countryByCode(target.countryCode);
    for (const a of usable) if (!identities.get(identityKey(a.name))) identities.set(identityKey(a.name), [a]);

    // Con período explícito, buscar primero grabaciones fechadas, nunca el éxito
    // más popular de una banda activa en algún momento de la década.
    let recordings: MusicBrainzRecording[] = [];
    if (rules.released && mb.length) {
      await within(bridge.musicbrainz.recordings(mb.map((a) => a.musicBrainzId!).sort(), rules.released).then((found) => { recordings = found; }), 4000, signal);
    }
    check(signal);
    const byId = new Map(mb.map((a) => [a.musicBrainzId, a.name]));
    for (const r of recordings) {
      const name = byId.get(r.artistId);
      if (name && rules.fitsDate(r.year)) recordingYears.set(recordingKey(name, r.title), r.year);
    }
    let added = 0;
    await mapLimit(usable, broad ? 8 : 5, async (artist) => {
      if (broad && added >= broad) return;
      const songs = shuffle(recordings.filter((r) => r.artistId === artist.musicBrainzId && rules.fitsDate(r.year)), random);
      const source = identitySource(artist);
      const add = (track: Track, year = track.year) => {
        added++;
        const about = describeArtist(artist);
        push([{
          ...track,
          year,
          countryCode: artist.countryCode,
          countrySource: artist.countryCode ? source : undefined,
          countryHint: artist.countryHint ?? target.countryCode,
          style: artist.tags[0] ?? target.label,
          genreSource: matchesGenre(plausibleTags(artist), scene?.genres ?? target.tags) ? source : undefined,
          ...(about ? { about, aboutSource: source, aboutUrl: identityUrl(artist) } : {}),
          note: [cityName(artist.area) ?? country?.name, artist.begin && `desde ${artist.begin.slice(0, 4)}`, artist.tags.slice(0, 2).join(', ')].filter(Boolean).join(', '),
          origin: source,
        }], rules.focused);
      };
      if (!rules.released) {
        const track = await trackForArtist(bridge, artist, songRules, criteria.popularity).catch(() => null);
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
      if (!songs.length && source === 'wikidata' && bridge.ytm.artistSongs) {
        const found = (await bridge.ytm.artistSongs(artist.name, 20, artist.youtubeIds?.[0]).catch(() => []))
          .find((t) => (artist.youtubeIds?.length || !t.nameShared) && leadArtist(artist.name, t.artist) && isSong(t) && releaseFits(t, rules.released));
        if (found) return add(found);
      }
      if (spotifyAvailable && !songs.length) {
        const q = `artist:"${artist.name.replace(/"/g, '')}" year:${yearLabel(rules.released).replace('–', '-')}`;
        const found = (await fromSpotify(q)).find((t) => leadArtist(artist.name, t.artist) && releaseFits(t, rules.released));
        if (found) return add(found);
      }
      // Década sin grabaciones fechadas en el catálogo: una canción del artista, si estaba activo entonces.
      if (rules.undatedOk && rules.activeIn(artist)) {
        const track = await trackForArtist(bridge, artist, songRules, criteria.popularity).catch(() => null);
        if (track && (!track.year || rules.fitsDate(track.year))) add(track);
      }
    }, signal);
  };

  /** Bandas que publican por su cuenta: nuevas, pequeñas o que ningún catálogo ha fichado. */
  const indieTried = new Set<string>();
  const indieJob = (target: Target, most: number, source: 'bandcamp' | 'discogs') =>
    safely(source, async () => {
      if (region || rules.formed) return;
      const list = (await (source === 'discogs' ? crateArtists : indieArtists)(bridge, {
        countryCode: target.countryCode,
        countries: strict.length && !target.countryCode ? strict : undefined,
        tags: target.tags,
        popularity: criteria.popularity,
        released: rules.released,
      })).filter((a) => a.name.length < 60 && !indieTried.has(a.url!) && rules.fitsArtist(a));
      check(signal);
      let added = 0;
      await mapLimit(shuffle(list, random), 8, async (artist) => {
        if (added >= most) return;
        indieTried.add(artist.url!);
        const song = await indieSong(bridge, artist, (t) => isSong(t) && releaseFits(t, rules.released, true));
        if (!song || added >= most) return;
        added++;
        const key = identityKey(artist.name);
        // De un país solo probable, que lo averigüen los demás catálogos.
        if (!identities.get(key)?.length && (source === 'bandcamp' || artist.countryCode)) identities.set(key, [artist]);
        const about = describeArtist(artist);
        push([{
          ...song,
          countryCode: artist.countryCode,
          countrySource: artist.countryCode ? source : undefined,
          countryHint: artist.countryHint ?? target.countryCode,
          city: artist.area,
          style: artist.tags[0] ?? target.label,
          genreSource: artist.tags.length ? source : undefined,
          ...(about ? { about, aboutSource: source } : {}),
          aboutUrl: artist.url,
          note: source === 'discogs' ? crateNote(artist) : `Lo publica por su cuenta en Bandcamp${artist.area ? `, desde ${artist.area}` : ''}.`,
        }]);
      }, signal);
    });

  /** Un estilo que los catálogos no etiquetan: se busca, músico a músico del país, si tiene una canción que lo diga. */
  const rareStyleJob = (target: Target, most = count * 4) =>
    safely('estilo', async () => {
      const artists = ((await bridge.catalog?.artists({ countryCode: target.countryCode, limit: 300 }).catch(() => [])) ?? []).filter((a) => a.countryCode && rules.fitsArtist({ ...a, tags: [] }));
      const country = countryByCode(target.countryCode);
      let added = 0;
      await mapLimit(artists.slice(0, most), 8, async (artist) => {
        if (added >= count) return;
        const found = (await bridge.ytm.search(`${artist.name} ${target.tags[0]}`, { limit: 8, kinds: ['song'] }).catch(() => []))
          .find((t) => isSong(t) && leadArtist(artist.name, t.artist) && namesStyle(t) && releaseFits(t, rules.released) && (!artist.youtubeIds?.length || !t.artistId || artist.youtubeIds.includes(t.artistId)));
        if (!found) return;
        added++;
        const key = identityKey(artist.name);
        if (!identities.get(key)) identities.set(key, [artist]);
        push([{ ...found, countryCode: artist.countryCode, countrySource: identitySource(artist), style: target.label, origin: 'wikidata', note: `${artist.name} es de ${country?.name}; el estilo lo dice la propia canción.` }]);
      }, signal);
    });

  let indieRounds = 0;
  const indieSources = (more = false): Array<Promise<void>> => {
    if (ctx.indieDone || indieRounds > (more ? 1 : 0) || criteria.popularity === 'known') return [];
    indieRounds++;
    const homes = targets.filter((t) => t.countryCode || t.tags.length).slice(0, 3);
    const most = Math.ceil((wide || more ? count : count / 2) / Math.max(1, homes.length));
    // Antes de Bandcamp (2009) solo están los discos de Discogs; después, se reparten.
    const share = bridge.crates && indieCovers(rules.released) ? Math.ceil(most / 2) : most;
    return homes.flatMap((target) => [indieJob(target, share, 'discogs'), indieJob(target, more ? most : share, 'bandcamp')]);
  };
  /** No repetir la búsqueda del país sin género al probar otra redacción de la misma frase. */
  let wideStarted = false;
  const wideSources = (): Array<Promise<void>> => {
    if (wideStarted) return [];
    wideStarted = true;
    const jobs: Array<Promise<void>> = indieSources();
    targets.forEach((target, i) => {
      const extra: Partial<Track> = { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' };
      if (i === 0 || (!rules.focused && criteria.popularity !== 'known')) jobs.push(playlistJob(target.query, extra, Math.max(4, Math.ceil(perTarget / 2))));
      if (target.tags.length || (i === 0 && target.countryCode)) jobs.push(atlasJob(target, Math.ceil(perTarget / 2) + (wide ? 3 : 1)));
    });
    if (rareStyle && bridge.catalog) {
      const homes = (scope.several ? targets : targets.slice(0, 1)).filter((t) => t.countryCode && t.tags.length).slice(0, 3);
      for (const home of homes) jobs.push(rareStyleJob(home, Math.ceil((count * 4) / homes.length)));
    }
    // Un país desde el mapa: sus estilos solo orientan la búsqueda. Pocas fichas dicen «wassoulou» o
    // «desert blues», así que también se buscan músicos del país, hagan lo que hagan.
    const placeOnly = scope.several ? targets.every((t) => t.countryCode) && !genres.length : !criteria.text.trim();
    if ((bridge.catalog || bridge.wikidata) && targets[0]?.countryCode && targets.some((t) => t.tags.length) && placeOnly && !criteria.scene && !rules.focused) {
      const homes = scope.several ? targets : targets.slice(0, 1);
      const each = Math.ceil(count / homes.length);
      for (const home of homes) jobs.push(atlasJob({ query: '', countryCode: home.countryCode, tags: [] }, each, each));
    }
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

  const semanticWithAi = Boolean(ctx.ai && interp?.semantic);
  let fastFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const runFastQueries = (): Array<Promise<void>> =>
    targets.map((target) =>
      searchJob(target.query, { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' }, perTarget + (wide ? 14 : 8)),
    );
  try {
    // ── 1) Búsquedas rápidas por reglas (omitidas en consultas semánticas/negativas con IA para no mostrar basura) ──
    const fast: Array<Promise<void>> = semanticWithAi ? [] : runFastQueries();
    if (!ctx.ai || rules.focused) fast.push(...wideSources());
    // Con IA también: ella conoce lo escrito en alguna parte, no lo que salió el mes pasado.
    else if (wide && !semanticWithAi) fast.push(...indieSources());
    const fastDone = fast.length ? within(Promise.all(fast), 6000, signal) : Promise.resolve();

    // ── 2) Tu IA: cada canción se busca en YouTube Music en cuanto la escribe ──
    let aiJob: Promise<void> = Promise.resolve();
    if (ctx.ai) {
      progress(semanticWithAi ? 'Tu IA está interpretando tu petición y eligiendo canciones…' : 'Tu IA está eligiendo las canciones…');
      if (!semanticWithAi) {
        fastFallbackTimer = setTimeout(() => {
          if (aiRunning && !signal.aborted) {
            showFastWhileWaiting = true;
            emit();
          }
        }, 3500);
      }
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
              if (signal.aborted || rules.focused || semanticWithAi) return;
              // Son hallazgos de YouTube Music, no canciones que la IA haya propuesto: ella no sabe de dónde son.
              for (const q of meta.queries.slice(0, 2)) {
                aiQueries.push(searchJob(q, { countryHint: meta.countries[0], note: `Búsqueda sugerida por tu IA: «${q}»`, origin: 'ytm-search' }, perTarget + 6, true));
              }
            },
            onPick: (pick) => {
              const index = log.aiPicks++;
              aiSlots[index] = null;
              const lose = (why: WhyOut, found?: Track) => lostPicks.set(index, {
                track: found ?? {
                  id: `ai:${artistKeyOf(pick.artist)}:${songKey(pick.title)}`, artist: pick.artist, title: pick.title, album: pick.album, note: pick.why, origin: 'ai',
                  year: pick.year, estimatedYear: Boolean(pick.year), countryCode: pick.countryCode, countryUnchecked: Boolean(pick.countryCode), style: pick.genre, city: pick.city,
                },
                why,
              });
              // Con años escritos («2024 a 2026»), lo que la propia IA fecha fuera ni se busca.
              if (signal.aborted || isExcludedArtist(pick.artist)) return;
              if (pick.year && !rules.undatedOk && !rules.fitsDate(pick.year)) return void lose('year');
              if (strict.length && pick.countryCode && !strict.includes(pick.countryCode)) return void lose('country');
              // Hasta que aparezca en YouTube Music. Si la búsqueda termina antes, no se sabe.
              lose('unsure');
              resolving.push(
                slot(async () => {
                  if (signal.aborted) return;
                  const base = await resolveSong(pick.artist, pick.title);
                  if (signal.aborted) return;
                  if (!base) return void lose('missing');
                  lostPicks.delete(index);
                  if (isExcludedArtist(base.artist)) return;
                  const about = describeAiPick(pick);
                  const track: Track = {
                    ...base,
                    album: base.album || pick.album,
                    countryCode: strict.length ? base.countryCode : base.countryCode ?? pick.countryCode,
                    countryHint: pick.countryCode ?? base.countryHint ?? (strict.length === 1 ? strict[0] : undefined),
                    countryUnchecked: !strict.length && !base.countryCode && pick.countryCode ? true : base.countryUnchecked,
                    city: base.city ?? pick.city,
                    style: base.style ?? pick.genre,
                    ...(about ? { about, aboutSource: 'ai' as const } : {}),
                    // El año que recuerda el modelo no basta para descartar una canción que existe: si no
                    // cuadra con lo pedido, se ignora y decide la fecha del catálogo o del artista.
                    year: base.year || (rules.fitsDate(pick.year) ? pick.year : undefined),
                    estimatedYear: !base.year && Boolean(pick.year) && rules.fitsDate(pick.year),
                    bpm: base.bpm ?? pick.bpm,
                    bpmSource: base.bpm ? base.bpmSource : pick.bpm ? 'ai' : undefined,
                    instruments: base.instruments?.length ? base.instruments : pick.instruments,
                    instrumentsSource: base.instruments?.length ? base.instrumentsSource : pick.instruments?.length ? 'ai' : undefined,
                    note: pick.why,
                    origin: 'ai' as const,
                    certainty: aiCertainty(pick, base),
                  };
                  if (!dated(track)) return void lose('year', track);
                  if (ctx.exclude?.(track)) {
                    log.droppedKnown++;
                    return;
                  }
                  suggested.set(track, pick);
                  aiSlots[index] = track;
                  aiIds.add(track.id);
                  log.aiVerified++;
                  if (needsIdentity) requestIdentity([track], AI_IDENTITY_LIMIT);
                  checkCrates([track]);
                  progress(`Tu IA va eligiendo: ${log.aiVerified} canciones encontradas…`);
                  emit();
                }),
              );
            },
          });
        } catch (error) {
          errors.push(error);
        }
        // Margen suficiente para no descartar resoluciones recién llegadas al final del stream (respeta cancelación).
        await within(Promise.all(resolving), 10_000, signal);
        aiRunning = false;
        clearTimeout(fastFallbackTimer);
        check(signal);
        // ¿Faltan canciones (o la IA falló)? En consultas semánticas solo se rellena si la IA devolvió 0 canciones.
        const need = count - finalize().length;
        if (need > 0 && (!semanticWithAi || log.aiVerified === 0)) {
          progress('Completando la selección…');
          if (needsIdentity) requestIdentity(allGroups().flat());
          const fallbackJobs = semanticWithAi ? [...aiQueries, ...runFastQueries()] : [...aiQueries, ...(need > count / 3 || !log.aiVerified ? wideSources() : [])];
          await within(Promise.all(fallbackJobs), 4500, signal);
        }
        emit();
      })();
    }

    await aiJob;
    // Los trabajos generales ya están en curso. No esperar por ellos si la lista está completa.
    if (!ctx.ai || finalize().filter((t) => !t.popularityUnchecked).length < count) await fastDone;
    check(signal);
    aiRunning = false;

    const collectFameDoubts = () => {
      if (criteria.popularity === 'any') return [] as string[];
      const pool = candidates(true).pool.filter((t) => !avoids(t, avoid) && !named(t));
      const seen = artistViews(allGroups().flat());
      const limit = artistLimit(criteria.popularity);
      const doubts = new Map<string, string>();
      // Primero quienes no tienen visitas; después, los que encajan pero podrían ser subidas de artistas famosos.
      const ordered = [...pool.filter((t) => t.views === undefined), ...pool.filter((t) => t.views !== undefined)];
      for (const t of ordered) {
        const key = artistKeyOf(t.artist);
        if (fame?.has(key)) continue;
        const cached = cachedFame(key);
        if (cached !== undefined) {
          if (cached >= 0) (fame ??= new Map()).set(key, cached);
          continue;
        }
        const max = seen.get(key);
        const doubt = criteria.popularity === 'known'
          ? t.views === undefined && (max === undefined || max < (popularityInfo('known').min ?? 0))
          : (max === undefined || max <= limit) && (t.views === undefined || aiFits(t, criteria.popularity));
        if (doubt && !doubts.has(key)) doubts.set(key, (t.artist.split(',')[0] ?? t.artist).trim());
      }
      log.fameChecked = fame?.size ?? 0;
      return [...doubts.values()].slice(0, Math.min(36, count * 2 + 4));
    };

    // ── 2b) País + popularidad inicial en paralelo (con tiempo máximo) ──
    const initialDoubts = collectFameDoubts();
    let fameParallel: Promise<void> = Promise.resolve();
    if (initialDoubts.length) {
      fame ??= new Map<string, number>();
      fameParallel = within(probeArtistFame(bridge, initialDoubts, signal, fame, references), 2500, signal).then(() => {
        log.fameChecked = fame!.size;
      });
    }
    if (needsIdentity) {
      flushIdentities();
      const pending = [...queued].filter((k) => !identities.has(k)).length;
      if (pending > 0) progress(`Comprobando datos de ${pending} artistas en los catálogos…`);
      // No esperar a comprobar a todos si ya hay de sobra comprobados (margen para la popularidad).
      const margin = criteria.popularity === 'any' ? count : count * 2;
      const enough = () => merged((t) => !strict.length || verdict(t) === 'ok').length >= margin;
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
    } else {
      // Los descartes por fama también pueden dejar huecos que completar con otras fuentes.
      await fameParallel;
      check(signal);
    }

    await Promise.all(checkingPast);
    // ── 2c) Faltan canciones: más fuentes antes de rendirse ──
    // Los filtros (país, época, popularidad) suelen dejar fuera la mayoría de lo que trae una
    // búsqueda general. En consultas semánticas con IA ya resuelta, no se rellena con búsquedas
    // literales ni radios genéricas que traen canciones ajenas al criterio pedido.
    if (finalize(true).length < count && !signal.aborted && (!semanticWithAi || log.aiVerified === 0)) {
      inPhase2c = true;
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
        // Antes de rellenar con lo dudoso, más artistas que sí dicen de dónde son y qué hacen.
        jobs.push(...indieSources(true));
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
        // Las listas adicionales también pueden tener rarezas después de los primeros éxitos.
        if (leftovers.length && finalize(true).length < count) {
          for (const rest of leftovers.splice(0)) push(rest);
        }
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
      await within(probeArtistFame(bridge, remainingDoubts, signal, fame, references), 2500, signal);
      log.fameChecked = fame.size;
    }
    // ── 3b) Faltan comprobadas y los catálogos aún están respondiendo: unos segundos más valen la
    // pena, porque lo que quede sin responder saldría con «?» o no saldría. ──
    const certain = () => finalize(true).filter((t) => !t.countryUnchecked).length;
    if (needsIdentity && certain() < count && [...queued].some((k) => !identities.has(k))) {
      progress('Comprobando los últimos artistas en los catálogos…');
      flushIdentities();
      await within(Promise.race([identifying, waitUntilEnough(() => certain() >= count)]), 4000, signal);
      check(signal);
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

  await Promise.all(checkingPast);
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
  // Faltan canciones y hay candidatas que nadie pudo comprobar (MusicBrainz caído o lento):
  // completar solo con evidencia estricta de fecha (si el período es explícito), sin canales ni
  // contradicciones, y marcando el país como sin comprobar en vez de borrarlo en silencio.
  if (needsIdentity && tracks.length < count && !ctx.signal?.aborted) {
    const shown = new Set(tracks.map((t) => t.id));
    const seen = knownViews();
    // Si los catálogos respondieron, lo dudoso no pasa de una de cada cuatro (o de tantas como haya
    // comprobadas). Solo con los catálogos caídos se completa toda la selección, y avisada.
    const names = new Set(allGroups().flat().map((t) => identityKey(t.artist)));
    const answered = [...names].filter((k) => identities.get(k)).length;
    const down = answered < names.size * 0.3;
    const rescueFits = (t: Track) => {
      const identity = chooseTrackIdentity(t, strict);
      const known = identity?.ambiguous ? undefined : identity?.identity;
      const pick = suggested.get(t);
      if (known && !rules.fitsArtist(known, Boolean(pick), pick?.debut)) return false;
      if (!known && pick?.debut && rules.formed && !rules.fitsArtist(undefined, true, pick.debut)) return false;
      return true;
    };
    const rescue = allGroups().flat().filter((t) =>
      !shown.has(t.id) &&
      unanswered(t) &&
      isSong(t) &&
      // Que se parezca a una canción del país no la hace del país. Con bastantes ya comprobadas, tampoco vale
      // rellenar con lo que solo coincide en las palabras («Icelandic Arpeggios»).
      !(strict.length && t.origin === 'ytm-radio') &&
      !(strict.length && t.origin === 'ytm-search' && !suggested.has(t) && tracks.length >= count / 3) &&
      // Una celebridad mundial de la que nada dice que sea de allí casi nunca lo es.
      !(strict.length && !suggested.has(t) && (t.views ?? 0) > 20_000_000) &&
      // Con los catálogos caídos nadie puede acreditar el género: se admite lo encontrado, avisado,
      // salvo lo que solo salió por llamarse como el género («Hip Hop Life», «Tropicália»).
      (fitsScene(t) || (down && !identities.get(identityKey(t.artist)) && !namesGenre(t))) &&
      dated(t) &&
      !avoids(t, avoid) &&
      !established(t, seen) &&
      !(strict.length && t.countryCode && !strict.includes(t.countryCode)) &&
      !looksLikeChannel(t.artist, near) &&
      !(foreign && !suggested.has(t)) &&
      !(strict.length && !suggested.has(t) && namesOtherCountry(t.title, strict)) &&
      (suggested.has(t) || !strict.length || !namesPlace(t)) &&
      rescueFits(t));
    // No agotar el cupo con éxitos que se descartarían después, ni repetir títulos o artistas
    // ya incluidos en la selección por encima de su límite.
    const fitting = applyPopularity(rescue, criteria.popularity, rescue.length, seen).kept;
    // Primero lo que tiene algún respaldo. Un vídeo subido por cualquiera, o una canción que casi nadie
    // ha oído y solo salió por sus palabras, entra apenas para no dejar la selección vacía.
    const loose = (t: Track) => !suggested.has(t) && (t.kind === 'video' || (t.origin === 'ytm-search' && t.views !== undefined && t.views < 1000));
    const solid = fitting.filter((t) => !loose(t));
    const spare = Math.max(0, Math.ceil(count / 4) - tracks.length - mergeResults([[...tracks, ...solid]], count, perArtist).filter((t) => !shown.has(t.id)).length);
    const eligible = strict.length ? [...solid, ...fitting.filter(loose).slice(0, spare)] : fitting;
    const doubtful = tracks.filter((t) => t.countryUnchecked).length;
    const quota = Math.floor(count / 4);
    // En una región, lo que nadie comprobó suele ser del resto del país: sin nada mejor, y solo entonces.
    const allowed = region && tracks.length > doubtful ? 0 : down ? count : scene?.genres.length ? quota : Math.max(quota, tracks.length - doubtful);
    const remaining = Math.max(0, Math.min(count - tracks.length, strict.length ? allowed - doubtful : count));
    const extra = mergeResults([[...tracks, ...eligible]], count, perArtist)
      .filter((t) => !shown.has(t.id))
      .slice(0, remaining)
      .map((t) => ({ ...t, countryUnchecked: strict.length ? true : t.countryUnchecked }));
    log.unchecked = extra.length;
    tracks = ranked([...tracks, ...extra]);
  }
  log.found = tracks.length;
  log.spotify = tracks.filter((t) => t.spotifyUri).length;
  log.estimated = tracks.filter((t) => t.estimatedYear).length;
  log.undated = rules.released ? tracks.filter((t) => !t.year).length : 0;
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
    log.verified = tracks.filter((t) => !t.countryUnchecked && strict.includes(t.countryCode ?? '')).length;
    log.wikidataVerified = tracks.filter((t) => !t.countryUnchecked && t.countrySource === 'wikidata' && strict.includes(t.countryCode ?? '')).length;
    log.indieVerified = tracks.filter((t) => !t.countryUnchecked && t.countrySource === 'bandcamp' && strict.includes(t.countryCode ?? '')).length;
    log.unverified = tracks.length - log.verified;
  }
  log.selection = summarizeSelection(
    tracks.map((t) => chooseTrackIdentity(t, strict.length ? strict : t.countryHint ? [t.countryHint] : [])),
    strict,
    region?.label ?? log.where,
  );
  if (!tracks.length && errors.length && !allGroups().flat().length) throw errors[0];
  return { tracks, log, leftOut: leftOut(tracks) };
}

/** «Ciudades: Santiago (6), Concepción (2). Estilos: rock (5)… Bandas formadas entre 1969 y 2015.» */
export function summarizeSelection(chosen: Array<{ identity: ArtistIdentity; certain: boolean; ambiguous?: boolean } | undefined>, strict: string[] = [], place?: string): string {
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
    const countryObj = countryByCode(identity.countryCode ?? '');
    const country = certain ? countryObj?.name : undefined;
    if (country) countries.set(country, (countries.get(country) ?? 0) + 1);
    const areaNorm = identity.area ? normalize(identity.area) : '';
    const isCountryName =
      !areaNorm ||
      (countryObj && (areaNorm === normalize(countryObj.name) || areaNorm === normalize(countryObj.nameEn) || normalize(countryObj.name).includes(areaNorm) || normalize(countryObj.nameEn).includes(areaNorm)));
    if (identity.area && !isCountryName) {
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
    const where = place ?? strict.map((c) => countryByCode(c)?.name ?? c).join(' y ');
    const verified = known.filter((c) => c.certain && strict.includes(c.identity.countryCode ?? ''));
    const sources = [...new Set(verified.map((c) => ({ wikidata: 'Wikidata', musicbrainz: 'MusicBrainz', bandcamp: 'Bandcamp', discogs: 'Discogs' })[identitySource(c.identity)]))];
    parts.push(`${verified.length} de ${total} artistas tienen su origen en ${where} comprobado en ${sources.join(' y ') || 'los catálogos'}.`);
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
  if (log.undated) parts.push(`En ${log.undated} ${log.undated === 1 ? 'canción' : 'canciones'} no consta el año, pero su artista estaba en actividad en esa época.`);
  if (log.estimated) parts.push('Los años con «?» son estimaciones de la IA.');
  if (log.emergingFrom) parts.push(`Para artistas emergentes consideré proyectos iniciados desde ${log.emergingFrom}.`);
  if (log.spotify) parts.push(`Encontré ${log.spotify} de estas grabaciones en Spotify.`);
  if (log.spotifyProblem) parts.push(`No pude usar Spotify en esta búsqueda (${log.spotifyProblem.replace(/[.\s]+$/, '')}).`);
  if (log.strict.length) {
    const where = log.place ?? log.where ?? log.strict.map((code) => countryByCode(code)?.name ?? code).join(' y ');
    const wikidata = log.wikidataVerified ?? 0;
    const own = log.indieVerified ?? 0;
    const musicbrainz = log.verified - wikidata - own;
    parts.push(
      [
        musicbrainz ? `Según MusicBrainz, ${musicbrainz} ${musicbrainz === 1 ? 'canción es' : 'canciones son'} de artistas ${ofPlace(where)}.` : '',
        wikidata ? `Según Wikidata, ${wikidata} ${wikidata === 1 ? 'canción es' : 'canciones son'} de artistas ${ofPlace(where)}.` : '',
        own ? `En ${own}, el propio artista dice en Bandcamp que es de allí.` : '',
        log.droppedOtherCountry
          ? `Descarté ${log.droppedOtherCountry} ${log.droppedOtherCountry === 1 ? 'artista' : 'artistas'} de otros ${log.place ? 'lugares' : 'países'}${log.droppedExamples.length ? ` (${log.droppedExamples.join(', ')})` : ''}.`
          : '',
        log.droppedUnsure
          ? `También dejé fuera ${log.droppedUnsure} ${log.droppedUnsure === 1 ? 'canal o vídeo' : 'canales o vídeos'} sin un artista que se pudiera comprobar.`
          : '',
        log.unverified ? `En ${log.unverified} ${log.unverified === 1 ? 'canción' : 'canciones'} el origen sigue sin confirmar y aparece con «?».` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
  if (log.unchecked && !log.strict.length) parts.push(`Faltan datos de los catálogos para comprobar la época o el tipo de artista en ${log.unchecked} ${log.unchecked === 1 ? 'canción' : 'canciones'}.`);
  if (log.requested && log.found !== undefined && log.found < log.requested) {
    const checked = log.strict.length ? log.verified : Math.max(0, log.found - log.unchecked);
    parts.push(`Encontré ${log.found} de ${log.requested} canciones${log.strict.length || log.period ? ` (${checked} de ${log.requested} con evidencia)` : ''}.`);
  }
  if (log.foreign && log.found) parts.push(log.aiVerified
    ? `Que el estilo sea de ${log.foreign} lo dicen el título, el disco, la lista o tu IA: los catálogos no lo anotan canción por canción.`
    : `Que sea el estilo de ${log.foreign} lo dicen el título, el disco o la lista: sin tu IA puede colarse la variante de otro país.`);
  if (log.aiVerified) parts.push(`Tu IA propuso ${log.aiPicks} canciones y comprobé que ${log.aiVerified} existen en el catálogo.`);
  if (log.queries.length) parts.push(`Busqué ${log.queries.slice(0, 3).map((q) => `«${q}»`).join(', ')} en YouTube Music.`);
  if (log.playlists.length) parts.push(`Tomé canciones de ${log.playlists.length === 1 ? 'una lista armada' : 'listas armadas'} por personas (${log.playlists.slice(0, 2).map((p) => `«${p}»`).join(', ')}).`);
  if (log.catalog?.length) parts.push(`Elegí músicos de ${log.catalog.filter(Boolean).slice(0, 2).join(' y ') || 'ese estilo'} en el catálogo que trae la app, hecho con Wikidata.`);
  if (log.atlas.length) parts.push(`Consulté MusicBrainz, un atlas abierto de artistas, para encontrar músicos reales${log.atlas[0] ? ` de ${log.atlas.filter(Boolean).slice(0, 2).join(' y ')}` : ''}${c.decade ? ` activos en los años ${c.decade.slice(2)}` : ''}.`);
  if (log.wikidataAtlas?.length) parts.push(`Consulté Wikidata por género y país para encontrar artistas de ${log.wikidataAtlas.filter(Boolean).slice(0, 2).join(' y ')}.`);
  const pop = popularityInfo(c.popularity);
  if (c.popularity !== 'any') parts.push(`Me quedé con lo que suena a «${pop.label.toLowerCase()}» (${pop.hint.toLowerCase()} en YouTube)${log.droppedByPopularity ? ` y dejé fuera ${log.droppedByPopularity} demasiado ${c.popularity === 'known' ? 'poco conocidas' : 'conocidas'}` : ''}.`);
  if (log.fameChecked) parts.push(`De ${log.fameChecked} artistas miré cuántos oyentes o suscriptores tienen en YouTube Music.`);
  if (log.soundUnchecked) parts.push('Ningún catálogo dice qué instrumentos suenan: sin tu IA, busqué lo que suele sonar en su lugar y puede colarse alguno.');
  if (log.droppedByAvoid) parts.push(`Quité ${log.droppedByAvoid} cuyo título nombraba lo que no querías.`);
  if (log.droppedKnown) parts.push(`Dejé fuera ${log.droppedKnown} de artistas que ya están en tu historial, favoritas o listas.`);
  parts.push('Descarté mezclas largas, karaokes, tutoriales y música de fondo genérica.');
  return parts.join(' ');
}
