import { IDENTIFY_BATCH } from '@shared/musicbrainz';
import { SCENE_TIMEOUT_MS } from '@shared/aiUsage';
import type { SceneAiArtist } from '@shared/aiTasks';
import type { AtlasBridge, MusicBrainzQuery } from '@shared/bridge';
import { plausibleTags } from '@shared/genreEra';
import { bestRecording, leadArtist, songKey, spotifyTrackQuery } from '@shared/trackMatch';
import type { AccountsState, ArtistIdentity, Popularity, Track } from '@shared/types';
import { applyPopularity, mergeResults, probeArtistFame } from './discovery';
import { avoids, isSingleTrack, looksLikeChannel } from './quality';
import { rankTracks } from './ranking';
import { distinctiveName } from './catalog';
import { describeArtist, identifyArtists, identityKey, identitySource, identityUrl } from './identity';
import { ageOf, alreadyOut, pastOf, type Past } from './past';
import { activeDuring, genreFit, matchesGenre, releaseFits } from './relevance';
import { readSceneCache, sceneCacheKey, writeSceneCache, type CachedSceneArtist } from './sceneCache';
import { admitSceneArtist, attachCatalogIdentity, candidateKey, enforceUncheckedCap, mergeSceneCandidate, summarizeOrigins, type RawSceneCandidate, type SceneCandidate } from './sceneEvidence';
import { crateArtists } from './crates';
import { bringsSong, indieArtists, indieSong } from './indie';
import type { ScenePlan } from './sceneIntent';
import type { LeftOut, WhyOut } from './leftOut';

/**
 * Orquestación «escena primero»:
 *  1) Caché, Wikipedia, MusicBrainz, Wikidata y Bandcamp en paralelo.
 *  2) Verificación de artistas por lotes (máx. 2 lotes pendientes).
 *  3) Canciones de cada artista admitido con 8 trabajadores (`artistSongs` → `resolveSong` → Spotify).
 *  4) Admisión única, publicación incremental (~250 ms) y reconciliación por ID.
 *  5) Si aún faltan canciones, quien llama completa con su propia búsqueda (`beforeWeb`); la investigación
 *     web con tu IA, que tarda minutos, solo sale si ni así alcanza, y con lo encontrado ya en pantalla.
 */

const MAX_INITIAL_CANDIDATES = 60;
const SONG_WORKERS = 8;
/** La investigación web no retiene la exploración más que esto; lo que alcanzó a encontrar se guarda. */
const WEB_WAIT_MS = Math.min(SCENE_TIMEOUT_MS, 150_000);
const EMIT_MS = 250;

export interface SceneAiSource {
  provider: string;
  model?: string;
  /** Lanza la investigación web en segundo plano y entrega cada artista apenas se cierra su JSON. */
  run(args: {
    plan: ScenePlan;
    signal: AbortSignal;
    onArtist: (artist: SceneAiArtist) => void;
  }): Promise<void>;
}

export interface ScenePipelineOptions {
  bridge: AtlasBridge;
  accounts: AccountsState;
  plan: ScenePlan;
  count: number;
  popularity: Popularity;
  avoid: string[];
  signal?: AbortSignal;
  fresh?: boolean;
  /** Canciones por artista en búsqueda de canciones (p. ej. 20). */
  artistSongs?: AtlasBridge['ytm']['artistSongs'];
  aiWeb?: SceneAiSource;
  /** Antes de investigar en la web: recibe lo que hay y dice cuántas canciones siguen faltando (0 = no hace falta). */
  beforeWeb?: (tracks: Track[]) => Promise<number>;
  exclude?: (track: Track) => boolean;
  fame?: Map<string, number>;
  onProgress?: (message: string) => void;
  onUpdate?: (tracks: Track[], meta: ScenePipelineProgress) => void;
  /** Consulta estructurada de artistas en los catálogos. */
  artistQuery?: MusicBrainzQuery;
}

export interface ScenePipelineProgress {
  verifiedCount: number;
  totalRequested: number;
  investigatingWeb: boolean;
  sources: string[];
  wikiFailed: boolean;
  mbFailed: boolean;
  wikidataFailed?: boolean;
  aiFailed: boolean;
  aiProblem?: string;
}

export interface ScenePipelineResult {
  tracks: Track[];
  meta: ScenePipelineProgress;
  candidates: SceneCandidate[];
  /** Canciones de artistas que no pasaron la comprobación. */
  leftOut?: LeftOut[];
}

/** Lo que la comprobación de un artista dice de por qué no entró; lo demás es de la época. */
const OUT: Record<string, WhyOut> = {
  'wrong-country': 'country', 'wrong-genre': 'genre', 'no-genre-evidence': 'genre',
  'no-origin-evidence': 'unsure', 'ambiguous-homonym': 'unsure', 'not-a-group': 'unsure',
};

