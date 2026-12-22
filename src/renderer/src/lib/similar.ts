import type { AtlasBridge } from '@shared/bridge';
import { normalize, shuffle } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { Popularity, Track } from '@shared/types';
import { artistLimit, audienceViews, resolveOnYouTube } from './discovery';
import { leadName } from './past';
import { isSingleTrack, looksLikeChannel } from './quality';

/**
 * Una lista parecida a otra (la que está abierta o la cola), con otros artistas y otras canciones. Se arma con
 * lo que YouTube Music pondría después de varias de sus canciones y con los artistas que comparten público.
 */
export interface SimilarOptions {
  bridge: AtlasBridge;
  /** La lista de partida: ni sus artistas ni sus canciones se repiten. */
  base: Track[];
  /** Lo que ya salió en un intento anterior. */
  shown?: Track[];
  count: number;
  popularity: Popularity;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  onPartial?: (tracks: Track[]) => void;
  random?: () => number;
}

export interface SimilarResult {
  tracks: Track[];
  seeds: string[];
}

const SEEDS = 10;
const PARALLEL = 4;
const RADIO = 40;

/** Público que admite cada nivel, en reproducciones del artista. */
function fits(views: number | undefined, popularity: Popularity): boolean {
  if (popularity === 'any') return true;
  if (views === undefined) return false;
  const floor = popularity === 'cult' ? artistLimit('hidden') : popularity === 'known' ? artistLimit('cult') : 0;
  return views >= floor && views <= artistLimit(popularity);
}

async function inTurns<T>(items: T[], signal: AbortSignal | undefined, work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let item = left.shift(); item !== undefined && !signal?.aborted; item = left.shift()) await work(item).catch(() => undefined);
  }));
}

/** Una canción por artista, repartidas por toda la lista. */
export function pickSeeds(base: Track[], random: () => number = Math.random): Track[] {
  const used = new Set<string>();
  return shuffle(base, random).filter((t) => {
    const key = normalize(leadName(t));
    return key && key !== 'desconocido' && !used.has(key) && used.add(key);
  }).slice(0, SEEDS);
}

export async function similarTo(options: SimilarOptions): Promise<SimilarResult> {
  const { bridge, base, shown = [], count, popularity, signal, onProgress, onPartial } = options;
  const random = options.random ?? Math.random;
  const banned = new Set([...base, ...shown].flatMap((t) => t.artist.split(',').map((a) => normalize(a))));
  const songs = new Set(base.map((t) => songKey(t.title)));
  const seeds = pickSeeds(base, random);
  const found = new Map<string, { track: Track; votes: number; luck: number }>();
  const welcome = (t: Track) => Boolean(t.videoId) && isSingleTrack(t) && !looksLikeChannel(t.artist) && !songs.has(songKey(t.title)) && !t.artist.split(',').some((a) => banned.has(normalize(a)));
  const add = (track: Track, why: string) => {
    if (!welcome(track)) return;
    const known = found.get(track.id);
    if (known) known.votes++;
    else found.set(track.id, { track: { ...track, note: why }, votes: 1, luck: random() });
  };
  const result = (): Track[] => {
    const ranked = [...found.values()].sort((a, b) => b.votes - a.votes || a.luck - b.luck);
    const picked: Track[] = [];
    // Primero una por artista; se repite alguno solo si no alcanza.
    for (const most of [1, 2]) {
      const used = new Map<string, number>();
      for (const t of picked) used.set(normalize(leadName(t)), (used.get(normalize(leadName(t))) ?? 0) + 1);
      for (const { track } of ranked) {
        if (picked.length >= count) return picked;
        const key = normalize(leadName(track));
        if (picked.includes(track) || (used.get(key) ?? 0) >= most) continue;
        used.set(key, (used.get(key) ?? 0) + 1);
        picked.push(track);
      }
    }
    return picked;
  };
  const show = () => found.size && !signal?.aborted && onPartial?.(result());

  if (popularity === 'any') {
    onProgress?.(`Buscando qué va bien con ${seeds.length} de sus artistas…`);
    await inTurns(seeds, signal, async (seed) => {
      const id = seed.videoId ?? (await resolveOnYouTube(bridge, leadName(seed), seed.title))?.videoId;
      if (!id) return;
      for (const t of await bridge.ytm.radio(id, RADIO)) add({ ...t, origin: 'ytm-radio' }, `Va bien con «${seed.title}», de ${leadName(seed)}`);
      show();
    });
    return { tracks: result(), seeds: seeds.map(leadName) };
  }

  // Con un nivel de popularidad hace falta saber cuánta gente oye a cada artista: lo dicen sus páginas.
  onProgress?.(`Buscando artistas afines a ${seeds.length} de la lista…`);
  const pages = new Set<string>();
  const near = new Map<string, { id: string; name: string; votes: number; from: string; views?: number }>();
  const open = (name: string, from: string, id?: string) => async () => {
    const key = id ?? normalize(name);
    if (pages.has(key)) return;
    pages.add(key);
    for (const a of (await bridge.ytm.artistPage?.(name, id))?.related ?? []) {
      if (banned.has(normalize(a.name))) continue;
      const known = near.get(a.id);
      if (known) known.votes++;
      else near.set(a.id, { id: a.id, name: a.name, votes: 1, from, views: a.audience && audienceViews(a.audience) });
    }
  };
  const good = () => [...near.values()].filter((a) => fits(a.views, popularity));
  await inTurns(seeds.map((s) => open(leadName(s), leadName(s), s.artistId)), signal, (run) => run());
  // Los menos conocidos suelen estar a dos pasos: se mira también a quién se parecen los que ya encajan.
  if (good().length < count) await inTurns([...near.values()].sort((a, b) => (a.views ?? Infinity) - (b.views ?? Infinity)).slice(0, SEEDS).map((a) => open(a.name, a.from, a.id)), signal, (run) => run());
  onProgress?.('Eligiendo una canción de cada uno…');
  const artists = shuffle(good(), random).sort((a, b) => b.votes - a.votes).slice(0, Math.ceil(count * 1.3));
  await inTurns(artists, signal, async (artist) => {
    const list = (await bridge.ytm.artistSongs(artist.name, 5, artist.id)).filter(welcome);
    const track = list[Math.floor(random() * Math.min(3, list.length))];
    if (track) add(track, `Comparte público con ${artist.from}`);
    show();
  });
  return { tracks: result(), seeds: seeds.map(leadName) };
}
