import { cityName } from '@shared/cities';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistCatalog, ArtistIdentity, ArtistLookup, Track } from '@shared/types';
import { IDENTIFY_BATCH, artistLookupKey } from '@shared/musicbrainz';
import { countryForCity } from '@shared/cityCountry';
import { plausibleTags } from '@shared/genreEra';
import { genreId } from '@shared/genreTree';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { distinctiveName } from './catalog';

/**
 * Identidades musicales de MusicBrainz y Wikidata, recordadas entre sesiones.
 */

const STORE_KEY = 'atlas.identity.v1';
const MAX_ENTRIES = 5000;
const TTL_MS = 90 * 24 * 3600 * 1000;
const EMPTY_TTL_MS = 3600_000;

type Entry = { at: number; list: ArtistIdentity[] };
const memory: Map<string, Entry> = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null;
    const rows = raw ? (JSON.parse(raw) as Array<[string, Entry]>) : [];
    const now = Date.now();
    // Versiones anteriores guardaban como vacíos algunos lotes interrumpidos por un 503.
    return new Map(rows.filter(([, e]) => e.list.length && now - e.at < TTL_MS));
  } catch {
    return new Map<string, Entry>();
  }
})();

function cachedIdentity(key: string): ArtistIdentity[] | undefined {
  const hit = memory.get(key);
  if (!hit) return;
  const incomplete = hit.list.some((a) => a.source === 'wikidata' && !a.countryCode);
  if (Date.now() - hit.at >= (hit.list.length ? (incomplete ? 30_000 : TTL_MS) : EMPTY_TTL_MS)) {
    memory.delete(key);
    return;
  }
  applyAreas(hit.list);
  return hit.list;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (typeof localStorage === 'undefined' || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify([...memory].filter(([, e]) => e.list.length).slice(-MAX_ENTRIES)));
    } catch {
      // sin espacio: no pasa nada
    }
  }, 1500);
}

export const identityKey = artistLookupKey;

/** Lo que se espera a MusicBrainz, en una búsqueda, cuando Wikidata ya contestó. */
const MB_GRACE_MS = 1200;

export const identitySource = (artist: ArtistIdentity): ArtistCatalog => artist.source ?? 'musicbrainz';
export const identityUrl = (artist: ArtistIdentity): string | undefined =>
  artist.source === 'bandcamp' || artist.source === 'discogs' ? artist.url :
  artist.source === 'wikidata' && /^Q[1-9]\d*$/.test(artist.wikidataId ?? '') ? 'https://www.wikidata.org/wiki/' + artist.wikidataId
    : /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(artist.musicBrainzId ?? '') ? 'https://musicbrainz.org/artist/' + artist.musicBrainzId : undefined;

/** Solo reutilizar un canal cuando todas las pistas de ese nombre apuntan al mismo artista. */
export function artistReferences(tracks: Pick<Track, 'artist' | 'artistId'>[], out = new Map<string, ArtistLookup>(), conflicts = new Set<string>()): Map<string, ArtistLookup> {
  for (const t of tracks) {
    if (!t.artistId || !/^UC[\w-]{22}$/.test(t.artistId)) continue;
    const k = identityKey(t.artist);
    if (conflicts.has(k)) continue;
    const previous = out.get(k);
    if (previous && previous.youtubeId !== t.artistId) {
      out.delete(k);
      conflicts.add(k);
    } else out.set(k, { name: t.artist, youtubeId: t.artistId });
  }
  return out;
}

function referenceKey(key: string, reference?: ArtistLookup): string {
  return reference?.wikidataId ? key + '|wd:' + reference.wikidataId
    : reference?.youtubeId ? key + '|yt:' + reference.youtubeId : key;
}

function cachedFor(key: string, reference?: ArtistLookup): ArtistIdentity[] | undefined {
  const specific = cachedIdentity(referenceKey(key, reference));
  if (specific) return specific;
  const general = cachedIdentity(key);
  if (!general) return;
  if (reference?.wikidataId) {
    const same = general.filter((a) => a.wikidataId === reference.wikidataId);
    return same.length ? same : undefined;
  }
  if (reference?.youtubeId) {
    const same = general.filter((a) => a.youtubeIds?.includes(reference.youtubeId!));
    if (same.length) return same;
    if (general.some((a) => a.source === 'wikidata' && a.youtubeIds?.length)) return undefined;
  }
  return general;
}

