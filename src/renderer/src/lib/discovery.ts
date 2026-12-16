import type { AtlasBridge } from '@shared/bridge';
import type { AccountsState, AiPlan, MusicBrainzArtist, Popularity, Track } from '@shared/types';
import { normalize, overlap, shuffle, trackKey } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES, type Scene } from '@/data/scenes';
import type { Interpretation } from './interpret';

/**
 * Motor de exploración sin claves.
 *
 * Una exploración nace de una frase («rock con zampoñas»), de un lugar del mapa o del azar.
 * Fuentes, de la más rápida a la más lenta:
 *  1. YouTube Music (con tu sesión): búsquedas y listas armadas por personas.
 *  2. MusicBrainz (base abierta): artistas reales del país/estilo/época → su canción en YouTube Music.
 *  3. Tu IA (si conectaste Claude, ChatGPT, Gemini u Ollama): canciones concretas, verificadas una a una.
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

/** Busca en YouTube Music la mejor coincidencia para artista + título. */
export async function resolveOnYouTube(bridge: AtlasBridge, artist: string, title: string): Promise<Track | null> {
  const results = (await bridge.ytm.search(`${artist} ${title}`, { limit: 8 })).filter(isSingleTrack);
  const scored = results
    .map((r) => ({ r, score: overlap(title, r.title) * 0.55 + overlap(artist, `${r.artist} ${r.title}`) * 0.35 + (r.kind === 'song' ? 0.1 : 0) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 0.45) return null;
  return best.r;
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
}

export interface DiscoveryContext {
  bridge: AtlasBridge;
  accounts: AccountsState;
  signal?: AbortSignal;
  /** Interpretación sin IA de la frase (si hay frase). */
  interpretation?: Interpretation | null;
  /** Plan de tu IA: llega más tarde, se espera después de las fuentes rápidas. */
  plan?: Promise<AiPlan | null>;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  /** Deja fuera pistas (p. ej. artistas que ya escuchaste, para «Absolutamente nuevo»). */
  exclude?: (track: Track) => boolean;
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
  const log: DiscoveryLog = { queries: [], playlists: [], atlas: [], aiPicks: 0, aiVerified: 0, droppedByPopularity: 0, droppedByAvoid: 0, fameChecked: 0, droppedKnown: 0 };
  let fame: Map<string, number> | undefined;
  let avoid = interp?.avoid ?? [];

  /** Grupos priorizados (IA) y normales (búsquedas). */
  const front: Track[][] = [];
  const groups: Track[][] = [];
  const errors: unknown[] = [];
  const progress = (m: string) => ctx.onProgress?.(m);
  const perArtist = count <= 12 ? 1 : 2;

  const finalize = (): Track[] => {
    const all = mergeResults([...front, ...groups], count * 3, perArtist);
    const clean = all.filter((t) => !avoids(t, avoid));
    log.droppedByAvoid = all.length - clean.length;
    const { kept, dropped } = applyPopularity(clean, criteria.popularity, count, fame);
    log.droppedByPopularity = dropped;
    return kept.slice(0, count);
  };
  const emit = () => ctx.onPartial?.(finalize());
  const push = (incoming: Track[], priority = false) => {
    const tracks = ctx.exclude ? incoming.filter((t) => !ctx.exclude!(t)) : incoming;
    log.droppedKnown += incoming.length - tracks.length;
    if (!tracks.length) return;
    (priority ? front : groups).push(tracks);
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
      progress(`Buscando «${query}» en YouTube Music…`);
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
      if (!desktop) {
        push(usable.map((a) => ({
          id: `mb:${a.id}`,
          title: a.tags[0] ? `Escuchar (${a.tags[0]})` : 'Escuchar',
          artist: a.name,
          countryCode: a.countryCode ?? target.countryCode,
          year: a.begin?.slice(0, 4),
          style: target.label ?? a.tags[0],
          note: [a.area, a.begin && `desde ${a.begin.slice(0, 4)}`].filter(Boolean).join(' · '),
          origin: 'musicbrainz' as const,
        })));
        return;
      }
      const resolved = await mapLimit(usable, 4, async (artist) => {
        const track = await trackForArtist(bridge, artist).catch(() => null);
        if (!track) return null;
        return {
          ...track,
          countryCode: artist.countryCode ?? target.countryCode,
          style: target.label ?? artist.tags[0],
          note: [artist.area ?? country?.name, artist.begin && `activo desde ${artist.begin.slice(0, 4)}`, artist.tags.slice(0, 2).join(', ')].filter(Boolean).join(' · '),
          origin: 'musicbrainz' as const,
        } satisfies Track;
      }, signal);
      push(resolved.filter((t): t is NonNullable<typeof t> => t !== null));
    });

  try {
    // ── 1) Fuentes rápidas, en paralelo por objetivo ──
    const fast: Array<Promise<void>> = [];
    targets.forEach((target, i) => {
      const extra: Partial<Track> = { countryHint: target.countryCode, style: target.label, origin: 'ytm-search' };
      fast.push(searchJob(target.query, extra, perTarget + (wide ? 14 : 8)));
      if (i === 0 || criteria.popularity !== 'known') fast.push(playlistJob(target.query, extra, Math.max(4, Math.ceil(perTarget / 2))));
      if (target.countryCode || target.tags.length) fast.push(atlasJob(target, Math.ceil(perTarget / 2) + (wide ? 3 : 1)));
    });

    // Spotify (si está conectado y hay frase): otra mirada a la misma búsqueda.
    if (ctx.accounts.spotify.connected && criteria.text.trim()) {
      fast.push(
        safely('spotify', async () => {
          progress('Buscando en tu Spotify…');
          const q = targets[0]?.query ?? criteria.text;
          const found = await bridge.spotify.search(q, Math.min(40, count + 10));
          push(annotate(shuffle(found, random).slice(0, perTarget), { countryHint: targets[0]?.countryCode, note: `Encontrada en Spotify buscando «${q}»` }));
        }),
      );
    }

    // ── 2) Tu IA: canciones concretas, verificadas ──
    const aiJob = ctx.plan
      ? (async () => {
          progress('Tu IA está pensando la selección…');
          const plan = await ctx.plan!.catch((error) => {
            errors.push(error);
            return null;
          });
          check(signal);
          if (!plan) return;
          avoid = [...new Set([...avoid, ...plan.avoid])];
          log.aiPicks = plan.picks.length;
          progress(`Verificando ${plan.picks.length} canciones propuestas por tu IA…`);
          const verified = await mapLimit(plan.picks.slice(0, count + 8), 4, async (pick) => {
            const found = desktop ? await resolveOnYouTube(bridge, pick.artist, pick.title).catch(() => null) : null;
            if (!found && desktop) return null;
            const base: Track = found ?? { id: trackKey(pick.artist, pick.title), title: pick.title, artist: pick.artist };
            return { ...base, countryCode: pick.countryCode ?? base.countryCode, year: pick.year ?? base.year, note: pick.why, origin: 'ai' as const } satisfies Track;
          }, signal);
          const ok = verified.filter((t): t is NonNullable<typeof t> => t !== null);
          log.aiVerified = ok.length;
          push(ok, true);
          // Las búsquedas que sugiere la IA completan la selección.
          await Promise.all(
            plan.queries.slice(0, 2).map((q) =>
              searchJob(q, { countryHint: plan.countries[0], note: `Búsqueda sugerida por tu IA: «${q}»`, origin: 'ai' }, perTarget + 6, true),
            ),
          );
        })()
      : Promise.resolve();

    await Promise.all([...fast, aiJob]);

    // ── 3) Popularidad: comprueba a los artistas de los que no hay reproducciones ──
    // Una subida con pocas vistas no hace desconocido a un artista famoso: se mira su vídeo más visto.
    if (desktop && criteria.popularity !== 'any') {
      const pool = mergeResults([...front, ...groups], count * 3, perArtist).filter((t) => !avoids(t, avoid));
      const seen = new Map<string, number>();
      for (const t of pool) if (t.views !== undefined) seen.set(artistKeyOf(t.artist), Math.max(seen.get(artistKeyOf(t.artist)) ?? 0, t.views));
      const limit = artistLimit(criteria.popularity);
      const check = new Map<string, string>();
      for (const t of pool) {
        const key = artistKeyOf(t.artist);
        const max = seen.get(key);
        // En «conocida» basta con saber de quién no hay datos; en los demás, de todos los que aún parecen pequeños.
        const doubt = criteria.popularity === 'known' ? max === undefined : max === undefined || max <= limit;
        if (doubt && !check.has(key)) check.set(key, (t.artist.split(',')[0] ?? t.artist).trim());
      }
      if (check.size) {
        progress(`Comprobando qué tan conocidos son ${check.size} artistas…`);
        fame = await probeArtistFame(bridge, [...check.values()].slice(0, 36), signal);
        log.fameChecked = fame.size;
      }
    }
  } catch (error) {
    if (error instanceof Cancelled) return { tracks: finalize(), log };
    throw error;
  }

  const tracks = finalize();
  if (tracks.length === 0 && errors.length) throw errors[0];
  return { tracks, log };
}

/** Explica, sin IA, cómo se armó la selección. */
export function describeMethod(c: Criteria, log: DiscoveryLog): string {
  const parts: string[] = [];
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
