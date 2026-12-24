import { isKeyId } from './aiApi';
import { sanitizeJob, type AiChoice } from './aiTasks';
import type { IndieOrder, IndieQuery } from './bandcamp';
import { ARCHIVE_COLLECTIONS, type ArchiveCollection, type ArchiveQuery } from './archiveOrg';
import type { ArchivalQuery } from './musicbrainz';
import type { RadioQuery } from './radioBrowser';
import { encodeBridgeError, type MusicBrainzQuery, type YtmSearchOptions } from './bridge';
import type { CrateQuery } from './crates';
import { MAX_TEMPO_SONGS, type SongRef } from './deezer';
import type { DeskPlay, LinkChannel } from './link';
import type { TagQuery } from './listenbrainz';
import type { Years } from './searchIntent';
import type { AiProviderId, ArtistLookup, Audience, Evidence, EvidenceSource, SavedStation, SoundProof, Track } from './types';
import type { WikiLang, WikiPageQuery } from './wikiPages';
import type { WikiSceneOptions } from './wikiScene';
import type { WikiKind, WikiOptions } from './wikipedia';

/**
 * Lo que llega del teléfono viene de la red: cada canal declara qué argumentos admite, y se entregan limpios
 * (solo los campos conocidos) o no se entregan. Los topes son holgados a propósito: paran abusos, no usos; los
 * recortes finos siguen donde estaban.
 */

const BAD = Symbol('inválido');
/** `undefined` es «no vino» (JSON lo convierte en `null`); `BAD`, que no sirve. */
type Check = (value: unknown) => unknown;

const absent = (v: unknown) => v === undefined || v === null;
const optional = (check: Check): Check => (v) => (absent(v) ? undefined : check(v));

const text = (max: number): Check => (v) => (typeof v === 'string' && v.length <= max ? v : BAD);
const TEXT = text(4000);
const ID = text(400);
/** Identificador de lista de Spotify: solo alfanumérico, evita path traversal. */
export const SPOTIFY_PLAYLIST_ID = /^[A-Za-z0-9]{10,40}$/;
export const YOUTUBE_VIDEO_ID = /^[\w-]{6,20}$/;
const spotifyPlaylistId: Check = (v) => (typeof v === 'string' && SPOTIFY_PLAYLIST_ID.test(v) ? v : BAD);
/** Direcciones y textos citados. */
const LONG = text(20_000);
const num: Check = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : BAD);
/** Un «cuántos»: ninguna petición real pide más. */
const count: Check = (v) => (typeof v === 'number' && v >= 0 && v <= 10_000 ? v : BAD);
const bool: Check = (v) => (typeof v === 'boolean' ? v : BAD);
/** `Record` obliga a nombrar todos los valores del tipo: uno nuevo no compila hasta que se anote aquí. */
const oneOf = <T extends string | number>(values: Record<T, true>): Check => (v) =>
  (typeof v === 'string' || typeof v === 'number') && Object.hasOwn(values, v) ? v : BAD;

const plain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.hasOwn(v, '__proto__');

const list = (item: Check, max: number): Check => (v) => {
  if (!Array.isArray(v) || v.length > max) return BAD;
  const out = v.map(item);
  return out.includes(BAD) ? BAD : out;
};

/**
 * Como `list`, pero lo que no sirve se salta: una canción rara guardada hace meses no puede dejar la biblioteca
 * sin sincronizar para siempre. Saltarla no la borra en ninguno de los dos lados.
 */
const kept = (item: Check, max: number): Check => (v) =>
  Array.isArray(v) && v.length <= max ? v.map(item).filter((x) => x !== BAD && x !== undefined) : BAD;

/**
 * Un objeto con campos conocidos; los demás se descartan. Con `lenient`, un campo opcional que no sirve también se
 * descarta en vez de rechazar el objeto.
 */
function shape<T>(fields: { [K in keyof Required<T>]: Check }, required: (keyof T)[] = [], lenient = false): Check {
  return (v) => {
    if (!plain(v)) return BAD;
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(fields as Record<string, Check>)) {
      const needed = (required as string[]).includes(key);
      const raw = Object.hasOwn(v, key) ? v[key] : undefined;
      if (absent(raw)) {
        if (needed) return BAD;
        continue;
      }
      const clean = check(raw);
      if (clean === BAD) {
        if (needed || !lenient) return BAD;
      } else if (clean !== undefined) out[key] = clean;
    }
    return out;
  };
}

/** Un diccionario de claves libres (marcas de tiempo, país por artista). */
const record = (value: Check, max = 200_000): Check => (v) => {
  if (!plain(v)) return BAD;
  const entries = Object.entries(v);
  if (entries.length > max) return BAD;
  return Object.fromEntries(entries.filter(([key, x]) => key.length <= 1000 && value(x) !== BAD));
};