/** Lo que ya se sabe de estos artistas, sin consultar nada. */
export function knownIdentities(names: string[], references?: ReadonlyMap<string, ArtistLookup>): Map<string, ArtistIdentity[]> {
  const out = new Map<string, ArtistIdentity[]>();
  for (const name of names) {
    const key = identityKey(name);
    const hit = key ? cachedFor(key, references?.get(key)) : undefined;
    if (hit) out.set(key, hit);
  }
  return out;
}

/**
 * Identifica artistas por lotes, aprovechando entidades enlazadas y resultados en caché. Avisa con
 * `onChunk` cada vez que llega un lote, para ir mostrando resultados verificados.
 */
export async function identifyArtists(
  bridge: AtlasBridge,
  names: string[],
  options: {
    signal?: AbortSignal;
    onChunk?: (found: Map<string, ArtistIdentity[] | null>) => void;
    onError?: (error: unknown) => void;
    /** Tarea de fondo: espera a que no haya consultas de una búsqueda en curso. */
    background?: boolean;
    references?: ReadonlyMap<string, ArtistLookup>;
    /** Países pedidos: buscando música de allí, un nombre corto que en el catálogo es de allí basta. */
    places?: string[];
  } = {},
): Promise<Map<string, ArtistIdentity[] | null>> {
  const result = new Map<string, ArtistIdentity[] | null>();
  const todo: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const key = identityKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const hit = cachedFor(key, options.references?.get(key));
    if (hit) result.set(key, hit);
    else todo.push(name);
  }
  if (bridge.catalog && todo.length) {
    // El catálogo de la app responde sin red, pero solo cuando no cabe duda de quién es: por su ficha,
    // por su canal o por un nombre que no llevaría otro.
    const local = await bridge.catalog.identify(todo.map((name) => options.references?.get(identityKey(name)) ?? { name })).catch(() => ({} as Record<string, ArtistIdentity[]>));
    for (const name of todo.splice(0)) {
      const key = identityKey(name);
      const reference = options.references?.get(key);
      const found = local[key]?.[0];
      const sure = found?.countryCode && (reference?.wikidataId || (reference?.youtubeId && found.youtubeIds?.includes(reference.youtubeId)) || distinctiveName(name));
      if (!sure && !(found?.countryCode && options.places?.includes(found.countryCode))) {
        todo.push(name);
        continue;
      }
      result.set(key, [found]);
      // Lo que solo vale para esta búsqueda no se recuerda para las demás.
      if (sure) memory.set(referenceKey(key, reference), { at: Date.now(), list: [found] });
    }
    save();
  }
  if (result.size) options.onChunk?.(new Map(result));
  // En una búsqueda se pregunta a los dos a la vez y a MusicBrainz, que rechaza más de la mitad de las
  // consultas, apenas se le espera. De fondo no hay prisa: él primero y Wikidata para lo que falte.
  const wikidata = bridge.wikidata;
  for (let i = 0; i < todo.length; i += IDENTIFY_BATCH) {
    if (options.signal?.aborted) break;
    const batch = todo.slice(i, i + IDENTIFY_BATCH);
    const chunk = new Map<string, ArtistIdentity[] | null>();
    const status = wikidata ? await bridge.musicbrainz.status?.().catch(() => undefined) : undefined;
    const paused = Boolean(status?.open && (status.probing || !status.retryAt || status.retryAt > Date.now()));
    let mbError: unknown = paused ? new Error('MusicBrainz está ocupado.') : undefined;
    let wdError: unknown;
    let mbFound: Record<string, ArtistIdentity[]> = {};
    let wdFound: Record<string, ArtistIdentity[]> = {};
    const askedWd = new Set<string>();
    const hasCountry = (list?: ArtistIdentity[]) => Boolean(list?.some((a) => a.countryCode));
    const lookupWd = async (subset: string[]) => {
      if (!wikidata || !subset.length || options.signal?.aborted) return;
      for (const name of subset) askedWd.add(identityKey(name));
      try {
        const found = await wikidata.identify(subset.map((name) => options.references?.get(identityKey(name)) ?? { name }));
        wdFound = { ...wdFound, ...found };
      } catch (error) {
        wdError = error;
      }
    };
    const quick = Boolean(wikidata) && !options.background && !paused;
    if (quick) {
      let inTime = true;
      const asked = batch.filter((name) => !options.references?.get(identityKey(name))?.wikidataId);
      const mbTask = asked.length
        ? bridge.musicbrainz.identify(asked).then((found) => { if (inTime) mbFound = found; }, (error: unknown) => { mbError = error; })
        : Promise.resolve();
      await lookupWd(batch);
      const missing = batch.some((name) => !hasCountry(wdFound[identityKey(name)]));
      const outcome = await Promise.race([
        mbTask.then(() => 'listo'),
        new Promise<string>((resolve) => setTimeout(resolve, missing ? MB_GRACE_MS : 0, 'tarde')),
      ]);
      // Lo que llegue después ya no cambia este lote; el repaso de fondo lo encuentra respondido.
      inTime = false;
      if (outcome === 'tarde') mbError ??= new Error('MusicBrainz no contestó a tiempo.');
    } else if (wikidata) {
      await lookupWd(paused ? batch : batch.filter((name) => options.references?.get(identityKey(name))?.wikidataId));
    }
    const mbBatch = paused || quick ? [] : batch.filter((name) => !hasCountry(wdFound[identityKey(name)]));
    if (mbBatch.length && !options.signal?.aborted) {
      try {
        mbFound = await bridge.musicbrainz.identify(mbBatch, options.background ? { background: true } : undefined);
      } catch (error) {
        mbError = error;
      }
    }
    await lookupWd(batch.filter((name) => {
      const key = identityKey(name);
      const list = mbFound[key];
      return !askedWd.has(key) && (!hasCountry(list) || (options.references?.get(key)?.youtubeId && list.length > 1));
    }));
    let unresolved = false;
    for (const name of batch) {
      const key = identityKey(name);
      const mb = Array.isArray(mbFound[key]) ? mbFound[key] : undefined;
      const wd = Array.isArray(wdFound[key]) ? wdFound[key] : undefined;
      const reference = options.references?.get(key);
      // Un identificador musical común permite completar una ficha de MusicBrainz sin país.
      const linked = wd?.find((a) => a.musicBrainzId && mb?.some((b) => b.musicBrainzId === a.musicBrainzId));
      let list: ArtistIdentity[] | null;
      if (wd?.length && (reference?.wikidataId || wd.some((a) => reference?.youtubeId && a.youtubeIds?.includes(reference.youtubeId)))) {
        const confirmed = linked && mb?.find((a) => a.musicBrainzId === linked.musicBrainzId && a.countryCode);
        list = confirmed && !hasCountry(wd) ? [{ ...confirmed, wikidataId: linked.wikidataId, youtubeIds: linked.youtubeIds }] : wd;
      } else if (mb && hasCountry(mb)) list = mb;
      else if (linked?.countryCode) list = [linked];
      else if (mb?.length && wd?.length && !linked) list = [...mb, ...wd];
      else if (mb?.length) list = mb;
      else if (wd?.length) list = wd;
      else list = mb && (!wikidata || wd) ? [] : null;
      if (list === null) {
        unresolved = true;
        chunk.set(key, null);
        continue;
      }
      applyAreas(list);
      const storageKey = list.some((a) => a.source === 'wikidata' || a.wikidataId) ? referenceKey(key, reference) : key;
      memory.set(storageKey, { at: Date.now(), list });
      chunk.set(key, list);
      if (!hasCountry(list) && (mbError || wdError)) unresolved = true;
    }
    if (unresolved && (mbError || wdError)) options.onError?.(mbError ?? wdError);
    save();
    for (const [k, v] of chunk) result.set(k, v);
    options.onChunk?.(chunk);
  }
  return result;
}