const isCancelled = (signal?: AbortSignal) => Boolean(signal?.aborted);

async function runWithAbort<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise.catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
        if (signal) {
          onAbort = () => resolve(null);
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function toCached(raw: RawSceneCandidate): CachedSceneArtist | null {
  if (raw.source === 'cache' || bringsSong(raw.source)) return null;
  return {
    name: raw.name,
    countryCode: raw.countryCode,
    genre: raw.genre,
    formed: raw.formed,
    debut: raw.debut,
    city: raw.city,
    source: raw.source,
    provider: raw.provider,
    urls: raw.urls,
    wikiUrl: raw.wikiUrl,
    wikidataId: raw.wikidataId,
    wikiGenreConfirmed: raw.wikiGenreConfirmed,
  };
}

/**
 * Ejecuta el flujo «escena primero». Nunca lanza por fallos parciales de Wikipedia, MB, YTM o IA.
 */
export async function runScenePipeline(opts: ScenePipelineOptions): Promise<ScenePipelineResult> {
  const { bridge, accounts, plan, count, popularity, avoid, exclude } = opts;
  const work = new AbortController();
  const signal = opts.signal ? AbortSignal.any([opts.signal, work.signal]) : work.signal;
  const fame = opts.fame ?? new Map<string, number>();
  const maxPerArtist = count <= 10 ? 1 : 2;
  const candidates = new Map<string, SceneCandidate>();
  /** Pistas por clave de candidato (en orden de relevancia). */
  const tracksByArtist = new Map<string, Track[]>();
  /** Claves ya consultadas para canciones (para no repetir llamadas). */
  const fetchedSongs = new Set<string>();
  /** Claves ya encoladas en MusicBrainz `identify`. */
  const queuedIdentify = new Set<string>();
  /** Claves cuyas canciones deben consultarse ahora. */
  const songQueue: string[] = [];
  /** Artistas de Bandcamp: se alternan con los de los catálogos, para que convivan conocidos y rarezas. */
  const indieQueue: string[] = [];
  let indieTurn = false;
  const identifyQueue: string[] = [];

  let wikiFailed = false;
  let mbFailed = false;
  let wikidataFailed = false;
  let aiFailed = false;
  let aiProblem: string | undefined;
  let investigatingWeb = false;
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  /** Cuántas canciones comprobadas bastan para dejar de buscar. */
  let goal = count;
  let gotEnough: () => void = () => undefined;
  const enough = new Promise<void>((resolve) => { gotEnough = resolve; });
  const discardedIds = new Set<string>();
  const lastTracks = new Map<string, Track>();
  // Caché por generación para evitar recalcular `buildSnapshot()` completo en cada callback de `pumpSongs`.
  let generation = 0;
  let cachedSnap: { gen: number; value: { tracks: Track[]; meta: ScenePipelineProgress } } | null = null;
  const invalidate = () => { generation++; };

  const aiCtl = new AbortController();
  const forwardAbort = () => aiCtl.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  const artistSongsFn = opts.artistSongs ?? bridge.ytm.artistSongs;

  const isTrackAllowed = (t: Track): boolean => {
    if (discardedIds.has(t.id)) return false;
    if (!isSingleTrack(t)) return false;
    if (avoids(t, avoid)) return false;
    if (looksLikeChannel(t.artist, plan.countryCode ? [plan.countryCode] : [])) return false;
    if (plan.countryCode && t.countryCode && !t.countryUnchecked && t.countryCode !== plan.countryCode) return false;
    if (exclude?.(t)) return false;
    if (plan.emerging && (t.views ?? 0) > 1_000_000) return false;
    // Un año fuera del período descarta; la falta de año se resuelve después (`datedFor`).
    return releaseFits(t, plan.released, true);
  };
  /**
   * Con años escritos («2024 a 2026») solo valen canciones fechadas. Con una década, también una
   * sin año si su artista estaba en actividad entonces: queda detrás de las fechadas.
   */
  const datedFor = (t: Track, candidate: SceneCandidate): boolean => {
    if (!plan.released || t.year) return true;
    if (!plan.undatedOk) return false;
    const known = candidate.catalog;
    return activeDuring(known?.begin ? known : { type: 'group', begin: candidate.formed ? String(candidate.formed) : undefined, end: known?.end }, plan.released);
  };

  const buildSnapshot = (): { tracks: Track[]; meta: ScenePipelineProgress } => {
    const chosen: Track[] = [];
    const strength = new Map<string, number>();
    for (const [key, candidate] of candidates) {
      const admission = admitSceneArtist(candidate, plan);
      if (admission.status === 'rejected') {
        for (const t of tracksByArtist.get(key) ?? []) discardedIds.add(t.id);
        continue;
      }
      const channels = candidate.catalog?.youtubeIds ?? [];
      const songs = (tracksByArtist.get(key) ?? []).filter((t) => isTrackAllowed(t) && datedFor(t, candidate) &&
        (!channels.length || !t.artistId || channels.includes(t.artistId)));
      // Filtrar el repertorio completo antes de escoger una o dos canciones por artista.
      const fitting = applyPopularity(songs, popularity, songs.length, fame).kept;
      const list = mergeResults([plan.released ? [...fitting.filter((t) => t.year), ...fitting.filter((t) => !t.year)] : fitting], maxPerArtist, maxPerArtist);
      if (!list.length) continue;
      const catalog = candidate.catalog;
      const source = catalog ? identitySource(catalog) : undefined;
      const about = catalog ? describeArtist(catalog) : undefined;
      const genreSource = catalog && matchesGenre(plausibleTags(catalog), plan.genres)
        ? source
        : candidate.wikiGenreConfirmed ? 'wikipedia' as const : candidate.editorialGenreConfirmed ? 'ai' as const : undefined;
      const enrichTrack = (t: Track): Track => {
        const prev = lastTracks.get(t.id);
        // «Juice», «Alpha»: hay varios con ese nombre y la ficha no dice cuál es su canal. Puede ser de otro.
        // De una banda nueva hay pocas pistas: con un nombre corriente («Kolumbia») tampoco se da por hecho.
        const other = !channels.length && (Boolean(t.nameShared) || Boolean(candidate.nameInDoubt) || (plan.emerging && !bringsSong(t.origin) && !distinctiveName(candidate.name)));
        const unsure = other || admission.countryUnchecked;
        const enriched: Track = {
          ...prev,
          ...t,
          countryCode: unsure ? undefined : (admission.countryCode ?? t.countryCode),
          countrySource: !unsure && catalog?.countryCode ? source : t.countrySource,
          countryHint: plan.countryCode ?? t.countryHint,
          countryUnchecked: unsure || undefined,
          popularityUnchecked: t.popularityUnchecked || undefined,
          city: other ? t.city : admission.city ?? t.city,
          // La ficha puede ser de un catálogo y la ciudad, de la IA que propuso al artista.
          cityUnchecked: other || !admission.city ? t.cityUnchecked : admission.city !== catalog?.area || undefined,
          ...(about && catalog && !other ? { about, aboutSource: source, aboutUrl: identityUrl(catalog) } : {}),
          style: t.style ?? plan.genre,
          genreSource: other ? undefined : genreSource,
        };
        lastTracks.set(t.id, enriched);
        return enriched;
      };
      // Figurar en la categoría de Wikipedia de la escena la acredita tanto como sus etiquetas.
      const level = Math.max(candidate.wikiGenreConfirmed ? 0.6 : 0, catalog ? genreFit(plausibleTags(catalog), plan.genres) : 0);
      for (const t of list) {
        chosen.push(enrichTrack(t));
        strength.set(t.id, level);
      }
    }
    const ordered = rankTracks(mergeResults([chosen], chosen.length, maxPerArtist), {
      strength: (t) => (plan.genres.length ? strength.get(t.id) : undefined),
      needsYear: Boolean(plan.released),
      needsCountry: Boolean(plan.countryCode),
    });
    const finalTracks = enforceUncheckedCap(ordered, count);
    const verifiedCount = finalTracks.filter((t) => !t.countryUnchecked && !t.popularityUnchecked).length;
    return {
      tracks: finalTracks,
      meta: {
        verifiedCount,
        totalRequested: count,
        investigatingWeb,
        sources: summarizeOrigins(candidates.values()),
        wikiFailed,
        mbFailed,
        wikidataFailed,
        aiFailed,
        aiProblem,
      },
    };
  };

  const getSnapshot = (): { tracks: Track[]; meta: ScenePipelineProgress } => {
    if (cachedSnap && cachedSnap.gen === generation) return cachedSnap.value;
    const value = buildSnapshot();
    cachedSnap = { gen: generation, value };
    return value;
  };

  const emitNow = () => {
    dirty = false;
    if (emitTimer) {
      clearTimeout(emitTimer);
      emitTimer = null;
    }
    if (isCancelled(signal)) return;
    const snap = getSnapshot();
    opts.onUpdate?.(snap.tracks, snap.meta);
  };

  const scheduleEmit = () => {
    invalidate();
    dirty = true;
    if (emitTimer || isCancelled(signal)) return;
    emitTimer = setTimeout(() => {
      emitTimer = null;
      if (dirty) emitNow();
    }, EMIT_MS);
  };

  const verifiedCount = () => getSnapshot().meta.verifiedCount;

  /** De una banda nueva sin fecha de formación, el año de su primer disco se sabrá al pedir sus canciones. */
  const worthSongs = (cand: SceneCandidate): boolean => {
    const { status, reason } = admitSceneArtist(cand, plan);
    return status !== 'rejected' || (reason === 'missing-origin-year' && !fetchedSongs.has(cand.key));
  };

  const enqueueSongs = (key: string) => {
    if (fetchedSongs.has(key)) return;
    const cand = candidates.get(key);
    if (!cand) return;
    if (!worthSongs(cand)) return;
    fetchedSongs.add(key);
    (bringsSong(cand.catalog?.source) ? indieQueue : songQueue).push(key);
    pumpSongs();
  };

  const firstRelease = (cand: SceneCandidate, year: number | undefined) => {
    if (year && cand.formed === undefined) cand.debut = Math.min(cand.debut ?? year, year);
  };

  /** Con las canciones del artista delante, lo que Discogs dice de su antigüedad. */
  const judgeAge = (cand: SceneCandidate, past: Past | undefined, songs: Track[]) => {
    if (!plan.emerging || !plan.formed) return;
    const age = ageOf(past, songs, plan.formed, plan.countryCode);
    if (age === 'old') cand.debut = Math.min(cand.debut ?? Infinity, past!.discs[0].year);
    if (age === 'doubt') cand.nameInDoubt = true;
  };

  const fetchSongsFor = async (cand: SceneCandidate): Promise<Track[]> => {
    const past = plan.released || plan.emerging ? (await pastOf(bridge, [cand.name])).get(cand.name) : undefined;
    return (await findSongs(cand, past)).filter((t) => !alreadyOut(past, t, plan.released));
  };

  const findSongs = async (cand: SceneCandidate, past: Past | undefined): Promise<Track[]> => {
    const out: Track[] = [];
    // 0) Artista de Bandcamp o Discogs: se busca la canción de su disco, no su nombre (que puede llevar otro).
    if (cand.indie && !cand.catalog?.youtubeIds?.length) {
      const song = await indieSong(bridge, cand.indie, (t) => !discardedIds.has(t.id) && isSingleTrack(t));
      if (song && isTrackAllowed(song)) out.push(song);
      if (bringsSong(cand.catalog?.source)) {
        if (!song) return [];
        const unknownStart = plan.emerging && cand.formed === undefined;
        // Su página dice desde cuándo publica, y da más canciones.
        const more = song.artistId && song.kind === 'song' && (unknownStart || !out.length)
          ? await artistSongsFn(cand.name, 20, song.artistId, plan.released).catch(() => []) : [];
        firstRelease(cand, more.find((t) => t.artistSince)?.artistSince ?? (Number(cand.indie.releases?.map((r) => r.year).sort()[0]) || undefined));
        judgeAge(cand, past, [song, ...more]);
        for (const t of more) if (!out.some((o) => o.id === t.id) && leadArtist(cand.name, t.artist) && isTrackAllowed(t)) out.push({ ...t, origin: song.origin });
        if (out[0] && more[0]?.audience) out[0] = { ...out[0], audience: more[0].audience, artistSince: more[0].artistSince };
        return out;
      }
    }
    // 1) Canciones del artista en YouTube Music (`artistSongs`).
    if (artistSongsFn) {
      const channel = cand.catalog?.youtubeIds?.[0];
      // Sin época ni rareza que buscar, bastan las primeras: abrir más discos solo gasta tiempo.
      const list = await artistSongsFn(cand.name, plan.released || popularity === 'hidden' ? 20 : 5, channel, plan.released).catch(() => []);
      if (!list[0]?.nameShared || channel) firstRelease(cand, list.find((t) => t.artistSince)?.artistSince);
      judgeAge(cand, past, list);
      for (const t of list) {
        if (leadArtist(cand.name, t.artist) && isTrackAllowed(t)) out.push({ ...t, origin: t.origin ?? 'ytm-search' });
      }
    }
    // 2) Respaldo con búsqueda directa (`resolveSong`-style) si `artistSongs` no trajo suficientes pistas fechadas.
    if (!out.length && !isCancelled(signal)) {
      const found = await bridge.ytm.search(cand.name, { limit: 10, kinds: ['song', 'video'] }).catch(() => []);
      for (const t of found) {
        if (leadArtist(cand.name, t.artist) && isTrackAllowed(t)) out.push({ ...t, origin: t.origin ?? 'ytm-search' });
      }
    }
    // 3) Respaldo con Spotify si está conectado y sigue faltando año o pista reproducible.
    if ((!out.length || (plan.released && !out.some((t) => t.year))) && accounts.spotify.connected && !isCancelled(signal) && verifiedCount() < goal) {
      const sp = await bridge.spotify.search(cand.name, 6).catch(() => []);
      for (const t of sp) {
        if (isCancelled(signal) || verifiedCount() >= goal) break;
        if (!leadArtist(cand.name, t.artist) || !releaseFits(t, plan.released, false)) continue;
        const yt = await bridge.ytm.search(spotifyTrackQuery(t.artist, t.title), { limit: 6, kinds: ['song', 'video'] }).catch(() => []);
        if (isCancelled(signal) || verifiedCount() >= goal) break;
        // La versión de YouTube suele omitir el año: se verifica después de heredar el año de Spotify.
        const playable = yt.filter(
          (r) => !discardedIds.has(r.id) && isSingleTrack(r) && !avoids(r, avoid) && !looksLikeChannel(r.artist, plan.countryCode ? [plan.countryCode] : []) && !exclude?.(r),
        );
        const match = bestRecording(playable, t.artist, t.title);
        if (match) {
          const merged: Track = {
            ...match,
            year: match.year ?? t.year,
            spotifyUri: match.spotifyUri ?? t.spotifyUri,
            origin: 'spotify',
          };
          if (releaseFits(merged, plan.released, false)) out.push(merged);
        }
      }
    }
    // El máximo conocido del artista evita que una subida pequeña de un intérprete famoso
    // aparezca como desconocida. El sondeo se comparte con las exploraciones generales.
    if (popularity !== 'any' && applyPopularity(out, popularity, out.length, fame).kept.length && !isCancelled(signal)) {
      await runWithAbort(probeArtistFame(bridge, [cand.name], signal, fame), 2500, signal);
    }
    return out;
  };

  /** Una consulta de MusicBrainz fecha las canciones de hasta 16 artistas y descubre las que faltan. */
  const dateWithCatalog = async (): Promise<void> => {
    const byId = new Map<string, string>();
    for (const [key, candidate] of candidates) {
      const id = candidate.catalog?.musicBrainzId;
      if (!id || byId.size >= 16 || admitSceneArtist(candidate, plan).status === 'rejected') continue;
      if (!(tracksByArtist.get(key) ?? []).some((t) => t.year)) byId.set(id, key);
    }
    if (!byId.size) return;
    const recordings = (await runWithAbort(bridge.musicbrainz.recordings([...byId.keys()].sort(), plan.released!), 4000, signal).catch(() => null)) ?? [];
    const titles = new Map<string, Array<{ title: string; year: string }>>();
    for (const r of recordings) {
      const key = byId.get(r.artistId);
      if (key) titles.set(key, [...(titles.get(key) ?? []), r]);
    }
    await Promise.all([...titles].map(async ([key, list]) => {
      const years = new Map(list.map((r) => [songKey(r.title), r.year]));
      const songs = (tracksByArtist.get(key) ?? []).map((t) => (t.year ? t : { ...t, year: years.get(songKey(t.title)) }));
      if (!songs.some((t) => t.year) && !isCancelled(signal)) {
        const name = candidates.get(key)!.name;
        const found = await bridge.ytm.search(`${name} ${list[0].title}`, { limit: 8, kinds: ['song', 'video'] }).catch(() => []);
        const match = bestRecording(found.filter(isTrackAllowed), name, list[0].title);
        if (match) songs.unshift({ ...match, year: list[0].year, origin: 'ytm-search' });
      }
      tracksByArtist.set(key, songs);
    }));
    scheduleEmit();
  };

  let activeSongWorkers = 0;
  const songDoneWaiters: Array<() => void> = [];
  const songsIdle = () => activeSongWorkers === 0 && !songQueue.length && !indieQueue.length;
  const checkSongIdle = () => {
    if (songsIdle()) {
      for (const r of songDoneWaiters.splice(0)) r();
    }
  };
  const pumpSongs = () => {
    while (activeSongWorkers < SONG_WORKERS && (songQueue.length || indieQueue.length) && !isCancelled(signal)) {
      indieTurn = !indieTurn;
      const key = (indieTurn ? indieQueue.shift() ?? songQueue.shift() : songQueue.shift() ?? indieQueue.shift())!;
      const cand = candidates.get(key);
      if (!cand) continue;
      activeSongWorkers++;
      void fetchSongsFor(cand)
        .then((list) => {
          if (list.length && !isCancelled(signal)) {
            tracksByArtist.set(key, list);
            scheduleEmit();
            // Ya hay suficientes: no se piden más canciones y se corta la investigación web.
            if (verifiedCount() >= goal) {
              songQueue.length = 0;
              // Con una época pedida, los discos de Discogs traen el año: mejor uno más que rellenar con canciones sin fecha.
              if (plan.released && indieQueue.length && getSnapshot().tracks.filter((t) => t.year && !t.countryUnchecked).length < goal) return;
              indieQueue.length = 0;
              gotEnough();
              if (investigatingWeb) aiCtl.abort();
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          activeSongWorkers--;
          pumpSongs();
          checkSongIdle();
        });
    }
    checkSongIdle();
  };

  const waitSongsIdle = () =>
    songsIdle()
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          songDoneWaiters.push(resolve);
        });

  // Verificación por lotes de 10 en MusicBrainz, máx. 2 lotes pendientes simultáneos.
  let activeIdentify = 0;
  let identifyScheduled = false;
  const identifyWaiters: Array<() => void> = [];
  const checkIdentifyIdle = () => {
    if (activeIdentify === 0 && !identifyQueue.length) {
      for (const r of identifyWaiters.splice(0)) r();
    }
  };
  const pumpIdentify = () => {
    while (activeIdentify < 2 && identifyQueue.length && !isCancelled(signal)) {
      const batchKeys = identifyQueue.splice(0, IDENTIFY_BATCH).filter((key) => !candidates.get(key)?.catalogChecked);
      const batchNames = batchKeys.map((k) => candidates.get(k)?.name).filter((n): n is string => Boolean(n));
      if (!batchNames.length) continue;
      activeIdentify++;
      const references = new Map(batchKeys.flatMap((key) => {
        const candidate = candidates.get(key);
        return candidate?.wikidataId ? [[identityKey(candidate.name), { name: candidate.name, wikidataId: candidate.wikidataId }] as const] : [];
      }));
      void identifyArtists(bridge, batchNames, { signal, references })
        .then((found) => {
          if (isCancelled(signal)) return;
          for (const key of batchKeys) {
            const cand = candidates.get(key);
            if (!cand) continue;
            const list = found.get(identityKey(cand.name));
            if (list === null) {
              mbFailed = true;
              invalidate();
            } else if (list !== undefined) {
              attachCatalogIdentity(cand, list, plan.countryCode ? [plan.countryCode] : []);
              invalidate();
            }
            if (!worthSongs(cand)) {
              for (const t of tracksByArtist.get(key) ?? []) discardedIds.add(t.id);
              scheduleEmit();
            } else {
              enqueueSongs(key);
            }
          }
        })
        .catch(() => {
          mbFailed = true;
          for (const key of batchKeys) enqueueSongs(key);
        })
        .finally(() => {
          activeIdentify--;
          pumpIdentify();
          checkIdentifyIdle();
        });
    }
    checkIdentifyIdle();
  };

  const waitIdentifyIdle = () =>
    activeIdentify === 0 && !identifyQueue.length
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          identifyWaiters.push(resolve);
        });

  const scheduleIdentify = () => {
    if (identifyScheduled) return;
    identifyScheduled = true;
    queueMicrotask(() => {
      identifyScheduled = false;
      pumpIdentify();
    });
  };

  const addCandidate = (raw: RawSceneCandidate, immediate = false) => {
    const key = candidateKey(raw.name);
    if (!key) return;
    const isNew = !candidates.has(key);
    if (isNew && !immediate && raw.source !== 'ai-web' && candidates.size >= MAX_INITIAL_CANDIDATES) return;
        const entry = mergeSceneCandidate(candidates, raw);
    if (!entry) return;
    invalidate();
    if (!entry.catalogChecked && !queuedIdentify.has(entry.key)) {
      queuedIdentify.add(entry.key);
      identifyQueue.push(entry.key);
      scheduleIdentify();
    } else if (entry.catalogChecked) {
      if (worthSongs(entry)) enqueueSongs(entry.key);
      else {
        for (const t of tracksByArtist.get(entry.key) ?? []) discardedIds.add(t.id);
      }
      if (tracksByArtist.has(entry.key)) scheduleEmit();
    }
  };

  try {
    opts.onProgress?.('Investigando artistas de la escena…');
    const wikiKey = sceneCacheKey(plan.key, { source: 'wiki' });
    const aiKey = opts.aiWeb ? sceneCacheKey(plan.key, { source: 'ai', provider: opts.aiWeb.provider, model: opts.aiWeb.model }) : '';

    // Lo que la IA ya investigó de esta escena entra gratis desde el principio.
    const cachedAi = aiKey && plan.canUseAiWeb && !opts.fresh ? await readSceneCache(aiKey) : null;
    for (const a of cachedAi && cachedAi.status !== 'failed' ? cachedAi.artists : []) addCandidate({ ...a, source: 'ai-web' }, true);

    /** Investigación web con tu IA. Gasta tu plan: solo sale si los catálogos no completan la escena. */
    const investigate = async (source: SceneAiSource): Promise<void> => {
      investigatingWeb = true;
      const collected: CachedSceneArtist[] = [];
      const keep = (status: 'ok' | 'partial' | 'failed') => writeSceneCache(aiKey, { status, artists: collected, sources: [source.provider] });
      try {
        await source.run({
          plan,
          signal: aiCtl.signal,
          onArtist: (artist) => {
            if (isCancelled(signal)) return;
            const raw: RawSceneCandidate = {
              name: artist.name,
              countryCode: artist.countryCode,
              genre: artist.genre,
              formed: artist.formed,
              debut: artist.debut,
              city: artist.city,
              source: 'ai-web',
              provider: source.provider,
              urls: artist.sources,
            };
            const cached = toCached(raw);
            if (cached) collected.push(cached);
            addCandidate(raw, true);
            opts.onProgress?.(`Tu IA investiga en la web: encontró a ${artist.name}…`);
          },
        });
        await keep(collected.length ? 'ok' : 'partial');
      } catch (error) {
        // Cortada a propósito (ya hay suficientes, o cancelaste): lo encontrado ya se pagó y se guarda.
        if (aiCtl.signal.aborted) {
          if (collected.length) await keep('partial');
          return;
        }
        aiFailed = true;
        aiProblem = error instanceof Error ? error.message : String(error);
        await keep(collected.length ? 'partial' : 'failed');
      } finally {
        investigatingWeb = false;
        scheduleEmit();
      }
    };

    // Wikipedia y los catálogos aportan candidatos en paralelo.
    const wikiTask = (async () => {
      if (!plan.canUseWiki || !bridge.knowledge.scene) return;
      const cachedWiki = !opts.fresh ? await readSceneCache(wikiKey) : null;
      if (cachedWiki && cachedWiki.artists.length) {
        for (const a of cachedWiki.artists) addCandidate({ ...a, source: 'wikipedia' });
        return;
      }
      const res = await runWithAbort(
        bridge.knowledge.scene({
          countryCode: plan.countryCode!,
          genre: plan.genres[0] ?? plan.genre!,
          formedFrom: plan.formed?.from,
          formedTo: plan.formed?.to,
        }),
        3500,
        signal,
      );
      if (!res?.length) {
        wikiFailed = true;
        return;
      }
      const toStore: CachedSceneArtist[] = [];
      for (const a of res) {
        const raw: RawSceneCandidate = {
          name: a.name,
          countryCode: plan.countryCode,
          genre: plan.genre,
          formed: a.formed ?? null,
          city: a.city ?? null,
          source: 'wikipedia',
          urls: [a.url],
          wikiUrl: a.url,
          wikidataId: a.wikidataId,
          wikiGenreConfirmed: true,
        };
        const c = toCached(raw);
        if (c) toStore.push(c);
        addCandidate(raw);
      }
      if (toStore.length) {
        await writeSceneCache(wikiKey, { status: 'ok', artists: toStore, sources: ['wikipedia'] });
      }
    })();

    const mbTask = (async () => {
      if (!opts.artistQuery) return;
      const list = await bridge.musicbrainz.artists(opts.artistQuery).catch(() => null);
      if (isCancelled(signal)) return;
      if (!list) {
        mbFailed = true;
        return;
      }
      for (const a of list.slice(0, MAX_INITIAL_CANDIDATES)) {
        const mbIdentity: ArtistIdentity = {
          name: a.name,
          musicBrainzId: a.id,
          countryCode: a.countryCode,
          area: a.area,
          places: a.places,
          type: a.type,
          begin: a.begin,
          end: a.end,
          tags: a.tags,
          disambiguation: a.disambiguation,
          score: a.score,
        };
        addCandidate({
          name: a.name,
          countryCode: a.countryCode,
          formed: a.type?.toLowerCase() === 'group' ? Number(a.begin?.slice(0, 4)) || null : null,
          city: a.area ?? null,
          source: 'musicbrainz',
          catalogCandidates: [mbIdentity],
        });
      }
    })();

    const wdTask = (async () => {
      if (!opts.artistQuery || (!bridge.wikidata && !bridge.catalog)) return;
      const add = (list: ArtistIdentity[]) => {
        for (const a of list) {
          addCandidate({
            name: a.name,
            countryCode: a.countryCode ?? a.countryHint,
            genre: plan.genre,
            formed: a.type === 'Group' ? Number(a.begin?.slice(0, 4)) || null : null,
            city: a.area,
            source: 'wikidata',
            wikidataId: a.wikidataId,
            urls: identityUrl(a) ? [identityUrl(a)!] : [],
            catalogCandidates: [a],
          }, true);
        }
      };
      const list = (await bridge.catalog?.artists({ ...opts.artistQuery, limit: MAX_INITIAL_CANDIDATES }).catch(() => [])) ?? [];
      // El catálogo de la app contesta al instante: sus canciones se piden ya, sin esperar a la red.
      add(list);
      if (list.length < MAX_INITIAL_CANDIDATES / 3 && bridge.wikidata) {
        const live = await runWithAbort(bridge.wikidata.artists(opts.artistQuery), list.length >= 8 ? 4500 : 7000, signal);
        if (!live && !list.length) {
          wikidataFailed = true;
          return;
        }
        const known = new Set(list.map((a) => a.wikidataId));
        add((live ?? []).filter((a) => !known.has(a.wikidataId)).slice(0, MAX_INITIAL_CANDIDATES - list.length));
      }
    })();

    // Lo que publican los propios artistas: ahí están las bandas nuevas que ningún catálogo ha fichado.
    const indieTask = (async () => {
      if (!plan.genres.length && !plan.countryCode) return;
      const request = {
        countryCode: plan.countryCode,
        tags: plan.genres,
        popularity,
        released: plan.released ?? (plan.formed ? { from: plan.formed.from, to: new Date().getFullYear() } : undefined),
        fresh: plan.emerging || Boolean(plan.formed && plan.formed.from >= 2015),
      };
      const add = (list: ArtistIdentity[], source: 'bandcamp' | 'discogs') => {
        if (isCancelled(signal)) return;
        for (const a of list) {
          addCandidate({
            name: a.name,
            countryCode: a.countryCode ?? a.countryHint,
            genre: plan.genre,
            city: a.area,
            source,
            urls: a.url ? [a.url] : [],
            catalogCandidates: [a],
          }, true);
        }
      };
      await Promise.all([
        crateArtists(bridge, request).then((list) => add(list, 'discogs')),
        indieArtists(bridge, request).then((list) => add(list, 'bandcamp')),
      ]);
    })();

    // MusicBrainz falla a menudo, pero en estilos raros es quien más artistas trae: no retiene a los demás
    // y, si llega durante la verificación, todavía entra.
    await Promise.race([enough, Promise.all([wikiTask, wdTask, indieTask, runWithAbort(mbTask, 3000, signal)])]);
    emitNow();

    // Fase 2 (0–8 s): esperar verificación y primeras canciones antes de decidir si esperamos a la web.
    const settle = () => waitIdentifyIdle().then(() => waitSongsIdle());
    const lateArtists = async () => {
      await settle();
      if (verifiedCount() >= count) return;
      await mbTask;
      await settle();
    };
    await runWithAbort(Promise.race([enough, lateArtists()]), 8000, signal);
    emitNow();

    // Con período, el catálogo sabe el año de muchas grabaciones que YouTube Music no fecha.
    if (plan.released && !isCancelled(signal) && verifiedCount() < count) {
      await runWithAbort(dateWithCatalog(), 4000, signal);
      emitNow();
    }

    // Fase 3: la web, solo si aún faltan canciones después de la búsqueda general.
    if (opts.aiWeb && plan.canUseAiWeb && !cachedAi && !isCancelled(signal) && verifiedCount() < count) {
      const missing = opts.beforeWeb ? await opts.beforeWeb(getSnapshot().tracks) : count - verifiedCount();
      if (missing > 0 && !isCancelled(signal)) {
        goal = Math.min(count, verifiedCount() + missing);
        opts.onProgress?.(`Tu IA investiga en la web: faltan ${missing} de ${count}. Ya puedes escuchar lo encontrado.`);
        await runWithAbort(investigate(opts.aiWeb), WEB_WAIT_MS, signal);
        await runWithAbort(waitIdentifyIdle().then(() => waitSongsIdle()), 8000, signal);
        emitNow();
      }
    }
  } finally {
    if (emitTimer) clearTimeout(emitTimer);
    work.abort();
    aiCtl.abort();
    identifyQueue.length = 0;
    songQueue.length = 0;
    indieQueue.length = 0;
    for (const done of identifyWaiters.splice(0)) done();
    for (const done of songDoneWaiters.splice(0)) done();
    signal?.removeEventListener('abort', forwardAbort);
  }

  const final = buildSnapshot();
  const leftOut = [...candidates].flatMap(([key, candidate]): LeftOut[] => {
    const admission = admitSceneArtist(candidate, plan);
    if (admission.status !== 'rejected') return [];
    const about = candidate.catalog;
    return (tracksByArtist.get(key) ?? []).filter((t) => !avoids(t, avoid)).slice(0, maxPerArtist).map((t) => ({
      track: { ...t, countryCode: t.countryCode ?? about?.countryCode, countrySource: t.countrySource ?? (about?.countryCode ? identitySource(about) : undefined) },
      why: OUT[admission.reason ?? ''] ?? 'year',
    }));
  });
  return {
    leftOut,
    tracks: final.tracks,
    meta: { ...final.meta, investigatingWeb: false },
    candidates: [...candidates.values()],
  };
}