/** Datos cuyo formato es de la interfaz (los criterios de una lista guardada): solo JSON de tamaño razonable. */
const json = (depth: number): Check => (v) => {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'string') return TEXT(v);
  if (typeof v === 'number') return num(v);
  if (depth <= 0) return BAD;
  if (Array.isArray(v)) return list(json(depth - 1), 1000)(v);
  if (!plain(v)) return BAD;
  const entries = Object.entries(v);
  if (entries.length > 100) return BAD;
  const out = entries.map(([key, x]) => [key, json(depth - 1)(x)] as const);
  return out.some(([, x]) => x === BAD) ? BAD : Object.fromEntries(out);
};

/* ───────────── Las formas ───────────── */

const CATALOGS = { musicbrainz: true, wikidata: true, bandcamp: true, discogs: true } as const;
const ESTIMATE = { ai: true, verified: true } as const;

const source = shape<EvidenceSource>({ label: TEXT, url: LONG, says: LONG, quote: LONG }, ['label', 'url', 'says'], true);

const evidence = shape<Evidence>(
  {
    premise: TEXT,
    claim: LONG,
    context: LONG,
    sources: kept(source, 200),
    match: shape<Evidence['match']>(
      {
        asked: shape<Evidence['match']['asked']>({ artist: TEXT, title: TEXT }, ['artist', 'title']),
        found: shape<Evidence['match']['found']>({ artist: TEXT, title: TEXT, album: TEXT }, ['artist', 'title'], true),
        kind: oneOf<Evidence['match']['kind']>({ exact: true, variant: true, artist: true, work: true }),
      },
      ['asked', 'found', 'kind'],
    ),
    status: oneOf<Evidence['status']>({ verified: true, partial: true, insufficient: true }),
    auto: (v) => (v === true ? v : BAD),
    checkedAt: num,
  },
  ['premise', 'claim', 'sources', 'match', 'status', 'checkedAt'],
  true,
);

const track = shape<Track>(
  {
    id: TEXT,
    title: TEXT,
    artist: TEXT,
    artistId: ID,
    nameShared: bool,
    album: TEXT,
    year: ID,
    estimatedYear: bool,
    durationSec: num,
    thumbnail: LONG,
    videoId: ID,
    kind: oneOf<NonNullable<Track['kind']>>({ song: true, video: true }),
    spotifyUri: ID,
    countryCode: ID,
    countrySource: oneOf<NonNullable<Track['countrySource']>>({ ...CATALOGS, youtube: true }),
    city: TEXT,
    countryHint: ID,
    style: TEXT,
    genreSource: oneOf<NonNullable<Track['genreSource']>>({ ...CATALOGS, wikipedia: true, ai: true }),
    titleSays: oneOf<NonNullable<Track['titleSays']>>({ style: true, origin: true }),
    note: LONG,
    about: LONG,
    aboutSource: oneOf<NonNullable<Track['aboutSource']>>({ ...CATALOGS, ai: true }),
    aboutUrl: LONG,
    origin: oneOf<NonNullable<Track['origin']>>({
      'ytm-search': true, 'ytm-playlist': true, 'ytm-radio': true, 'ytm-library': true, musicbrainz: true,
      wikidata: true, bandcamp: true, discogs: true, spotify: true, ai: true, manual: true,
    }),
    certainty: oneOf<NonNullable<Track['certainty']>>({ alta: true, media: true }),
    unheard: bool,
    views: num,
    audience: shape<Audience>({ count: num, kind: oneOf<Audience['kind']>({ monthly: true, subscribers: true }) }, ['count', 'kind']),
    artistSince: num,
    popularityUnchecked: bool,
    countryUnchecked: bool,
    cityUnchecked: bool,
    evidence,
    match: shape<NonNullable<Track['match']>>(
      { tier: oneOf<NonNullable<Track['match']>['tier']>({ strong: true, maybe: true }), why: kept(TEXT, 100), near: TEXT },
      ['tier', 'why'],
      true,
    ),
    kept: bool,
    bpm: num,
    bpmSource: oneOf<NonNullable<Track['bpmSource']>>(ESTIMATE),
    instruments: kept(TEXT, 100),
    instrumentsSource: oneOf<NonNullable<Track['instrumentsSource']>>(ESTIMATE),
    sound: shape<SoundProof>(
      { state: oneOf<SoundProof['state']>({ ok: true, said: true, missing: true, against: true }), says: LONG, source: oneOf<NonNullable<SoundProof['source']>>({ wikipedia: true, musicbrainz: true, deezer: true }), url: LONG, quote: LONG },
      ['state', 'says'],
      true,
    ),
  },
  ['id', 'title', 'artist'],
  true,
);