/* ───────────── Ciudades sin país ───────────── */

/**
 * MusicBrainz guarda muchos artistas con su ciudad («Santiago») y no su país. Se averigua el
 * país de la ciudad (una consulta por ciudad) y se recuerda para siempre: las ciudades no se mudan.
 */
const AREA_KEY = 'atlas.areas.v1';
const areas: Map<string, string | null> = (() => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AREA_KEY) : null;
    return new Map(raw ? (JSON.parse(raw) as Array<[string, string | null]>).filter(([, code]) => code) : []);
  } catch {
    return new Map<string, string | null>();
  }
})();

function applyAreas(list: ArtistIdentity[]): boolean {
  let changed = false;
  for (const a of list) {
    if (a.countryCode || a.source === 'wikidata') continue;
    const code = (a.areaId ? areas.get(a.areaId) : undefined) ?? countryForCity(a.area);
    if (code) {
      a.countryCode = code;
      changed = true;
    }
  }
  return changed;
}

/**
 * Completa el país de los artistas que solo traen ciudad. Consulta como mucho `max` ciudades
 * (las que más artistas aclaran primero). Devuelve cuántos artistas quedaron con país.
 */
export async function resolveAreaCountries(
  bridge: AtlasBridge,
  lists: ArtistIdentity[][],
  options: { signal?: AbortSignal; max?: number; onError?: (error: unknown) => void } = {},
): Promise<number> {
  const counts = new Map<string, number>();
  for (const list of lists) {
    applyAreas(list);
    for (const a of list) if (!a.countryCode && a.areaId && !areas.has(a.areaId)) counts.set(a.areaId, (counts.get(a.areaId) ?? 0) + 1);
  }
  const ids = [...counts].sort((a, b) => b[1] - a[1]).slice(0, options.max ?? 6).map(([id]) => id);
  if (ids.length && !options.signal?.aborted) {
    try {
      const found = await bridge.musicbrainz.areaCountries(ids);
      for (const id of ids) if (id in found) areas.set(id, found[id] ?? null);
    } catch (error) {
      options.onError?.(error);
    }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(AREA_KEY, JSON.stringify([...areas].filter(([, code]) => code).slice(-3000)));
    } catch {
      // Sin espacio, conservamos las áreas en memoria durante esta sesión.
    }
  }
  let fixed = 0;
  for (const list of lists) if (applyAreas(list)) fixed++;
  if (fixed) {
    // Lo aprendido se guarda también en la caché de artistas.
    for (const [, entry] of memory) applyAreas(entry.list);
    save();
  }
  return fixed;
}

