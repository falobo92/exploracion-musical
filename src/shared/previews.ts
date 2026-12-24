/**
 * Fragmentos oficiales de 30 s de la búsqueda pública de iTunes. Son lo único que puede sonar dentro de la
 * página con la pantalla apagada. Apple tolera unas 20 consultas por minuto: aquí se cuentan y se guardan.
 */
import { cleanTitle, normalize, splitArtistTitle } from './text';
import { sameArtist, songKey, titleKey } from './trackMatch';
import type { Track } from './types';

export interface Preview {
  url: string;
  /** La ficha en Apple Music: enlazarla es la condición de uso del fragmento. */
  page: string;
  title: string;
  artist: string;
  album?: string;
  art?: string;
}

export interface ItunesSong {
  artistName?: string;
  trackName?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  trackTimeMillis?: number;
  collectionName?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  primaryGenreName?: string;
}

export type Wanted = Pick<Track, 'artist' | 'title'> & Partial<Pick<Track, 'kind' | 'durationSec'>>;

const AUDIO_HOST = 'audio-ssl.itunes.apple.com';
const LIVE = /\b(?:live|en vivo|en directo|ao vivo|unplugged)\b/;

/** En un vídeo, «Artista - Título» viene todo junto en el título. */
function titleOf(wanted: Wanted): string {
  if (wanted.kind !== 'video') return wanted.title;
  const split = splitArtistTitle(wanted.title);
  return split.artist && sameArtist(wanted.artist, split.artist) ? split.title : wanted.title;
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.hostname : '';
  } catch {
    return '';
  }
}

/** La misma canción del mismo artista, o nada. Entre varias grabaciones, la de estudio. */
export function pickPreview(results: ItunesSong[], wanted: Wanted): Preview | null {
  const title = titleOf(wanted);
  const exact = titleKey(title).replace(/ /g, '');
  const loose = songKey(title).replace(/ /g, '');
  if (!exact) return null;
  const wantsLive = LIVE.test(normalize(title));
  let best: Preview | null = null;
  let highest = -Infinity;
  for (const r of results) {
    if (!r.artistName || !r.trackName || !r.previewUrl || !r.trackViewUrl) continue;
    // Solo lo que la política de seguridad de la página deja cargar.
    if (hostOf(r.previewUrl) !== AUDIO_HOST || !hostOf(r.trackViewUrl).endsWith('.apple.com')) continue;
    if (!sameArtist(wanted.artist, r.artistName)) continue;
    const same = titleKey(r.trackName).replace(/ /g, '') === exact;
    if (!same && songKey(r.trackName).replace(/ /g, '') !== loose) continue;
    const live = LIVE.test(normalize(`${r.trackName} ${r.collectionName ?? ''}`));
    const close = wanted.durationSec && r.trackTimeMillis ? Math.abs(r.trackTimeMillis / 1000 - wanted.durationSec) <= 5 : false;
    const score = (same ? 4 : 2) + (close ? 1 : 0) - (live !== wantsLive ? 4 : 0);
    if (score > highest) {
      highest = score;
      best = { url: r.previewUrl, page: r.trackViewUrl, title: r.trackName, artist: r.artistName, album: r.collectionName, art: r.artworkUrl100?.replace('100x100bb', '600x600bb') };
    }
  }
  return best;
}

export const previewQuery = (wanted: Wanted): string => `${wanted.artist.split(',')[0]} ${cleanTitle(titleOf(wanted))}`.trim();

interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FinderDeps {
  fetch?: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  storage?: Storage;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Lo que suena de una escena entera: varias canciones, cada una con su fragmento. */
export interface SceneSong extends Preview {
  seconds?: number;
  /** El año que da Apple, que a veces es el de una reedición. */
  year?: number;
}

/** Discos hechos para rellenar listas: llevan el nombre del estilo en el del artista y no son de ninguna escena. */
const FILLER = /\b(?:karaoke|tribute|meditation|meditacion|healing|relax(?:ing)?|spa|sleep|ringtone|backing track|sound effects|type beat|for kids|music (?:zone|academy|ensemble|collective|masters|therapy))\b/;
const NOT_A_SCENE = new Set(["Children's Music", 'New Age', 'Karaoke', 'Fitness & Workout', 'Música infantil', 'Soundtrack', 'Holiday', 'Comedy', 'Spoken Word']);

/** Las canciones de una escena que sirven para probarla, una por artista. */
export function sceneSongs(results: ItunesSong[], scene: string): SceneSong[] {
  const own = normalize(scene);
  const artists = new Set<string>();
  const songs: SceneSong[] = [];
  for (const r of results) {
    if (!r.artistName || !r.trackName || !r.previewUrl || !r.trackViewUrl) continue;
    if (hostOf(r.previewUrl) !== AUDIO_HOST || !hostOf(r.trackViewUrl).endsWith('.apple.com')) continue;
    const artist = normalize(r.artistName.split(/,| & /)[0]);
    if (artists.has(artist) || NOT_A_SCENE.has(r.primaryGenreName ?? '')) continue;
    // Una canción que se llama como el estilo casi siempre es una muestra genérica.
    if (FILLER.test(normalize(`${r.artistName} ${r.trackName} ${r.collectionName ?? ''}`)) || (own.length > 3 && artist.includes(own))) continue;
    artists.add(artist);
    songs.push({
      url: r.previewUrl, page: r.trackViewUrl, title: r.trackName, artist: r.artistName, album: r.collectionName,
      art: r.artworkUrl100?.replace('100x100bb', '600x600bb'),
      seconds: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : undefined,
      year: Number(r.releaseDate?.slice(0, 4)) || undefined,
    });
  }
  return songs;
}

const KEY = 'atlas.previews.v1';
const MOST_SAVED = 300;
/** Un hallazgo dura; un «no está» se vuelve a preguntar al día siguiente. */
const KEEP_FOUND = 30 * 86_400_000;
const KEEP_MISSING = 86_400_000;
/** Por debajo de las ~20 que tolera Apple, con margen para otra pestaña. */
const PER_MINUTE = 18;

export function createPreviewFinder(deps: FinderDeps = {}) {
  const request = deps.fetch ?? ((url: string) => globalThis.fetch(url));
  const storage = deps.storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  type Saved = { at: number; p: Preview | null };
  let saved: Map<string, Saved> | undefined;
  const sent: number[] = [];

  function cache(): Map<string, Saved> {
    if (saved) return saved;
    try {
      saved = new Map(JSON.parse(storage?.getItem(KEY) ?? '[]') as [string, Saved][]);
    } catch {
      saved = new Map();
    }
    return saved;
  }

  async function turn(): Promise<void> {
    for (;;) {
      while (sent.length && now() - sent[0] >= 60_000) sent.shift();
      if (sent.length < PER_MINUTE) break;
      await sleep(60_000 - (now() - sent[0]));
    }
    sent.push(now());
  }

  // Ni `media` ni más parámetros: desde un iPhone, Apple responde a algunos con una redirección a `musics://`.
  async function ask(term: string, limit: number): Promise<ItunesSong[]> {
    await turn();
    const response = await request(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=${limit}`);
    if (!response.ok) throw new Error(`iTunes respondió ${response.status}`);
    return ((await response.json()) as { results?: ItunesSong[] }).results ?? [];
  }

  /** `null`: no hay fragmento de esa canción. Lanza si no se pudo preguntar. */
  async function find(wanted: Wanted): Promise<Preview | null> {
    const key = `${normalize(wanted.artist)}|${titleKey(titleOf(wanted))}`;
    const known = cache().get(key);
    if (known && now() - known.at < (known.p ? KEEP_FOUND : KEEP_MISSING)) return known.p;
    const found = pickPreview(await ask(previewQuery(wanted), 5), wanted);
    cache().delete(key);
    cache().set(key, { at: now(), p: found });
    try {
      storage?.setItem(KEY, JSON.stringify([...cache()].slice(-MOST_SAVED)));
    } catch {
      // Sin espacio: queda en memoria.
    }
    return found;
  }

  /** Un puñado de canciones de una escena, de una sola consulta. Cuenta en la misma cuota. */
  const scene = async (query: string): Promise<SceneSong[]> => sceneSongs(await ask(query, 30), query);
  /** ¿Queda sitio en la cuota de este minuto? Quien tiene otra fuente no espera por esta. */
  const free = (): boolean => sent.filter((at) => now() - at < 60_000).length < PER_MINUTE - 4;
  return Object.assign(find, { scene, free });
}
