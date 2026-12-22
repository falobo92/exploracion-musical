import { MAX_PLACES, parsePlaces, type PlacesInput } from '@shared/aiTasks';
import type { AtlasBridge } from '@shared/bridge';
import { countryForCity } from '@shared/cityCountry';
import type { CrateDisc } from '@shared/crates';
import { IDENTIFY_BATCH } from '@shared/musicbrainz';
import { normalize } from '@shared/text';
import { songKey } from '@shared/trackMatch';
import type { ArtistIdentity, ArtistPage, Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { activeAi, runAi } from './ai';
import { artistReferences, chooseTrackIdentity, describeArtist, identifyArtists, identityKey, identitySource, identityUrl, resolveAreaCountries } from './identity';
import { countriesNamed } from './interpret';
import { originKey, type Origin } from './origins';
import { leadName } from './past';
import { opening, ownPage } from './songContext';

/**
 * «Buscar los datos que faltan»: el país de los artistas que quedaron sin él. Primero se cruzan las fuentes
 * (una ficha de Wikidata con un nombre corriente no basta, pero sí si el disco o la ficha de YouTube Music
 * señalan lo mismo) y solo lo que nadie aclara se le pregunta a la IA.
 */
export interface MissingResult {
  found: Map<string, Origin>;
  /** Artistas que siguen sin país. */
  unknown: string[];
  byAi: number;
  /** Algún catálogo no contestó: vale la pena repetirlo más tarde. */
  incomplete: boolean;
  aiProblem?: string;
}

export interface MissingOptions {
  bridge: AtlasBridge;
  signal?: AbortSignal;
  /** Con `false`, solo catálogos: para lo que se busca sin que nadie lo pida. */
  ai?: boolean;
  onProgress?: (message: string) => void;
  onFound?: (found: ReadonlyMap<string, Origin>) => void;
}

interface Case {
  key: string;
  name: string;
  tracks: Track[];
  list?: ArtistIdentity[] | null;
  page?: ArtistPage | null;
  discs?: CrateDisc[];
}

const PARALLEL = 5;
const AI_MS = 150_000;
const MB_TRIES = 4;
const MB_WAIT_MS = 12_000;

const discName = (title: string) => normalize(title).replace(/\s*[([].*$/, '').trim() || normalize(title);
const only = <T>(list: T[]): T | undefined => (new Set(list).size === 1 ? list[0] : undefined);

/** Lo primero que dice una ficha suele ser qué es y de dónde: más allá hay giras, influencias y colaboraciones. */
export const introOf = (page: ArtistPage | null): string => opening(page?.description ?? '', 200).slice(0, 320);

/**
 * El país que señalan los discos que traen esa canción; si ninguno la trae, los que se llaman como su álbum.
 * Dos bandas llamadas Rayuela tienen un disco «Rayuela»: la canción las distingue y el título no.
 * `sure`: Discogs no lo deduce de una reedición, ni sale de un sencillo suelto cuando otro disco dice otra cosa.
 */
export function discCountry(discs: CrateDisc[], tracks: Track[]): { code: string; sure: boolean } | undefined {
  const placed = discs.filter((d) => d.countryCode);
  const songs = new Set(tracks.map((t) => songKey(t.title)));
  const albums = new Set(tracks.flatMap((t) => (t.album ? [discName(t.album)] : [])));
  const bySong = placed.filter((d) => songs.has(songKey(d.title)) || d.songs.some((s) => songs.has(songKey(s.title))));
  const own = bySong.length ? bySong : placed.filter((d) => albums.has(discName(d.title)));
  const code = only(own.map((d) => d.countryCode!));
  const disputed = placed.some((d) => d.countryCode !== code);
  return code ? { code, sure: own.some((d) => !d.countryGuessed && (!disputed || (bySong.length > 0 && d.songs.length > 1))) } : undefined;
}

/** Junta lo que dice cada fuente. Si dos se contradicen, no se afirma nada. */
export function settleOrigin(tracks: Track[], list: ArtistIdentity[] | null | undefined, page: ArtistPage | null, discs: CrateDisc[]): Origin | undefined {
  const from = (a: ArtistIdentity): Origin => ({ countryCode: a.countryCode!, city: a.area, source: identitySource(a), about: describeArtist(a), aboutUrl: identityUrl(a) });
  const chosen = chooseTrackIdentity(list, tracks[0]);
  if (chosen?.certain && chosen.identity.countryCode) return from(chosen.identity);

  const intro = introOf(page);
  const said = only(countriesNamed(intro));
  const text = ` ${normalize(intro).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const disc = discCountry(discs, tracks);
  const backed = (list ?? []).filter((a) => a.countryCode).map((a) => {
    const area = normalize(a.area ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const city = area.length > 3 && text.includes(` ${area} `);
    return { a, score: Number(city) * 2 + Number(said === a.countryCode) + Number(disc?.code === a.countryCode) };
  }).filter((x) => x.score).sort((x, y) => y.score - x.score);
  const agreed = [...new Set([...backed.map((x) => x.a.countryCode!), ...(said ? [said] : []), ...(disc?.sure ? [disc.code] : [])])];
  if (agreed.length !== 1) return undefined;
  if (backed.length) {
    // Dos homónimos del mismo país: el país consta, pero no cuál de los dos es.
    const best = backed[0];
    return backed[1]?.score === best.score ? { countryCode: agreed[0], source: identitySource(best.a) } : from(best.a);
  }
  return { countryCode: agreed[0], source: said ? 'youtube' : 'discogs' };
}

/** Lo que se le cuenta a la IA de un artista que las fuentes no aclararon. */
function hintFor(list: ArtistIdentity[] | null | undefined, page: ArtistPage | null): string | undefined {
  const intro = introOf(page);
  if (intro) return intro.slice(0, 220);
  const names = [...new Set((list ?? []).flatMap((a) => (a.countryCode ? [[a.area, countryByCode(a.countryCode)?.name].filter(Boolean).join(', ')] : [])))].slice(0, 4);
  return names.length ? `hay artistas con ese nombre de ${names.join('; ')}` : undefined;
}

/** A un modelo que se inventa el país se le nota en la ciudad: falta o no es de allí. */
const believable = (place: { countryCode: string; city?: string }, hint?: string): boolean =>
  (hint ? countriesNamed(hint).includes(place.countryCode) : false) || Boolean(place.city && (countryForCity(place.city) ?? place.countryCode) === place.countryCode);

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** MusicBrainz rechaza muchas consultas, pero es quien más artistas chicos conoce: aquí sí se le espera. */
async function askMusicBrainz(names: string[], { bridge, signal }: MissingOptions): Promise<{ lists: Record<string, ArtistIdentity[]>; failed: boolean }> {
  const lists: Record<string, ArtistIdentity[]> = {};
  let failed = false;
  for (let i = 0; i < names.length && !signal?.aborted; i += IDENTIFY_BATCH) {
    for (let attempt = 1; !signal?.aborted; attempt++) {
      try {
        Object.assign(lists, await bridge.musicbrainz.identify(names.slice(i, i + IDENTIFY_BATCH)));
        break;
      } catch {
        if (attempt >= MB_TRIES) {
          failed = true;
          break;
        }
        const retryAt = (await bridge.musicbrainz.status?.().catch(() => undefined))?.retryAt ?? 0;
        await pause(Math.min(MB_WAIT_MS, Math.max(1500, retryAt - Date.now() + 200)), signal);
      }
    }
    // Si no contesta ni esperando, insistir con los demás lotes solo alarga la espera.
    if (failed) break;
  }
  return { lists, failed };
}

export const lacksCountry = (t: Track): boolean => !t.countryCode && Boolean(identityKey(t.artist)) && identityKey(t.artist) !== 'desconocido';

export async function findMissing(tracks: Track[], options: MissingOptions): Promise<MissingResult> {
  const { bridge, signal, onProgress, onFound } = options;
  const cases = new Map<string, Case>();
  for (const t of tracks.filter(lacksCountry)) {
    const key = originKey(t);
    const known = cases.get(key);
    if (known) known.tracks.push(t);
    else cases.set(key, { key, name: leadName(t), tracks: [t] });
  }
  const found = new Map<string, Origin>();
  let slow = false;
  let incomplete = false;
  let byAi = 0;
  let aiProblem: string | undefined;
  const add = (key: string, origin: Origin) => {
    found.set(key, origin);
    onFound?.(new Map([[key, origin]]));
  };

  onProgress?.(`Preguntando a los catálogos por ${cases.size === 1 ? 'un artista' : `${cases.size} artistas`}…`);
  const list = [...cases.values()];
  const references = artistReferences(list.map((c) => ({ artist: c.name, artistId: c.tracks[0].artistId })));
  const onError = () => { slow = true; };
  const identities = await identifyArtists(bridge, list.map((c) => c.name), { signal, references, onError }).catch(() => {
    slow = true;
    return new Map<string, ArtistIdentity[] | null>();
  });
  signal?.throwIfAborted();
  await resolveAreaCountries(bridge, [...identities.values()].filter((l): l is ArtistIdentity[] => Boolean(l?.some((a) => a.areaId && !a.countryCode))), { signal, onError });

  let left: Case[] = [];
  const queue = [...list];
  let done = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let item = queue.shift(); item && !signal?.aborted; item = queue.shift()) {
      const first = item.tracks[0];
      const [page, discs] = await Promise.all([
        bridge.ytm.artistPage?.(item.name, first.artistId).catch(() => null) ?? null,
        bridge.crates?.discs(item.name).catch(() => []) ?? [],
      ]);
      if (signal?.aborted) return;
      const known = { ...item, list: identities.get(identityKey(item.name)), page: ownPage(page, first), discs };
      const origin = settleOrigin(item.tracks, known.list, known.page, discs);
      if (origin) add(item.key, origin);
      else left.push(known);
      onProgress?.(`Cruzando fuentes: ${++done} de ${list.length}`);
    }
  }));
  signal?.throwIfAborted();

  // Al principio apenas se esperó a MusicBrainz: se le pregunta con calma por lo que quedó.
  const unasked = left.filter((c) => !c.list?.some((a) => identitySource(a) === 'musicbrainz'));
  if (slow && unasked.length) {
    onProgress?.(`Esperando a MusicBrainz por ${unasked.length === 1 ? 'un artista' : `${unasked.length} artistas`}…`);
    const { lists, failed } = await askMusicBrainz(unasked.map((c) => c.name), options);
    incomplete = failed;
    await resolveAreaCountries(bridge, Object.values(lists), { signal, onError: () => { incomplete = true; } });
    signal?.throwIfAborted();
    left = left.filter((c) => {
      const more = lists[identityKey(c.name)];
      if (!more) return true;
      c.list = [...(c.list ?? []), ...more];
      const origin = settleOrigin(c.tracks, c.list, c.page ?? null, c.discs ?? []);
      if (origin) add(c.key, origin);
      return !origin;
    });
  }

  // Alguien no contestó por ellos: no es lo mismo que no constar.
  incomplete ||= left.some((c) => !c.list);

  const ai = left.length && options.ai !== false ? activeAi() : null;
  for (let i = 0; ai && i < left.length; i += MAX_PLACES) {
    const batch = left.slice(i, i + MAX_PLACES);
    onProgress?.(`Preguntando a ${ai.label} por ${left.length === 1 ? 'el que falta' : `los ${left.length} que faltan`}…`);
    const hints = batch.map((c) => hintFor(c.list, c.page ?? null));
    const input: PlacesInput = { artists: batch.map((c, n) => ({ name: c.name, songs: [...new Set(c.tracks.map((t) => t.title))].slice(0, 3), album: c.tracks[0].album, hint: hints[n] })) };
    try {
      const timeout = AbortSignal.timeout(AI_MS);
      const res = await runAi({ task: 'places', input }, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      for (const [n, place] of parsePlaces(res.text, batch.length)) {
        if (!countryByCode(place.countryCode) || !believable(place, hints[n - 1])) continue;
        add(batch[n - 1].key, place);
        byAi++;
      }
    } catch (error) {
      signal?.throwIfAborted();
      aiProblem = error instanceof DOMException ? `${ai.label} tardó demasiado.` : error instanceof Error ? error.message : String(error);
      break;
    }
  }
  signal?.throwIfAborted();
  return { found, unknown: left.filter((c) => !found.has(c.key)).map((c) => c.name), byAi, incomplete, aiProblem };
}