/**
 * Entre homónimos, el del país buscado; si no se busca ninguno, el más probable cuando no hay
 * dudas. `certain` = el país se puede afirmar.
 */
export function chooseIdentity(
  list: ArtistIdentity[] | null | undefined,
  prefer: string[] = [],
): { identity: ArtistIdentity; certain: boolean; ambiguous: boolean } | undefined {
  if (!list?.length) return undefined;
  // La relevancia textual del índice no basta para distinguir dos entidades homónimas.
  // Las coincidencias exactas por canal o QID ya vienen reducidas a una ficha.
  if (list.length > 1 && list.some((a) => a.source === 'wikidata')) {
    return { identity: list[0], certain: false, ambiguous: true };
  }
  if (prefer.length) {
    const match = list.find((a) => a.countryCode && prefer.includes(a.countryCode));
    // Si un homónimo de otro país es más relevante en MusicBrainz (Tryo francés frente a Tryo
    // chileno), la canción puede ser de cualquiera de los dos: ni se da por buena ni se descarta.
    const rival = match && list.find((a) => a.countryCode && !prefer.includes(a.countryCode) && a.score > match.score);
    if (rival) return { identity: rival, certain: false, ambiguous: true };
    if (match) return { identity: match, certain: true, ambiguous: false };
  }
  // Otro con el mismo nombre es de una ciudad cuyo país no se sabe: puede ser él, así que no se afirma.
  if (list.length > 1 && list.some((a) => !a.countryCode && a.area)) return { identity: list[0], certain: false, ambiguous: true };
  const countries = new Set(list.map((a) => a.countryCode).filter(Boolean));
  const withCountry = list.find((a) => a.countryCode) ?? list[0];
  if (countries.size <= 1) return { identity: withCountry, certain: Boolean(withCountry.countryCode), ambiguous: false };
  // Homónimos de varios países y nada que los distinga: no se afirma ni el país ni quién es.
  return { identity: list[0], certain: false, ambiguous: true };
}

