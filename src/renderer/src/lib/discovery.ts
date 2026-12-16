import type { AtlasBridge } from '@shared/bridge';
import type { AccountsState, MusicBrainzArtist, Track } from '@shared/types';
import { normalize, overlap, shuffle, trackKey } from '@shared/text';
import { COUNTRIES, continentInfo, countriesIn, countryByCode, type ContinentCode } from '@/data/countries';
import { SCENES, randomSceneSeeds, type Scene } from '@/data/scenes';
import { MOODS, styleByLabel, type StyleOption } from '@/data/styles';

/**
 * Motor de descubrimiento sin claves:
 *  - YouTube Music (con tu sesión): canciones, vídeos y listas de la comunidad.
 *  - MusicBrainz (base abierta): artistas reales por país, género y época → su canción en YouTube Music.
 *  - Spotify (si lo conectas): búsqueda en tu cuenta.
 *  - IA local (si tienes Ollama): ideas a partir de una frase, verificadas en YouTube Music.
 */

export type Engine = 'auto' | 'atlas' | 'youtube' | 'spotify' | 'ai';

export interface Criteria {
  prompt: string;
  continent: ContinentCode | '';
  countryCode: string;
  /** Escena concreta del país (etiqueta de `SCENES`), p. ej. «Cumbia amazónica». */
  scene: string;
  style: string;
  decade: string;
  mood: string;
  count: number;
  engine: Engine;
}

export const EMPTY_CRITERIA: Criteria = {
  prompt: '',
  continent: '',
  countryCode: '',
  scene: '',
  style: '',
  decade: '',
  mood: '',
  count: 20,
  engine: 'auto',
};

export const ENGINES: Array<{ id: Engine; label: string; hint: string }> = [
  { id: 'auto', label: 'Mezcla', hint: 'YouTube Music + atlas de artistas + listas de la comunidad' },
  { id: 'atlas', label: 'Atlas', hint: 'Artistas reales del país y época (MusicBrainz), sonando en YouTube Music' },
  { id: 'youtube', label: 'YouTube Music', hint: 'Solo búsquedas y listas de YouTube Music con tu cuenta' },
  { id: 'spotify', label: 'Spotify', hint: 'Busca en Spotify con tu cuenta y reproduce vía YouTube Music' },
  { id: 'ai', label: 'IA local', hint: 'Ideas de tu IA local (Ollama), verificadas en YouTube Music' },
];

export interface DiscoveryContext {
  bridge: AtlasBridge;
  accounts: AccountsState;
  signal?: AbortSignal;
  /** Modelo preferido de la IA local. */
  aiModel?: string;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
}

interface Target {
  countryCode?: string;
  scene?: Scene;
}

class Cancelled extends Error {}

function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new Cancelled('cancelado');
}

export function hasAnyFilter(c: Criteria): boolean {
  return Boolean(c.prompt.trim() || c.continent || c.countryCode || c.scene || c.style || c.decade || c.mood);
}

export function describeCriteria(c: Criteria): string {
  const parts: string[] = [];
  if (c.prompt.trim()) parts.push(`“${c.prompt.trim()}”`);
  if (c.style) parts.push(c.style);
  else if (c.scene && c.countryCode) parts.push(c.scene);
  const country = countryByCode(c.countryCode);
  if (country) parts.push(country.name);
  else if (c.continent) parts.push(continentInfo(c.continent)?.label ?? c.continent);
  if (c.decade) parts.push(`años ${c.decade.slice(2)}`);
  const mood = MOODS.find((m) => m.id === c.mood);
  if (mood) parts.push(mood.label.toLowerCase());
  return parts.join(' · ') || 'Sorpresa del mundo';
}

/** Elige países/escenas a explorar según los filtros. */
function pickTargets(c: Criteria, random: () => number): Target[] {
  if (c.countryCode) {
    const scenes = SCENES[c.countryCode] ?? [];
    const chosen = c.style ? undefined : scenes.find((scene) => scene.label === c.scene);
    if (chosen) return [{ countryCode: c.countryCode, scene: chosen }];
    if (c.style || c.prompt.trim()) return [{ countryCode: c.countryCode }];
    // Sin estilo: recorre 2-3 escenas del país para dar variedad.
    const picked = shuffle(scenes, random).slice(0, 3);
    return picked.length ? picked.map((scene) => ({ countryCode: c.countryCode, scene })) : [{ countryCode: c.countryCode }];
  }
  if (c.continent) {
    const pool = countriesIn(c.continent);
    const withScenes = pool.filter((p) => SCENES[p.code]);
    const chosen = shuffle(withScenes.length >= 4 ? withScenes : pool, random).slice(0, 5);
    return chosen.map((country) => ({
      countryCode: country.code,
      scene: c.style || c.prompt.trim() ? undefined : shuffle(SCENES[country.code] ?? [], random)[0],
    }));
  }
  if (c.prompt.trim()) return [{}];
  if (c.style) {
    // Un estilo sin lugar: lo buscamos en varios países distintos.
    const chosen = shuffle(COUNTRIES.filter((x) => SCENES[x.code]), random).slice(0, 4);
    return [{}, ...chosen.map((country) => ({ countryCode: country.code }))];
  }
  return randomSceneSeeds(c.decade || c.mood ? 4 : 6, random).map(({ countryCode, scene }) => ({ countryCode, scene }));
}