/** La forma de `LibraryData`, que vive en la interfaz: una prueba comprueba que no falte ningún campo. */
const noteEntry = shape<{ text: string; updatedAt: number }>({ text: TEXT, updatedAt: num }, ['text', 'updatedAt']);
const stationEntry = shape<SavedStation>(
  { id: ID, name: TEXT, url: LONG, country: TEXT, countryCode: ID, homepage: LONG, favicon: LONG, state: TEXT, tags: list(TEXT, 20), codec: ID, bitrate: num, savedAt: num },
  ['id', 'name', 'url', 'savedAt'],
);
const library = shape<Record<'favorites' | 'history' | 'saved' | 'artistCountry' | 'stamps' | 'removed' | 'historyClearedAt' | 'notes' | 'stations', unknown>>({
  favorites: kept(track, 50_000),
  history: kept(shape<{ track: Track; playedAt: number }>({ track, playedAt: num }, ['track', 'playedAt']), 20_000),
  saved: kept(
    shape<{ id: string; name: string; createdAt: number; criteria: unknown; tracks: Track[] }>(
      { id: ID, name: TEXT, createdAt: num, criteria: json(6), tracks: kept(track, 10_000) },
      ['id', 'name', 'createdAt', 'criteria', 'tracks'],
    ),
    10_000,
  ),
  artistCountry: record(ID),
  stamps: record(num),
  removed: record(num),
  historyClearedAt: num,
  notes: record(noteEntry, 10_000),
  stations: record(stationEntry, 1000),
});

const strings = (max: number): Check => list(TEXT, max);
const years = shape<Years>({ from: num, to: num }, ['from', 'to']);
const ytmOptions = shape<YtmSearchOptions>({ limit: count, kinds: list(oneOf<'song' | 'video'>({ song: true, video: true }), 10) });
const catalogQuery = shape<MusicBrainzQuery>({
  groupsOnly: bool,
  countryCode: ID,
  countries: strings(1000),
  region: ID,
  fame: oneOf<'high' | 'low'>({ high: true, low: true }),
  tags: strings(500),
  beginFrom: num,
  beginTo: num,
  limit: count,
  offset: num,
});
const provider = oneOf<AiProviderId>({
  claude: true, gemini: true, chatgpt: true, ollama: true, gateway: true, geminiKey: true,
  groq: true, openrouter: true, mistral: true, deepseek: true,
});
const summaryOptions = shape<WikiOptions>({ lang: ID, kind: oneOf<WikiKind>({ artist: true, country: true, music: true, instrument: true }), hint: TEXT, signal: () => undefined });

/* ───────────── La tabla ───────────── */

type Validator = (args: unknown[]) => unknown[] | null;

/** Los argumentos en orden: los que sobran se descartan, y los vacíos del final no se mandan. */
const params = (...checks: Check[]): Validator => (args) => {
  const out = checks.map((check, i) => check(args[i]));
  if (out.includes(BAD)) return null;
  while (out.length && out[out.length - 1] === undefined) out.pop();
  return out;
};
/** Un argumento obligatorio. */
const need = (check: Check): Check => (v) => (absent(v) ? BAD : check(v));

const query = need(TEXT);
const id = need(ID);
const limit = optional(count);
const searchLike = params(query, limit);
const listById = params(id, limit);
const none = params();