/** Acredita el canal de la pista cuando las fichas tienen identificadores de YouTube. */
export function chooseTrackIdentity(list: ArtistIdentity[] | null | undefined, track: Pick<Track, 'artistId' | 'nameShared'>, prefer: string[] = []) {
  if (track.artistId && /^UC[\w-]{22}$/.test(track.artistId)) {
    const linked = list?.filter((a) => a.youtubeIds?.includes(track.artistId!));
    if (linked?.length) return chooseIdentity(linked, prefer);
    // El canal de YouTube Music casi nunca es el que anota Wikidata: basta un nombre que no llevaría otro,
    // o que sea del país que se busca.
    const only = list?.length === 1 && list[0].source === 'wikidata' ? list[0] : undefined;
    if (only && !distinctiveName(only.name) && !(only.countryCode && prefer.includes(only.countryCode))) {
      return { identity: only, certain: false, ambiguous: true };
    }
  }
  // Hay varios con ese nombre y nada une esta canción con la ficha: puede ser de otro.
  if (track.nameShared && list?.length) return { identity: list[0], certain: false, ambiguous: true };
  return chooseIdentity(list, prefer);
}

/* ───────────── Descripción en español ───────────── */

const TAG_ES: Record<string, string> = {
  'alternative rock': 'rock alternativo',
  'indie rock': 'rock indie',
  'progressive rock': 'rock progresivo',
  'psychedelic rock': 'rock psicodélico',
  'garage rock': 'rock de garaje',
  'hard rock': 'hard rock',
  'folk rock': 'folk rock',
  'latin rock': 'rock latino',
  'latin pop': 'pop latino',
  'pop rock': 'pop rock',
  'art rock': 'art rock',
  'post-rock': 'post-rock',
  psychedelic: 'psicodelia',
  electronic: 'electrónica',
  electronica: 'electrónica',
  'electronic dance music': 'electrónica de baile',
  experimental: 'música experimental',
  'singer-songwriter': 'canción de autor',
  'singer/songwriter': 'canción de autor',
  classical: 'música clásica',
  'contemporary classical': 'clásica contemporánea',
  soundtrack: 'bandas sonoras',
  'world music': 'músicas del mundo',
  world: 'músicas del mundo',
  andean: 'música andina',
  'andean music': 'música andina',
  folklore: 'folclor',
  folk: 'folk',
  'traditional folk': 'folclor tradicional',
  traditional: 'música tradicional',
  'heavy metal': 'heavy metal',
  'thrash metal': 'thrash metal',
  'death metal': 'death metal',
  'black metal': 'black metal',
  'hip hop': 'hip hop',
  'hip-hop': 'hip hop',
  rap: 'rap',
  'r&b': 'R&B',
  'new wave': 'new wave',
  'post-punk': 'post-punk',
  'punk rock': 'punk rock',
  'nueva canción': 'nueva canción',
  'nueva canción chilena': 'nueva canción chilena',
  'nueva trova': 'nueva trova',
  'música popular brasileira': 'MPB',
  mpb: 'MPB',
  ambient: 'ambient',
  'dream pop': 'dream pop',
  shoegaze: 'shoegaze',
  'minimal techno': 'techno minimalista',
  'jazz fusion': 'jazz fusión',
  'latin jazz': 'jazz latino',
  'chamber pop': 'pop de cámara',
  'synth-pop': 'synth-pop',
  synthpop: 'synth-pop',
  bolero: 'bolero',
  balada: 'balada',
  ballad: 'balada',
  'cumbia villera': 'cumbia villera',
  'progressive folk': 'folk progresivo',
  'psychedelic folk': 'folk psicodélico',
  'stoner rock': 'stoner rock',
  'funk rock': 'funk rock',
  'latin alternative': 'alternativo latino',
  'urbano latino': 'urbano latino',
  'avant-prog': 'rock vanguardista',
  // Como los llama Wikidata.
  'pop music': 'pop',
  'rock music': 'rock',
  'electronic music': 'electrónica',
  'folk music': 'folclor',
  'rhythm and blues': 'R&B',
  'contemporary r&b': 'R&B',
  'traditional folk music': 'música tradicional',
  'country music': 'country',
  'heavy metal music': 'heavy metal',
  'indie pop': 'pop indie',
  rapping: 'rap',
  'trap music': 'trap',
  'house music': 'house',
  'classical music': 'música clásica',
  'gospel music': 'góspel',
  'dance music': 'música de baile',
  'ambient music': 'ambient',
  'folk-pop': 'folk pop',
  chanson: 'chanson',
  'alternative hip-hop': 'hip hop alternativo',
  'experimental music': 'música experimental',
  symphony: 'música sinfónica',
  'symphonic music': 'música sinfónica',
  'schlager music': 'schlager',
  'indie folk': 'folk indie',
  'contemporary christian music': 'música cristiana',
  'christian music': 'música cristiana',
  'christian rock': 'rock cristiano',
  'african popular music': 'pop africano',
  'arabic music': 'música árabe',
  'gothic rock': 'rock gótico',
  'gothic metal': 'metal gótico',
  'symphonic metal': 'metal sinfónico',
  'progressive metal': 'metal progresivo',
  'alternative metal': 'metal alternativo',
  'melodic death metal': 'death metal melódico',
  'industrial metal': 'metal industrial',
  'experimental rock': 'rock experimental',
  'southern hip-hop': 'hip hop',
  'contemporary classical music': 'clásica contemporánea',
  'bulgarian folk music': 'folclor búlgaro',
  'electronic rock': 'rock electrónico',
  'film score': 'bandas sonoras',
  'new age music': 'new age',
  'rap rock': 'rap rock',
  'alternative country': 'country alternativo',
  'bluegrass music': 'bluegrass',
  'industrial music': 'música industrial',
  'celtic music': 'música celta',
  'musical play': 'musicales',
  'lo-fi music': 'lo-fi',
  'alternative r&b': 'R&B alternativo',
  'alternative pop': 'pop alternativo',
  'music of ireland': 'música irlandesa',
  'carnatic music': 'música carnática',
  'hindustani classical music': 'clásica indostánica',
  'indian classical music': 'clásica india',
  'indian film music': 'cine indio',
  'peruvian cumbia': 'cumbia peruana',
  'contemporary folk music': 'folk contemporáneo',
  'dub music': 'dub',
  'thai pop': 'pop tailandés',
  'indian pop': 'pop indio',
  "children's music": 'música infantil',
  'instrumental rock': 'rock instrumental',
  'regional mexican music': 'regional mexicano',
  'avant-garde music': 'vanguardia',
  'bard song': 'canción de bardo',
  'traditional pop': 'pop clásico',
  'industrial rock': 'rock industrial',
  'jazz rock': 'jazz rock',
  'video game music': 'música de videojuegos',
  'baroque music': 'música barroca',
  'intelligent dance music': 'IDM',
  'big band music': 'big band',
  'music of brittany': 'música bretona',
  'southern rock': 'rock sureño',
  'noise music': 'noise',
  'psychedelic trance': 'trance psicodélico',
  'latin ballad': 'balada latina',
  'romani music': 'música gitana',
  'jazz-funk': 'jazz funk',
  'electroacoustic music': 'electroacústica',
  'russian chanson': 'chanson ruso',
  'political hip-hop': 'hip hop político',
  'hardcore hip-hop': 'hip hop',
  'east coast hip-hop': 'hip hop',
  'west coast hip-hop': 'hip hop',
  'french hip-hop': 'hip hop francés',
  'underground hip-hop': 'hip hop',
  'christian hip-hop': 'hip hop cristiano',
  'pop rap': 'pop rap',
  'comedy rock': 'rock cómico',
  'narodnozabavna glasba': 'folclor esloveno',
  'traditional heavy metal': 'heavy metal',
  'folk metal': 'folk metal',
  'art music': 'música culta',
  'ska punk': 'ska punk',
  'country rock': 'country rock',
  'japanese folk music': 'folclor japonés',
};