function buildQuery(c: Criteria, target: Target, style?: StyleOption): string {
  const country = countryByCode(target.countryCode);
  const mood = MOODS.find((m) => m.id === c.mood);
  const parts: string[] = [];
  if (c.prompt.trim()) parts.push(c.prompt.trim());
  if (style) parts.push(style.query);
  else if (target.scene) parts.push(target.scene.query);
  // Las escenas ya llevan el gentilicio; con estilo (o frase sin escena) añadimos el país.
  if (country && (style || !target.scene)) parts.push(country.name);
  if (c.decade) parts.push(`${c.decade}s`);
  if (mood) parts.push(mood.words.split(' ')[0]);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** Descarta mezclas de una hora, karaokes, tutoriales y compilados: queremos canciones. */
const NOT_A_SONG =
  /(?<![\p{L}\p{N}])(backing ?track|karaoke|tutorial|lesson|clase de|c[oó]mo tocar|full album|[aá]lbum completo|disco completo|megamix|mix|enganchados|compilado|compilation|grandes [eé]xitos|greatest hits|1 hora|1 hour|vol\.? ?\d+)(?![\p{L}\p{N}])/iu;

export function isSingleTrack(track: Track): boolean {
  if (track.durationSec && (track.durationSec > 15 * 60 || track.durationSec < 40)) return false;
  return !NOT_A_SONG.test(track.title);
}

function annotate(tracks: Track[], extra: Partial<Track>): Track[] {
  return tracks.map((t) => ({ ...t, ...Object.fromEntries(Object.entries(extra).filter(([k, v]) => v !== undefined && !(k === 'countryCode' && t.countryCode))) }));
}

/** Busca en YouTube Music la mejor coincidencia para artista + título. */
export async function resolveOnYouTube(bridge: AtlasBridge, artist: string, title: string): Promise<Track | null> {
  const results = (await bridge.ytm.search(`${artist} ${title}`, { limit: 8 })).filter(isSingleTrack);
  const scored = results
    .map((r) => ({ r, score: overlap(title, r.title) * 0.55 + overlap(artist, r.artist) * 0.35 + (r.kind === 'song' ? 0.1 : 0) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 0.45) return null;
  return best.r;
}

/** Canción representativa de un artista de MusicBrainz en YouTube Music. */
async function trackForArtist(bridge: AtlasBridge, artist: MusicBrainzArtist): Promise<Track | null> {
  const results = (await bridge.ytm.search(artist.name, { limit: 8 })).filter(isSingleTrack);
  const key = normalize(artist.name);
  const match =
    results.find((r) => normalize(r.artist) === key) ??
    results.find((r) => overlap(artist.name, r.artist) >= 0.67) ??
    results.find((r) => overlap(artist.name, `${r.artist} ${r.title}`) >= 0.99);
  return match ?? null;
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
        const artistKey = normalize(t.artist.split(',')[0]);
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

export async function discover(criteria: Criteria, ctx: DiscoveryContext, random: () => number = Math.random): Promise<Track[]> {
  const { bridge, signal } = ctx;
  const count = Math.max(5, Math.min(criteria.count || 20, 60));
  const style = styleByLabel(criteria.style);
  const groups: Track[][] = [];
  const errors: unknown[] = [];
  const progress = (m: string) => ctx.onProgress?.(m);
  const emit = () => ctx.onPartial?.(mergeResults(groups, count, count <= 12 ? 1 : 2));
  const push = (tracks: Track[]) => {
    if (tracks.length) {
      groups.push(tracks);
      emit();
    }
  };
  const safely = async (label: string, job: () => Promise<void>) => {
    try {
      check(signal);
      await job();
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      errors.push(error);
      console.warn(`[descubrir] ${label}`, error);
    }
  };

  const engine = criteria.engine;
  const targets = pickTargets(criteria, random);
  const perTarget = Math.ceil((count * 1.6) / Math.max(1, targets.length));
  const desktop = bridge.platform === 'desktop';

  try {
    // ── IA local ──
    if (engine === 'ai') {
      const intent = [criteria.prompt, style?.label, countryByCode(criteria.countryCode)?.name, continentInfo(criteria.continent || undefined)?.label, criteria.decade && `años ${criteria.decade}`]
        .filter(Boolean)
        .join(', ') || 'rarezas musicales de todo el mundo';
      progress('Pidiendo ideas a tu IA local…');
      const ideas = await bridge.ai.suggest(intent, count + 6, ctx.aiModel);
      progress(`Verificando ${ideas.length} ideas en YouTube Music…`);
      await mapLimit(ideas, 4, async (idea) => {
        await safely('ia', async () => {
          const found = desktop ? await resolveOnYouTube(bridge, idea.artist, idea.title) : null;
          const base: Track = found ?? { id: trackKey(idea.artist, idea.title), title: idea.title, artist: idea.artist };
          push([{ ...base, countryCode: idea.countryCode ?? base.countryCode, year: idea.year ?? base.year, style: idea.style, note: idea.note, origin: 'ai' }]);
        });
      }, signal);
    }

    // ── Spotify ──
    if (engine === 'spotify' || (engine === 'auto' && ctx.accounts.spotify.connected && criteria.prompt.trim())) {
      await safely('spotify', async () => {
        progress('Buscando en tu Spotify…');
        const parts = [criteria.prompt.trim(), style?.query, countryByCode(criteria.countryCode)?.name].filter(Boolean);
        let q = parts.join(' ') || randomSceneSeeds(1, random)[0].scene.query;
        if (criteria.decade) q += ` year:${criteria.decade}-${Number(criteria.decade) + 9}`;
        const found = await bridge.spotify.search(q, Math.min(50, count + 10));
        push(annotate(shuffle(found, random), { countryHint: criteria.countryCode || undefined, style: style?.label, note: 'Encontrada en Spotify' }));
      });
    }

    if (engine === 'auto' || engine === 'youtube' || engine === 'atlas') {
      for (const target of targets) {
        check(signal);
        const country = countryByCode(target.countryCode);
        const where = country ? `${country.flag} ${country.name}` : 'el mundo';
        const query = buildQuery(criteria, target, style);
        const sceneLabel = style?.label ?? target.scene?.label;
        const jobs: Array<Promise<void>> = [];

        // 1) Búsqueda directa en YouTube Music
        if (engine !== 'atlas' && desktop) {
          jobs.push(
            safely('ytm', async () => {
              progress(`Buscando “${query}” en YouTube Music…`);
              const found = (await bridge.ytm.search(query, { limit: perTarget + 10 })).filter(isSingleTrack);
              push(annotate(shuffle(found, random).slice(0, perTarget + 2), {
                countryHint: target.countryCode,
                style: sceneLabel,
                note: `Encontrada buscando «${query}» en YouTube Music`,
                origin: 'ytm-search',
              }));
            }),
          );
          // 2) Listas de la comunidad: curadores humanos, oro para rarezas.
          jobs.push(
            safely('listas', async () => {
              const lists = await bridge.ytm.searchPlaylists(query, 3);
              const list = shuffle(lists.slice(0, 3), random)[0];
              if (!list) return;
              progress(`Escuchando la lista “${list.title}”…`);
              const tracks = (await bridge.ytm.playlistTracks(list.id, 60)).filter(isSingleTrack);
              push(annotate(shuffle(tracks, random).slice(0, Math.max(3, Math.ceil(perTarget / 2))), {
                countryHint: target.countryCode,
                style: sceneLabel,
                note: `De la lista «${list.title}»`,
                origin: 'ytm-playlist',
              }));
            }),
          );
        }

        // 3) Atlas de artistas (MusicBrainz) → su canción en YouTube Music
        const tags = style?.tags ?? target.scene?.tags ?? [];
        if ((engine === 'auto' || engine === 'atlas') && (target.countryCode || tags.length)) {
          jobs.push(
            safely('atlas', async () => {
              progress(`Consultando el atlas de artistas de ${where}…`);
              const decade = Number(criteria.decade);
              const artists = await bridge.musicbrainz.artists({
                countryCode: target.countryCode,
                tags: tags.slice(0, 2),
                beginFrom: decade ? decade - 15 : undefined,
                beginTo: decade ? decade + 9 : undefined,
                limit: 60,
              });
              const usable = shuffle(artists.filter((a) => a.name.length < 60), random).slice(0, engine === 'atlas' ? perTarget + 3 : Math.ceil(perTarget / 2) + 1);
              if (!desktop) {
                push(usable.map((a) => ({
                  id: `mb:${a.id}`,
                  title: a.tags[0] ? `Escuchar (${a.tags[0]})` : 'Escuchar',
                  artist: a.name,
                  countryCode: a.countryCode ?? target.countryCode,
                  year: a.begin?.slice(0, 4),
                  style: sceneLabel ?? a.tags[0],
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
                  style: sceneLabel ?? artist.tags[0],
                  note: [artist.area ?? country?.name, artist.begin && `activo desde ${artist.begin.slice(0, 4)}`, artist.tags.slice(0, 2).join(', ')]
                    .filter(Boolean)
                    .join(' · '),
                  origin: 'musicbrainz' as const,
                } satisfies Track;
              }, signal);
              push(resolved.filter((t): t is NonNullable<typeof t> => t !== null));
            }),
          );
        }
        await Promise.all(jobs);
      }
    }
  } catch (error) {
    if (error instanceof Cancelled) return mergeResults(groups, count);
    throw error;
  }

  const merged = mergeResults(groups, count, count <= 12 ? 1 : 2);
  if (merged.length === 0 && errors.length) throw errors[0];
  return merged;
}