export const LINK_ARGS = {
  'accounts.get': none,
  'ytm.search': params(query, optional(ytmOptions)),
  'ytm.searchPlaylists': searchLike,
  'ytm.playlistTracks': listById,
  'ytm.radio': listById,
  'ytm.artistSongs': params(query, limit, optional(ID), optional(years)),
  'ytm.artists': params(query),
  'ytm.artistPage': params(query, optional(ID)),
  'ytm.album': params(id),
  'ytm.suggestions': params(query),
  'ytm.myPlaylists': none,
  'ytm.likedSongs': params(limit),
  'ytm.createPlaylist': params(query, need(LONG), need(list(ID, 10_000))),
  'ytm.rate': params(id, need(oneOf<'like' | 'dislike' | 'none'>({ like: true, dislike: true, none: true }))),
  'spotify.search': searchLike,
  'spotify.searchPlaylists': searchLike,
  'spotify.myPlaylists': none,
  'spotify.playlistTracks': params(need(spotifyPlaylistId), limit),
  'spotify.createPlaylist': params(query, need(LONG), need(kept(track, 10_000))),
  'musicbrainz.artists': params(need(catalogQuery)),
  'musicbrainz.recordings': params(need(list(ID, 1000)), need(years)),
  'musicbrainz.locate': params(query),
  'musicbrainz.identify': params(need(strings(2000)), optional(shape<{ background?: boolean }>({ background: bool }))),
  'musicbrainz.areaCountries': params(need(list(ID, 1000))),
  'musicbrainz.status': none,
  'musicbrainz.credits': params(query, query),
  'musicbrainz.labelReleases': params(query, limit),
  'musicbrainz.archivalReleases': params(need(shape<Omit<ArchivalQuery, 'signal'>>({
    countryCode: ID, tag: TEXT, label: TEXT, yearFrom: num, yearTo: num, limit: count,
  }))),
  'wikidata.artists': params(need(catalogQuery)),
  'wikidata.identify': params(need(list(shape<ArtistLookup>({ name: TEXT, wikidataId: ID, youtubeId: ID }, ['name']), 1000))),
  'indie.releases': params(need(shape<IndieQuery>({ countryCode: ID, tag: TEXT, order: oneOf<IndieOrder>({ new: true, top: true, rand: true }) }, ['order']))),
  'crates.info': none,
  'crates.dig': params(need(shape<CrateQuery>({ countryCode: ID, countries: strings(1000), tags: strings(500), years, guesses: bool, limit: count }))),
  'crates.alive': params(id),
  'crates.past': params(need(strings(2000))),
  'crates.discs': params(query),
  'crates.byLabel': params(query, limit),
  'crates.archaeology': params(need(shape<CrateQuery>({ countryCode: ID, countries: strings(1000), tags: strings(500), years, guesses: bool, limit: count }))),
  'archive.search': params(need(shape<Omit<ArchiveQuery, 'signal'>>({
    query: TEXT,
    country: TEXT,
    creators: strings(100),
    yearFrom: num,
    yearTo: num,
    collections: list(oneOf<ArchiveCollection>(Object.fromEntries(ARCHIVE_COLLECTIONS.map((c) => [c, true])) as Record<ArchiveCollection, true>), 5),
    rows: count,
    page: count,
  }))),
  'archive.item': params(id),
  'radio.stations': params(need(shape<Omit<RadioQuery, 'signal'>>({ countryCode: ID, tag: TEXT, name: TEXT, limit: count }))),
  'ai.status': none,
  'ai.run': params(
    need((v) => sanitizeJob(v) ?? BAD),
    need(provider),
    optional(shape<AiChoice>({ model: ID, effort: ID })),
    optional(ID),
  ),
  'ai.cancel': params(id),
  'ai.limits': params(need(provider)),
  'ai.keyStatus': params(need((v) => (isKeyId(v) ? v : BAD))),
  'knowledge.summary': params(query, optional((v) => (typeof v === 'string' ? ID(v) : summaryOptions(v)))),
  'knowledge.scene': params(need(shape<WikiSceneOptions>({ countryCode: ID, genre: TEXT, formedFrom: num, formedTo: num }, ['countryCode', 'genre']))),
  'knowledge.pages': params(need(shape<WikiPageQuery>(
    {
      lang: oneOf<WikiLang>({ es: true, en: true, pt: true, fr: true, it: true, de: true }),
      search: TEXT,
      titles: strings(500),
      namespace: oneOf<0 | 14>({ 0: true, 14: true }),
      limit: count,
      offset: count,
      text: bool,
    },
    ['lang'],
  ))),
  'knowledge.tagged': params(need(shape<TagQuery>({ tags: strings(500), all: bool, limit: count }, ['tags']))),
  'knowledge.tempos': params(need(list(shape<SongRef>({ artist: TEXT, title: TEXT }, ['artist', 'title']), MAX_TEMPO_SONGS))),
  'library.sync': params(need(library)),
  'desk.play': params(need(shape<DeskPlay>({ tracks: kept(track, 5000), index: num, position: num, title: TEXT }, ['tracks']))),
} satisfies Record<LinkChannel, Validator>;

/** Los argumentos limpios, o `null` si no se pueden aceptar. */
export function cleanLinkArgs(channel: string, args: unknown): unknown[] | null {
  if (!Object.hasOwn(LINK_ARGS, channel) || !Array.isArray(args)) return null;
  return LINK_ARGS[channel as LinkChannel](args);
}

/** Envuelve lo que ejecuta una petición del enlace: nada llega sin pasar por la tabla. */
export function guardLink<Rest extends unknown[]>(
  call: (channel: LinkChannel, args: unknown[], ...rest: Rest) => Promise<unknown>,
): (channel: LinkChannel, args: unknown[], ...rest: Rest) => Promise<unknown> {
  return async (channel, args, ...rest) => {
    const clean = cleanLinkArgs(channel, args);
    // El mensaje no repite lo recibido.
    if (!clean) throw new Error(encodeBridgeError('UNSUPPORTED', 'Petición inválida.'));
    return call(channel, clean, ...rest);
  };
}