/** Etiquetas que no dicen el estilo: nacionalidades, décadas, «seen live», idioma… */
const NOT_GENRE =
  /^(seen live|favou?rites?|\d0s|\d{4}s?|male vocalists?|female vocalists?|vocal|instrumental|composer|producer|dj|band|spanish|english|latin|latino|world|pop latino|en espanol|en español|español|castellano|popular music|independent music|alternative music|acoustic music|instrumental music|vocal music|urban contemporary|latin music|music of (?:africa|latin america|asia|oceania)|middle of the road|crossover|adult contemporary music)$|(?:^|\s)(chile|argentin|mexic|peru|bolivi|colombi|brazil|brasil|ecuador|urugua|paragua|venezuel|cuba|spain|españa|espana|americ|british|english|irish|french|german|italian|japan|korea|chinese|swed|norw|finn|danish|dutch|belgi|portug|russia|polish|african|nigeri|ghana|senegal|malian|kenya|ethiop|indian|turk|greek|arab|iran|israel|austral|canad)/i;

const ATLAS_STYLES = new Set(Object.values(SCENES).flatMap((list) => list.flatMap((s) => [s.label.toLowerCase(), ...s.tags])));

function genreLabel(tag: string): string | undefined {
  const t = tag.trim().toLowerCase();
  const plain = t.normalize('NFD').replace(/\p{M}/gu, '');
  if (!t || NOT_GENRE.test(plain)) return TAG_ES[t] ?? TAG_ES[plain];
  // Las etiquetas de MusicBrainz las escribe cualquiera («death by covid-19»): solo las que son un estilo.
  return TAG_ES[t] ?? (genreId(t) || ATLAS_STYLES.has(t) ? t : undefined);
}

/** Hasta dos estilos, sin repetir («rock» sobra si ya está «rock alternativo»). */
export function genresOf(identity: ArtistIdentity): string[] {
  const out: string[] = [];
  const place = identity.area?.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  // Sin los estilos que la época del artista hace imposibles (un error del catálogo).
  for (const tag of plausibleTags(identity)) {
    const label = genreLabel(tag);
    // La ciudad como etiqueta («conchalí», «valparaíso») no es un estilo.
    if (!label || label.normalize('NFD').replace(/\p{M}/gu, '') === place) continue;
    if (out.some((g) => g.includes(label) || label.includes(g))) {
      const i = out.findIndex((g) => label.includes(g));
      if (i >= 0) out[i] = label;
      continue;
    }
    out.push(label);
    if (out.length === 2) break;
  }
  return out;
}

const KIND: Record<string, string> = {
  group: 'Banda',
  person: 'Solista',
  orchestra: 'Orquesta',
  choir: 'Coro',
  character: 'Proyecto',
  other: 'Proyecto',
};

const year = (date?: string) => date?.match(/^\d{4}/)?.[0];

/**
 * «Banda de rock alternativo · Concepción · desde 1999».
 * Solo con datos de MusicBrainz: nada inventado. El país va aparte (columna «Lugar»).
 */
export function describeArtist(identity: ArtistIdentity | undefined): string | undefined {
  if (!identity) return undefined;
  const kind = KIND[(identity.type ?? '').toLowerCase()];
  const genres = genresOf(identity);
  const style = genres.join(' y ');
  const head = kind ? (style ? `${kind} de ${style}` : kind) : style ? style[0].toUpperCase() + style.slice(1) : undefined;
  // El país va en su propia columna: aquí solo la ciudad o región, si se sabe.
  const country = countryByCode(identity.countryCode)?.name;
  const place = identity.area && identity.area !== country ? identity.area : undefined;
  const from = year(identity.begin);
  const to = year(identity.end);
  const person = (identity.type ?? '').toLowerCase() === 'person';
  const time = from ? (person ? `n. ${from}` : to ? `${from}–${to}` : `desde ${from}`) : undefined;
  if (!head && !place) return undefined;
  return [head, cityName(place), time].filter(Boolean).join(', ');
}
