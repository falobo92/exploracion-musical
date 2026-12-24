import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ArtistCatalog, Popularity, Track } from '@shared/types';
import { normalize, shuffle } from '@shared/text';
import { inRegion, regionById } from '@shared/regions';
import { beforeRecords, centuryIn, inYears, yearLabel } from '@shared/searchIntent';
import { plausibleTags } from '@shared/genreEra';
import { countryByCode } from '@/data/countries';
import { errorMessage, bridge } from '@/platform/bridge';
import { describeCriteria, EMPTY_CRITERIA, hasAnyFilter, knownFame, mergeCriteria, scopeCriteria, type Criteria } from '@/lib/discovery';
import { baseNote, cleanStory, runExploration, wikiStory, type ExploreNote } from '@/lib/exploreRun';
import { buildForYou } from '@/lib/forYou';
import { buildMadness, MADNESS_FLAVORS, type MadnessFlavor } from '@/lib/madness';
import { locateArtists, measureAudience } from '@/lib/enrich';
import { chooseTrackIdentity, identityKey, knownIdentities } from '@/lib/identity';
import { interpret, type Interpretation } from '@/lib/interpret';
import { allowedCodes, cleanFilter } from '@/lib/placeFilter';
import { findSearch, knownTracksOf, pickFromKnown, rememberTracks, saveSearch, sceneNote, selectionIsCertain, ttlFor } from '@/lib/knowledge';
import { sceneIntent, type ScenePlan } from '@/lib/sceneIntent';
import { canonicalQuery, searchKey, type SearchQuery } from '@/lib/searchQuery';
import { alreadyOut, leadName, pastOf } from '@/lib/past';
import { matchesGenre, releaseFits } from '@/lib/relevance';
import { countryListening, knownMusic, nextDestinations } from '@/lib/listening';
import { listeningInput } from '@/hooks/useAtlas';
import { passportCounts } from './library';
import { countryByAi, withOrigins } from '@/lib/origins';
import { cleanMix, describeMix, freeStyles, isActive, mixChips, type Mix } from '@/lib/mix';
import { mergeLeftOut, waiting, type LeftOut, type WhyOut } from '@/lib/leftOut';
import { similarTo } from '@/lib/similar';
import { askedOf, proven, withEvidence } from '@/lib/trust';
import { SCENES, type Scene } from '@/data/scenes';
import { ERAS } from '@/data/sceneTraits';
import { pickAi, useAccounts } from './accounts';
import { resolveChoice } from '@shared/aiModels';
import { useSettings } from './settings';
import { useUi } from './ui';

export type { ExploreNote } from '@/lib/exploreRun';
export type ExploreStatus = 'idle' | 'running' | 'done' | 'error';

/** Una búsqueda reciente (para sugerir y predecir). */
export interface RecentSearch {
  text: string;
  criteria: Criteria;
  at: number;
  uses: number;
}

/** Una búsqueda hecha: con palabras, desde el mapa o al azar. */
export interface PastSearch {
  key: string;
  title: string;
  criteria: Criteria;
  at: number;
  uses: number;
  /** Canciones que encontró la última vez. */
  found?: number;
}

const MAX_SEARCHES = 300;

export type LateTrackUpdate = {
  countryCode?: string;
  countrySource?: ArtistCatalog;
  city?: string;
  /** Los demás lugares de su ficha: con ellos se sabe si es de la región pedida. */
  places?: string[];
  about?: string;
  aboutSource?: ArtistCatalog;
  aboutUrl?: string;
  /** Etiquetas de una ficha de artista que contiene información de género. */
  genreTags?: string[];
  year?: string;
  estimatedYear?: boolean;
};

interface ExploreStore {
  criteria: Criteria;
  results: Track[];
  note: ExploreNote | null;
  status: ExploreStatus;
  progress: string;
  error: string | null;
  recent: RecentSearch[];
  /** Todo lo buscado, para el historial. */
  searches: PastSearch[];
  /** La lista de la que parte «Otra parecida». */
  base: { title: string; tracks: Track[] } | null;
  /** Cuántas veces se pidió «otra selección» para la búsqueda actual. */
  variant: number;
  /** Si el usuario eligió manualmente la popularidad (para no pisarla con la popularidad mixta automática). */
  popularityPinned: boolean;
  setCriteria(patch: Partial<Criteria>, options?: { pinPopularity?: boolean }): void;
  /** Al inicio: los filtros de la última lista ya no mandan sobre lo próximo que se pida. */
  leaveResults(): void;
  /** De vuelta a la lista: recupera los suyos. */
  returnToResults(): void;
  run(override?: Partial<Criteria>, options?: { fresh?: boolean }): Promise<void>;
  /** Otra selección para la misma búsqueda (salta la caché y pide variedad). */
  again(): Promise<void>;
  /** Al azar: una escena de un país (el elegido, o cualquiera del mundo). */
  surprise(): Promise<void>;
  /** Música de un lugar que nunca escuchaste (o del país indicado), sin artistas que ya conoces. */
  discoverNew(countryCode?: string): Promise<void>;
  /** Playlist «Para mí»: música probablemente no escuchada basada en tus favoritas e historial. */
  forYou(): Promise<void>;
  /** Playlist «✦ Locura»: mezcla global de máxima variedad sin repetir país, continente, década ni estilo. */
  madness(flavor?: MadnessFlavor): Promise<void>;
  /** «Tu mezcla»: como la Locura, pero con las familias, estilos, años y carácter elegidos. */
  mix(mix: Mix): Promise<void>;
  /** Elige de antemano el próximo destino de «Nuevo para mí». Solo decide: no consulta nada. */
  prepareNew(): void;
  /**
   * Deja a mano una exploración ya guardada para que salga al instante. Por defecto solo lee la caché:
   * pasar el puntero por un botón nunca gasta IA ni MusicBrainz. Con `run` la prepara en vivo
   * (en segundo plano y cancelable).
   */
  prefetch(override: Partial<Criteria>, options?: { run?: boolean }): void;
  /** Como `run`, pero espera a que dejes de cambiar filtros (una sola búsqueda por ráfaga de cambios). */
  runSoon(override?: Partial<Criteria>): void;
  forgetRecent(text: string): void;
  forgetSearch(key: string): void;
  restoreSearch(search: PastSearch): void;
  clearSearches(): void;
  /** Otra lista parecida a esta, con otros artistas y otras canciones. */
  similar(tracks: Track[], title: string, popularity?: Popularity): Promise<void>;
  cancel(): void;
  clear(): void;
  showTracks(tracks: Track[], title: string, criteria?: Criteria): void;
  patchTrack(id: string, patch: Partial<Track>): void;
  /** Lo mismo para varias a la vez, con un solo repintado. */
  patchTracks(patches: ReadonlyMap<string, Partial<Track>>): void;
  /** Saca una canción que un dato nuevo contradice, y la deja entre lo descartado con su motivo. */
  reject(id: string, why: WhyOut, patch: Partial<Track>): void;
  /** Pasa a la lista una canción que había quedado fuera; con `false`, la devuelve. */
  keep(id: string, wanted?: boolean): void;
  /** Aplica hallazgos tardíos y descarta pistas que contradicen los filtros estrictos de la exploración. */
  applyLateFilter(updates: Record<string, LateTrackUpdate>): { removed: number };
}

interface CachedExploration {
  tracks: Track[];
  note: ExploreNote;
}

/** Cantidades de canciones que se pueden pedir; la primera marcada es la de siempre. */
export const COUNT_CHOICES = [10, 20, 30, 50] as const;
export const DEFAULT_COUNT = 20;
/** La opción más cercana (una cantidad guardada de otra versión no deja el selector en blanco). */
export function snapCount(count: number | undefined): number {
  if (!count || !Number.isFinite(count)) return DEFAULT_COUNT;
  return COUNT_CHOICES.reduce((best, c) => (Math.abs(c - count) < Math.abs(best - count) ? c : best), DEFAULT_COUNT as number);
}
/** Espera tras el último cambio de filtros antes de buscar. */
export const RUN_SOON_MS = 600;

/** Si hay pistas sin país o sin popularidad comprobada, la selección se guarda una hora; si no, un mes. */
export const cacheTtlFor = ttlFor;
/** Qué IA y qué modelo escriben: cambiarlos da una exploración nueva, no la guardada. */
function aiSignature(): string {
  const ai = pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider);
  if (!ai) return 'none';
  const choice = resolveChoice(ai, useSettings.getState().aiChoices[ai.id]);
  return `${ai.id}:${choice.model}:${choice.effort}`;
}

/** Lo pedido, ya interpretado: la consulta canónica (JSON), su clave y el plan de escena. */
interface Request {
  interp: Interpretation | null;
  query: SearchQuery;
  key: string;
  plan: ScenePlan | null;
}
const requests = new Map<string, Request>();
function describeRequest(criteria: Criteria): Request {
  const id = JSON.stringify([criteria.text, criteria.countryCode, criteria.scene, criteria.decade, criteria.popularity, criteria.area]);
  const hit = requests.get(id);
  if (hit) return hit;
  const interp = criteria.text.trim() ? interpret(criteria.text) : null;
  const scoped = scopeCriteria(criteria, interp);
  const query = canonicalQuery(scoped, interp);
  const request = { interp, query, key: searchKey(query), plan: sceneIntent(scoped, interp) };
  if (requests.size > 50) requests.delete(requests.keys().next().value!);
  requests.set(id, request);
  return request;
}
/** Exploraciones en curso o preparadas: misma consulta y misma cantidad. */
const runKeyOf = (c: Criteria) => `${describeRequest(c).key}#${c.count}`;

/** La consulta canónica de lo que se muestra ahora (null si no es una búsqueda: «Para mí», una lista). */
export function shownQuery(): SearchQuery | null {
  return shown ? describeRequest(shown.criteria).query : null;
}

let controller: AbortController | null = null;
/** Identifica la intención de explorar, incluso si comparte criterios con otra búsqueda. */
let runId = 0;
export const explorationRunId = (): number => runId;
/** Lo que se muestra ahora y si su búsqueda se puede volver a guardar cuando termina la verificación de fondo. */
let shown: { criteria: Criteria; save: boolean } | null = null;
/** Los filtros de la lista que quedó atrás al volver al inicio: allí se empieza de cero, y son suyos si se regresa a ella. */
let aside: Criteria | null = null;
let persistTimer: ReturnType<typeof setTimeout> | undefined;
/** Exploraciones preparándose en segundo plano, por clave. */
const prefetching = new Map<string, Promise<CachedExploration | null>>();
/** Ejecuciones en vivo en segundo plano (solo con `prefetch(…, { run: true })`), por clave. */
const backgroundRuns = new Map<string, AbortController>();
/** El próximo destino de «Nuevo para mí», ya elegido (no se explora hasta que lo pides). */
let nextNew: Criteria | null = null;
/** Búsqueda que espera a que pares de cambiar filtros. */
let pendingRun: ReturnType<typeof setTimeout> | undefined;

function cancelPendingRun() {
  clearTimeout(pendingRun);
  pendingRun = undefined;
}

/** Cancela lo que corre en segundo plano, salvo la clave indicada (una exploración que se va a reutilizar). */
function abortBackground(keep?: string) {
  for (const [key, ctl] of backgroundRuns) {
    if (key === keep) continue;
    ctl.abort();
    backgroundRuns.delete(key);
    prefetching.delete(key);
  }
}

const storable = (note: ExploreNote): ExploreNote => ({ ...note, storyStatus: note.storyStatus === 'loading' ? 'none' : note.storyStatus });
const HOUR_MS = 3_600_000;
/**
 * Cuánto vale una selección: si tu IA falló, una hora (volver a ella no la consulta de nuevo); si la
 * escena quedó corta, un día, porque los catálogos pueden recuperarse. Lo demás, según su certeza.
 */
const shelfLife = (tracks: Track[], note: ExploreNote, count: number) =>
  // Lo afín depende de listas que cambian: se vuelve a mirar a los tres días.
  note.aiProblem ? HOUR_MS : tracks.length >= count && tracks.some((t) => t.match) ? 72 * HOUR_MS : (note.strictGenres?.length || note.strictPremise) && tracks.length < count ? 24 * HOUR_MS : Infinity;

/** Estilos del artista en su ficha de catálogo, solo si la ficha es la suya con certeza (mismo país). */
function catalogTags(t: Track): string[] | undefined {
  const key = identityKey(t.artist);
  const chosen = key ? chooseTrackIdentity(knownIdentities([t.artist]).get(key), t, t.countryCode ? [t.countryCode] : []) : undefined;
  if (!chosen || chosen.ambiguous || !chosen.certain || chosen.identity.countryCode !== t.countryCode) return undefined;
  return plausibleTags(chosen.identity);
}

/**
 * Guarda lo comprobado: cada canción con su país (y estilo, año y reproducciones) en la base de
 * conocimiento y, si `save`, la búsqueda entera con su consulta canónica.
 */
async function keepVerified(criteria: Criteria, tracks: Track[], note: ExploreNote, save: boolean): Promise<void> {
  const request = describeRequest(criteria);
  await rememberTracks(tracks.filter((t) => !t.match?.near), { tagsOf: catalogTags, sceneGenre: request.plan?.genre });
  // Las que solo rozan el estilo no lo acreditan.
  await rememberTracks(tracks.filter((t) => t.match?.near), { tagsOf: catalogTags });
  if (!save || !tracks.length) return;
  const ai = aiSignature();
  await saveSearch({
    query: request.query,
    criteria,
    count: criteria.count,
    tracks,
    note: storable(note),
    ai: ai === 'none' ? null : ai,
    scene: request.plan?.key,
  }, undefined, shelfLife(tracks, note, criteria.count));
}

/** La verificación de fondo terminó de comprobar algo: se guarda una sola vez por ráfaga de cambios. */
function persistShownSoon(get: () => ExploreStore) {
  if (!shown) return;
  const target = shown;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const { results, note, status } = get();
    if (shown !== target || status !== 'done' || !note) return;
    void keepVerified(target.criteria, results, note, target.save);
  }, 2000);
}

function forgetShown() {
  shown = null;
  aside = null;
  clearTimeout(persistTimer);
}

/** Una frase distinta con la misma consulta: el título sigue lo que escribiste ahora. */
function retitle(note: ExploreNote, saved: Criteria, now: Criteria): ExploreNote {
  const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const before = saved.text.trim();
  const after = now.text.trim();
  if (!before || !after || before === after || note.title !== capitalize(before)) return note;
  return { ...note, title: capitalize(after) };
}

/** ¿La escena se puede armar solo con datos guardados? Solo si todo lo pedido se comprueba en la base. */
function knowledgeCanAnswer(plan: ScenePlan | null, interp: Interpretation | null): plan is ScenePlan & { countryCode: string } {
  if (!plan?.countryCode || !plan.genres.length || plan.bands || plan.emerging || plan.formation || plan.formed) return false;
  if (!interp) return true;
  if (interp.mood || interp.activity || interp.instruments.length || interp.avoid.length || interp.excludeArtists?.length) return false;
  if (interp.semantic || interp.free || interp.region || interp.themes || interp.likeTo) return false;
  // Idioma, «instrumental» o melancolía no constan en la base.
  if (interp.countries.some((c) => c !== plan.countryCode)) return false;
  return !interp.chips.some((c) => /instrumental|melancol/.test(normalize(c)));
}

/** Una escena armada al instante con canciones ya comprobadas en búsquedas anteriores. */
async function fromKnowledge(criteria: Criteria, request: Request): Promise<CachedExploration | null> {
  const { plan, interp } = request;
  if (!knowledgeCanAnswer(plan, interp)) return null;
  const rows = await knownTracksOf(plan.countryCode);
  const pasts = plan.released ? await pastOf(bridge, rows.map((r) => leadName(r.track))) : undefined;
  const current = pasts ? rows.filter(({ track }) => releaseFits(track, plan.released, true) && !alreadyOut(pasts.get(leadName(track)), track, plan.released)) : rows;
  const tracks = pickFromKnown(current, {
    country: plan.countryCode,
    genres: plan.genres,
    released: plan.released,
    popularity: criteria.popularity,
    count: criteria.count,
    fame: knownFame,
  });
  if (!tracks) return null;
  const base = baseNote(criteria, interp);
  // Las que también cumplen y no cupieron. Con popularidad pedida no se sabe cuáles eran.
  const spare = criteria.popularity !== 'any' ? [] : current
    .filter((r) => r.genres.length && matchesGenre(r.genres, plan.genres) && (!plan.released || Boolean(r.year && inYears(r.year, plan.released))))
    .map(({ track, countryCode, countrySource, year }): LeftOut => ({ track: { ...track, countryCode, countrySource, ...(year ? { year, estimatedYear: false } : {}) }, why: 'spare' }));
  // La descripción de esta escena ya escrita en otra búsqueda.
  const previous = await sceneNote(plan.key);
  const story = cleanStory(previous?.story ?? '');
  const where = countryByCode(plan.countryCode)?.name ?? plan.countryCode;
  return {
    tracks,
    note: {
      ...base,
      ...(previous ? { title: previous.title, chips: previous.chips.length ? previous.chips : base.chips, interpretation: previous.interpretation || base.interpretation } : {}),
      story,
      storyStatus: story ? 'done' : 'none',
      source: story ? previous?.source : undefined,
      method: `Armada al instante con ${tracks.length} canciones ya comprobadas en búsquedas anteriores: artistas de ${where} con estilo verificado en catálogos${plan.released ? ' y año de publicación de catálogo' : ''}${criteria.popularity !== 'any' ? ', y reproducciones vistas este mes' : ''}. «Buscar de nuevo» trae otras.`,
      strictCountries: [plan.countryCode],
      strictGenres: plan.genres,
      strictPeriod: plan.released,
      knowledge: true,
      leftOut: mergeLeftOut(tracks, [], previous?.leftOut, spare),
    },
  };
}

/** Lo guardado que responde a esta búsqueda: la misma consulta, o la escena armada con lo comprobado. Nunca consulta la red. */
async function stored(criteria: Criteria): Promise<CachedExploration | null> {
  const request = describeRequest(criteria);
  const record = await findSearch(request.query, { count: criteria.count, aiActive: aiSignature() !== 'none' });
  if (record) return { tracks: record.tracks, note: retitle({ ...record.note, cachedAt: record.savedAt }, record.criteria, criteria) };
  return fromKnowledge(criteria, request);
}

/** Sin descripción guardada para una escena armada con lo comprobado: la de Wikipedia (salvo un período concreto). */
async function knowledgeStory(criteria: Criteria): Promise<Partial<ExploreNote> | null> {
  const { interp, plan } = describeRequest(criteria);
  return plan?.released ? null : wikiStory(criteria, interp);
}

function rememberSearch(recent: RecentSearch[], c: Criteria): RecentSearch[] {
  const text = c.text.trim();
  if (!text) return recent;
  const key = normalize(text);
  const existing = recent.find((r) => normalize(r.text) === key);
  const entry: RecentSearch = { text, criteria: { ...c }, at: Date.now(), uses: (existing?.uses ?? 0) + 1 };
  return [entry, ...recent.filter((r) => normalize(r.text) !== key)].slice(0, 40);
}

const searchId = (c: Criteria) => JSON.stringify([normalize(c.text), c.countryCode, c.area ?? null, c.scene, c.decade, c.popularity]);

function logSearch(searches: PastSearch[], criteria: Criteria): PastSearch[] {
  if (!hasAnyFilter(criteria)) return searches;
  const key = searchId(criteria);
  const before = searches.find((s) => s.key === key);
  const entry: PastSearch = { key, title: describeCriteria(criteria), criteria: { ...criteria }, at: Date.now(), uses: (before?.uses ?? 0) + 1, found: before?.found };
  return [entry, ...searches.filter((s) => s.key !== key)].slice(0, MAX_SEARCHES);
}

/** Lo que esperaba un dato y ya lo tiene pasa a la lista, mientras quepa. Y cada canción lleva su razón al día. */
function admit(results: Track[], note: ExploreNote | null, criteria: Criteria): { results: Track[]; note: ExploreNote | null } {
  if (!note || note.list) return { results, note };
  const asked = askedOf(note, criteria.popularity);
  const ready = new Set(proven(waiting(note), asked).kept.map((t) => t.id));
  const request = criteria.text.trim() || note.title;
  if (!ready.size) return { results: note.forYou || note.similarTo ? results : withEvidence(results, asked, request), note };
  const room = Math.max(0, criteria.count - results.filter((t) => !t.kept).length);
  const come = note.leftOut!.filter((r) => ready.has(r.track.id));
  const enter = new Set(come.slice(0, room).map((r) => r.track.id));
  return {
    results: withEvidence([...results, ...come.slice(0, room).map((r) => r.track)], asked, request),
    note: { ...note, leftOut: note.leftOut!.filter((r) => !enter.has(r.track.id)).map((r) => (ready.has(r.track.id) ? { ...r, why: 'spare' as const } : r)) },
  };
}

/** Corre una exploración sin tocar la interfaz y la guarda en la caché. Se cancela con `abortBackground`. */
function background(criteria: Criteria): Promise<CachedExploration | null> {
  const key = runKeyOf(criteria);
  const ctl = new AbortController();
  backgroundRuns.set(key, ctl);
  return runExploration(criteria, { signal: ctl.signal })
    .then(async ({ tracks, note }) => {
      // Una selección cancelada (o a medias) no se guarda ni se muestra.
      if (ctl.signal.aborted || !tracks.length) return null;
      const result = { tracks, note: storable(note) };
      await keepVerified(criteria, tracks, note, true);
      return result;
    })
    .catch(() => null)
    .finally(() => {
      if (backgroundRuns.get(key) === ctl) backgroundRuns.delete(key);
    });
}

const SURPRISE_HISTORY_MAX = 16;
const surpriseHistory: string[] = [];
const surprisePairKey = (countryCode: string, scene: string) => `${countryCode}::${normalize(scene)}`;

/** ¿La ventana de años de la escena en `ERAS` se solapa con la década pedida? Sin entrada, vale siempre. */
export function sceneFitsDecade(label: string, decade: string): boolean {
  if (!decade) return true;
  const era = ERAS[label];
  if (!era) return true;
  const decStart = Number(decade);
  if (!Number.isFinite(decStart)) return true;
  const decEnd = decStart + 9;
  const [from, to] = era;
  return from <= decEnd && (to === undefined || to >= decStart);
}

function rememberSurprise(countryCode: string, scene: string): void {
  const key = surprisePairKey(countryCode, scene);
  const idx = surpriseHistory.indexOf(key);
  if (idx >= 0) surpriseHistory.splice(idx, 1);
  surpriseHistory.push(key);
  if (surpriseHistory.length > SURPRISE_HISTORY_MAX) surpriseHistory.splice(0, surpriseHistory.length - SURPRISE_HISTORY_MAX);
}

function pickSurpriseScene(codes: string[], decade: string): { code: string; scene: Scene } | null {
  const all = codes.flatMap((code) => (SCENES[code] ?? []).map((scene) => ({ code, scene })));
  if (!all.length) return null;
  const inDecade = decade ? all.filter(({ scene }) => sceneFitsDecade(scene.label, decade)) : all;
  const pool = inDecade.length ? inDecade : all;
  const fresh = pool.filter(({ code, scene }) => !surpriseHistory.includes(surprisePairKey(code, scene.label)));
  const chosen = shuffle(fresh.length ? fresh : pool)[0];
  rememberSurprise(chosen.code, chosen.scene.label);
  return chosen;
}

/** Elige el próximo destino desconocido: país + escena. */
function pickNewDestination(base: Criteria, fixed?: string): Criteria {
  // Evita repetir el país que acaba de sonar (aún puede no figurar en tu historial).
  const code = fixed ?? nextDestinations(countryListening(listeningInput()), 3).find((c) => c !== base.countryCode) ?? Object.keys(SCENES)[0];
  const scene = shuffle(SCENES[code] ?? [])[0];
  return mergeCriteria(base, { text: '', decade: '', countryCode: code, scene: scene?.label ?? '' });
}

export const useExplore = create<ExploreStore>()(
  persist(
    (set, get) => {
      /** Muestra en pantalla una exploración (en vivo, de la caché o preparada). */
      const execute = async (
        criteria: Criteria,
        options: { fresh?: boolean; novelty?: boolean; surprise?: boolean; avoidArtists?: string[]; prepared?: Promise<CachedExploration | null> } = {},
      ) => {
        runId++;
        controller?.abort();
        cancelPendingRun();
        const local = new AbortController();
        controller = local;
        const live = () => controller === local;
        const key = runKeyOf(criteria);
        forgetShown();
        // Lo que se preparaba en segundo plano para otra cosa deja de gastar; solo se conserva lo que esta búsqueda aprovecha.
        abortBackground(options.fresh || options.novelty ? undefined : key);
        // La búsqueda puede resolverse antes del próximo render (caché o lista guardada).
        useUi.getState().beginResults();
        const surprisePlace = countryByCode(criteria.countryCode)?.name;
        const startProgress = options.surprise && (criteria.scene || surprisePlace)
          ? `Sorpresa: ${[criteria.scene, surprisePlace].filter(Boolean).join(', ')}…`
          : 'Preparando la exploración…';
        set({ criteria, status: 'running', progress: startProgress, error: null, results: [], note: null, base: null, recent: rememberSearch(get().recent, criteria), searches: logSearch(get().searches, criteria) });
        const counted = (found: number) => set({ searches: get().searches.map((s) => (s.key === searchId(criteria) ? { ...s, found } : s)) });

        // 1) Lo ya guardado (la misma consulta, o la escena con canciones comprobadas) o lo que se estaba preparando: al instante.
        if (!options.fresh) {
          const ready =
            options.prepared ??
            (options.novelty ? undefined : prefetching.get(key)) ??
            (options.novelty ? undefined : stored(criteria));
          if (ready) {
            set({ progress: 'Casi listo…' });
            const result = await ready;
            if (!live()) return;
            if (result?.tracks.length) {
              const note = { ...result.note, novelty: options.novelty || result.note.novelty };
              set({ results: result.tracks, note, status: 'done', progress: '' });
              counted(result.tracks.length);
              // Una selección guardada con algo sin comprobar se vuelve a guardar cuando la verificación termina.
              const display = { criteria, save: !note.knowledge && !(note.cachedAt && selectionIsCertain(result.tracks)) };
              shown = display;
              if (note.knowledge && note.storyStatus === 'none') {
                void knowledgeStory(criteria).then((story) => {
                  if (story && shown === display && get().note) set({ note: { ...get().note!, ...story } });
                });
              }
              locateArtists(result.tracks);
              void measureAudience(result.tracks);
              controller = null;
              return;
            }
          }
        }

        // 2) En vivo.
        const known = options.novelty ? knownMusic(listeningInput()) : undefined;
        /** Todo lo que se alcanzó a ver en la lista: lo que salga de ella no se pierde. */
        const seen = new Map<string, Track>();
        try {
          const { tracks, note: found } = await runExploration(criteria, {
            signal: local.signal,
            fresh: options.fresh,
            variant: get().variant,
            known,
            surprise: options.surprise,
            avoidArtists: options.avoidArtists,
            onProgress: (progress) => live() && set({ progress }),
            onPartial: (partial) => {
              if (!live()) return;
              for (const t of partial) seen.set(t.id, t);
              const note = get().note;
              set({ results: partial, note: note && { ...note, leftOut: mergeLeftOut(partial, seen.values()) } });
            },
            onNote: (n) => {
              if (!live()) return;
              const prev = get().note;
              const nextNote = { ...n, novelty: options.novelty, leftOut: n.leftOut ?? prev?.leftOut };
              if (!options.surprise) {
                set({ note: nextNote });
                return;
              }
              // Cuando `meta` trae país/título reales, se hidratan también en `criteria` para que «Otras canciones» repita esa sorpresa.
              const cur = get().criteria;
              const metaCountry = n.countries.length === 1 && countryByCode(n.countries[0]) ? n.countries[0] : '';
              const nextCountry = metaCountry || cur.countryCode;
              const realTitle = n.title && !/^Sorpresa/.test(n.title) ? n.title : '';
              const nextScene = !cur.text.trim() && realTitle ? realTitle : cur.scene;
              set({
                note: nextNote,
                ...(nextCountry !== cur.countryCode || nextScene !== cur.scene
                  ? { criteria: { ...cur, countryCode: nextCountry, scene: nextScene } }
                  : {}),
              });
            },
          });
          if (!live()) return;
          const note = { ...found, leftOut: mergeLeftOut(tracks, seen.values(), found.leftOut) };
          set({ results: tracks, status: 'done', progress: '', note: { ...note, novelty: options.novelty } });
          counted(tracks.length);
          if (tracks.length === 0) set({
            error: beforeRecords(centuryIn(note.strictPremise ?? ''))
              ? `Las fuentes que leo no fechan ninguna canción que cumpla «${note.strictPremise}». Es una época anterior a los discos, y pocas canciones de entonces tienen el año anotado.`
              : note.strictPremise
              ? `No encontré canciones para «${note.strictPremise}», ni en fuentes ni en listas parecidas.${note.leftOut.length ? ' Lo que apareció y no calzaba está abajo.' : ' Prueba con otras palabras.'}`
              : note.strictGenres?.length
              ? `No encontré canciones de este estilo ni inspiradas en él que cumplan los filtros elegidos.${note.leftOut.length ? ' Abajo está lo que apareció y por qué quedó fuera.' : ' Puedes reintentar o abrir los filtros.'}`
              : 'No encontré canciones que cumplan todos los criterios. Prueba con un período más amplio o cambia los filtros.',
          });
          else {
            // Lo comprobado siempre entra en la base; la búsqueda entera, salvo «Nuevo para mí» y «Al azar».
            const save = !options.novelty && !options.surprise;
            shown = { criteria, save };
            void keepVerified(criteria, tracks, note, save);
          }
          const review = [...tracks, ...waiting(note)];
          locateArtists(review, 60);
          void measureAudience(review);
        } catch (error) {
          if (!live()) return;
          const message = errorMessage(error);
          set({ status: 'error', error: message, progress: '' });
          useUi.getState().toast(message, 'error');
        } finally {
          if (live()) controller = null;
        }
      };

      /** La Locura y «Tu mezcla»: la misma forma de armar, con otro mazo. */
      const blend = async (flavor: MadnessFlavor, mix?: Mix) => {
        const prevArtists = (mix ? get().note?.mix : get().note?.madness)
          ? [...new Set(get().results.map((t) => (t.artist.split(',')[0] ?? t.artist).trim()))].slice(0, 60)
          : [];
        runId++;
        controller?.abort();
        cancelPendingRun();
        abortBackground();
        forgetShown();
        const local = new AbortController();
        controller = local;
        const live = () => controller === local;
        const count = get().criteria.count || DEFAULT_COUNT;
        const info = MADNESS_FLAVORS.find((f) => f.id === flavor) ?? MADNESS_FLAVORS[0];
        /** Lo que la nota dice desde el primer momento. */
        const about = mix
          ? { title: 'Tu mezcla', interpretation: describeMix(mix), chips: mixChips(mix), mix, strictPeriod: mix.years ?? undefined }
          : { title: 'Locura', interpretation: '', chips: [info.label], madness: flavor };
        useUi.getState().beginResults();
        // Los filtros de una búsqueda anterior no dicen nada de la mezcla.
        if (mix) set({ criteria: { ...EMPTY_CRITERIA, count } });
        set({
          status: 'running',
          progress: 'Preparando una mezcla de máxima variedad…',
          error: null,
          results: [],
          note: { ...about, story: '', storyStatus: 'done', method: '', countries: [] },
          base: null,
        });
        try {
          const input = listeningInput();
          const res = await buildMadness({
            bridge,
            count,
            flavor,
            mix,
            avoidArtists: prevArtists,
            heard: new Set(passportCounts(input.history, input.artistCountry).keys()),
            known: knownMusic(input).artists,
            signal: local.signal,
            onProgress: (progress) => live() && set({ progress }),
            onPartial: (partial) => live() && set({ results: partial }),
          });
          if (!live()) return;
          set({
            results: res.tracks,
            status: 'done',
            progress: '',
            note: {
              ...about,
              chips: mix ? about.chips : [info.label, ...(res.usedAi ? ['IA y catálogos'] : ['Catálogos y escenas'])],
              story: '',
              storyStatus: 'done',
              method: mix && isActive(mix)
                ? [
                    'Sale de las escenas del atlas que entran en tu mezcla, alternando países.',
                    ...(mix.moods.includes('chaos') || freeStyles(mix).length ? ['Los cruces son búsquedas: que ese estilo se haga en ese país puede no estar confirmado.'] : []),
                    ...(mix.years ? ['Lo fechado fuera de tus años se descarta; lo que no tiene fecha queda por confirmar.'] : []),
                  ].join(' ')
                : `Cada canción queda lo más lejos posible de la anterior: otro continente, otra época y otro estilo cuando se puede. Primero entran las rarezas de Bandcamp y del archivo${res.usedAi ? ', y las ideas de tu IA' : ''}; el resto se completa con escenas del atlas, una por país.`,
              countries: res.countries,
              stalled: res.stalled || undefined,
            },
            error: res.tracks.length === 0 ? (res.stalled ? 'YouTube está frenando las búsquedas. Prueba de nuevo en unos minutos.' : mix ? 'No encontré canciones para tu mezcla. Prueba con más años o más familias.' : 'No encontré canciones para la mezcla. Prueba de nuevo.') : null,
          });
          if (res.tracks.length) {
            locateArtists(res.tracks);
            void measureAudience(res.tracks);
          }
        } catch (error) {
          if (!live()) return;
          const message = errorMessage(error);
          set({ status: 'error', error: message, progress: '' });
          useUi.getState().toast(message, 'error');
        } finally {
          if (live()) controller = null;
        }
      };

      return {
        criteria: EMPTY_CRITERIA,
        results: [],
        note: null,
        status: 'idle',
        progress: '',
        error: null,
        recent: [],
        searches: [],
        base: null,
        variant: 0,
        popularityPinned: false,
        setCriteria: (patch, options) =>
          set({
            criteria: mergeCriteria(get().criteria, patch),
            ...(options?.pinPopularity !== undefined ? { popularityPinned: options.pinPopularity } : {}),
          }),

        leaveResults: () => {
          const { criteria, status, results } = get();
          if (aside || status === 'running' || !results.length) return;
          aside = criteria;
          set({ criteria: { ...EMPTY_CRITERIA, count: criteria.count, popularity: criteria.popularity } });
        },

        returnToResults: () => {
          if (!aside) return;
          set({ criteria: aside });
          aside = null;
        },

        run: async (override, options) => {
          const criteria = mergeCriteria(get().criteria, override);
          if (!options?.fresh) set({ variant: 0 });
          await execute(criteria, { fresh: options?.fresh });
        },

        again: async () => {
          set({ variant: get().variant + 1 });
          const mixed = get().note?.mix;
          if (mixed) return get().mix(mixed);
          if (get().note?.madness) return get().madness(get().note!.madness);
          if (get().note?.forYou) return get().forYou();
          const from = get().base;
          if (from) return get().similar(from.tracks, from.title);
          if (get().note?.novelty) return get().discoverNew();
          // Otra selección: sin los artistas que acaban de salir.
          const shown = [...new Set(get().results.map((t) => (t.artist.split(',')[0] ?? t.artist).trim()))].slice(0, 60);
          const wasSurprise = Boolean(get().note?.surprise);
          const cur = get().criteria;
          const prevNote = get().note;
          // Tras una sorpresa, reutilizar esa misma escena/país (incluso si el estado previo vino vacío).
          const target = wasSurprise && !cur.countryCode && !cur.scene && !cur.text.trim()
            ? {
                ...cur,
                countryCode: prevNote?.countries[0] ?? '',
                scene: prevNote?.title && !/^Sorpresa/.test(prevNote.title) ? prevNote.title : '',
              }
            : cur;
          await execute(target, { fresh: true, avoidArtists: shown, surprise: wasSurprise });
        },

        surprise: async () => {
          const base = get().criteria;
          const c = get().popularityPinned ? base : { ...base, popularity: 'any' as const };
          const allowed = c.area && allowedCodes(c.area);
          const allCodes = Object.keys(SCENES).filter((x) => !allowed || allowed.includes(x));
          const explicitCode = c.countryCode && SCENES[c.countryCode] ? c.countryCode : '';
          // Siempre sortear antes una escena real de `SCENES`: da destino inmediato, enfoque en el globo y respaldo sin IA / si la IA falla.
          const picked = pickSurpriseScene(explicitCode ? [explicitCode] : allCodes, c.decade);
          const code = explicitCode || picked?.code || shuffle(allowed ?? [])[0] || '';
          const scene = picked?.scene.label ?? '';
          const fallback: Criteria = { ...c, text: '', countryCode: code, scene, decade: c.decade, popularity: c.popularity };
          set({ variant: 0 });
          await execute(fallback, { fresh: true, surprise: true });
        },

        discoverNew: async (countryCode) => {
          const raw = get().criteria;
          const base = get().popularityPinned ? raw : { ...raw, popularity: 'any' as const };
          const ready = !countryCode && nextNew && nextNew.popularity === base.popularity && nextNew.count === base.count ? nextNew : null;
          if (!countryCode) nextNew = null;
          const criteria = ready ?? pickNewDestination(base, countryCode);
          set({ variant: 0 });
          await execute(criteria, { novelty: true });
        },

        forYou: async () => {
          runId++;
          controller?.abort();
          cancelPendingRun();
          abortBackground();
          forgetShown();
          const local = new AbortController();
          controller = local;
          const live = () => controller === local;
          const criteria = get().criteria;
          const seen = new Map<string, LeftOut>();
          const allowAi = useSettings.getState().aiTasteSummary;
          useUi.getState().beginResults();
          set({
            status: 'running',
            progress: 'Preparando tu playlist «Para mí»…',
            error: null,
            results: [],
            note: {
              title: 'Para ti',
              interpretation: 'Canciones afines a tus favoritas, «Me gusta» e historial que probablemente aún no escuchaste.',
              chips: [allowAi ? 'Radios + IA' : 'Radios locales', 'Sin repetir conocidos'],
              story: '',
              storyStatus: 'none',
              method: '',
              countries: [],
              forYou: true,
            },
            base: null,
          });
          try {
            const res = await buildForYou({
              bridge,
              input: listeningInput(),
              count: criteria.count,
              allowAi,
              signal: local.signal,
              onProgress: (progress) => live() && set({ progress }),
              onPartial: (partial) => {
                if (!live()) return;
                for (const track of partial) seen.set(track.id, { track, why: 'spare' });
                set({ results: partial });
              },
            });
            if (!live()) return;
            const note: ExploreNote = {
              title: 'Para ti',
              interpretation: res.seedNames.length
                ? `Basada en tus escuchas (${res.seedNames.slice(0, 3).join(', ')})`
                : 'Añade favoritas o escucha algunas canciones para armar tu playlist.',
              chips: [res.usedAi ? 'Radios + IA' : 'Radios locales', 'Sin repetir conocidos'],
              story: '',
              storyStatus: 'none',
              method: res.seedNames.length
                ? `Armada en tu equipo con radios de YouTube Music a partir de ${res.seedNames.length} semillas de tu biblioteca y filtrando todos los artistas que ya escuchaste.${res.usedAi ? ' Enriquecida con tu IA usando un resumen compacto de gustos.' : ' (Activa «Enviar resumen de gustos a la IA» en Ajustes si quieres sumar propuestas de tu IA.)'}`
                : '',
              countries: res.topCountries,
              forYou: true,
              aiProblem: res.aiProblem,
              leftOut: mergeLeftOut(res.tracks, [], [...seen.values()]),
            };
            set({
              results: res.tracks,
              status: 'done',
              progress: '',
              note,
              error: res.tracks.length === 0
                ? 'Escucha algunas canciones o guarda favoritas primero para que pueda armar tu playlist «Para mí».'
                : null,
            });
            if (res.tracks.length) {
              locateArtists(res.tracks);
              void measureAudience(res.tracks);
            }
          } catch (error) {
            if (!live()) return;
            const message = errorMessage(error);
            set({ status: 'error', error: message, progress: '' });
            useUi.getState().toast(message, 'error');
          } finally {
            if (live()) controller = null;
          }
        },

        madness: (flavor = 'balanced') => blend(flavor),

        mix: (mix) => blend('balanced', cleanMix(mix)),

        similar: async (tracks, title, popularity) => {
          // Si se pide otra vez sobre la misma lista, tampoco se repite lo que acaba de salir.
          const shown = get().note?.similarTo === title ? get().results : [];
          // La popularidad elegida vale para esta lista; con otra se vuelve a «Cualquiera».
          const sameList = get().note?.similarTo === title || (get().note?.list && get().base?.title === title);
          const criteria: Criteria = { ...EMPTY_CRITERIA, count: get().criteria.count, popularity: popularity ?? (sameList ? get().criteria.popularity : 'any') };
          runId++;
          controller?.abort();
          cancelPendingRun();
          abortBackground();
          forgetShown();
          const local = new AbortController();
          controller = local;
          const live = () => controller === local;
          const note: ExploreNote = {
            title: `Parecida a ${title}`,
            interpretation: 'Otros artistas y otras canciones que van bien con esa lista.',
            chips: [], story: '', storyStatus: 'none', method: '', countries: [], similarTo: title,
          };
          const seen = new Map<string, LeftOut>();
          useUi.getState().beginResults();
          set({ criteria, base: { title, tracks }, status: 'running', progress: 'Escuchando la lista…', error: null, results: [], note });
          try {
            const res = await similarTo({
              bridge, base: tracks, shown, count: criteria.count, popularity: criteria.popularity, signal: local.signal,
              onProgress: (progress) => live() && set({ progress }),
              onPartial: (partial) => {
                if (!live()) return;
                for (const track of partial) seen.set(track.id, { track, why: 'spare' });
                set({ results: partial });
              },
            });
            if (!live()) return;
            set({
              results: res.tracks, status: 'done', progress: '',
              note: { ...note, leftOut: mergeLeftOut(res.tracks, [], [...seen.values()]), method: res.tracks.length ? `Sale de lo que YouTube Music relaciona con ${res.seeds.length} artistas de la lista (${res.seeds.slice(0, 5).join(', ')}${res.seeds.length > 5 ? '…' : ''}). No repite ninguno de sus artistas.` : '' },
              error: res.tracks.length ? null : criteria.popularity === 'any' ? 'YouTube Music no relaciona nada con esta lista.' : 'No encontré artistas afines con esa popularidad. Prueba con «Cualquiera».',
            });
            locateArtists(res.tracks);
            void measureAudience(res.tracks);
          } catch (error) {
            if (!live()) return;
            const message = errorMessage(error);
            set({ status: 'error', error: message, progress: '' });
            useUi.getState().toast(message, 'error');
          } finally {
            if (live()) controller = null;
          }
        },

        forgetSearch: (key) => set({ searches: get().searches.filter((s) => s.key !== key) }),
        restoreSearch: (search) => set({ searches: [search, ...get().searches.filter((s) => s.key !== search.key)].sort((a, b) => b.at - a.at) }),
        // Las sugerencias del buscador salen de lo mismo: se borra todo.
        clearSearches: () => set({ searches: [], recent: [] }),

        prepareNew: () => {
          if (!nextNew) nextNew = pickNewDestination(get().criteria);
        },

        prefetch: (override, options) => {
          const criteria = mergeCriteria(get().criteria, override);
          const key = runKeyOf(criteria);
          if (prefetching.has(key) || prefetching.size >= 2 || get().status === 'running') return;
          // Sin `run`, solo lo guardado en este equipo: si no hay nada, no se hace nada.
          const job = stored(criteria).then((hit) => hit ?? (options?.run ? background(criteria) : null));
          prefetching.set(key, job);
          void job.then((result) => {
            if (result) setTimeout(() => prefetching.delete(key), 60_000);
            else prefetching.delete(key);
          });
        },

        runSoon: (override) => {
          runId++;
          cancelPendingRun();
          pendingRun = setTimeout(() => {
            pendingRun = undefined;
            void get().run(override);
          }, RUN_SOON_MS);
        },

        forgetRecent: (text) => set({ recent: get().recent.filter((r) => normalize(r.text) !== normalize(text)) }),

        cancel: () => {
          runId++;
          controller?.abort();
          controller = null;
          cancelPendingRun();
          abortBackground();
          if (!get().results.length) useUi.getState().setPane('places');
          set({ status: get().results.length ? 'done' : 'idle', progress: '' });
        },

        clear: () => {
          runId++;
          controller?.abort();
          controller = null;
          cancelPendingRun();
          abortBackground();
          forgetShown();
          useUi.getState().setPane('places');
          set({ results: [], note: null, base: null, status: 'idle', progress: '', error: null, criteria: { ...get().criteria, text: '', scene: '' } });
        },

        showTracks: (tracks, title, criteria) => {
          const placed = withOrigins(tracks);
          runId++;
          controller?.abort();
          controller = null;
          useUi.getState().beginResults();
          cancelPendingRun();
          abortBackground();
          forgetShown();
          set({
            results: placed,
            status: 'done',
            error: null,
            progress: '',
            note: { title, interpretation: '', chips: [], story: '', storyStatus: 'none', method: '', countries: [], ...(criteria ? {} : { list: true }) },
            // Una lista no tiene filtros: los de la búsqueda anterior no dicen nada de ella.
            base: criteria ? null : { title, tracks },
            criteria: criteria ? { ...EMPTY_CRITERIA, ...criteria } : { ...EMPTY_CRITERIA, count: get().criteria.count },
          });
          // Una lista tuya puede traer cien artistas: se miran todos.
          locateArtists(placed, 200);
        },

        patchTrack: (id, patch) => set({ results: get().results.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),

        reject: (id, why, patch) => {
          const { results, note } = get();
          const track = results.find((t) => t.id === id);
          if (!track || !note) return;
          const rest = results.filter((t) => t.id !== id);
          set({ results: rest, note: { ...note, leftOut: mergeLeftOut(rest, [], [{ track: { ...track, ...patch }, why }], note.leftOut) } });
          persistShownSoon(get);
        },

        patchTracks: (patches) => {
          const fix = (t: Track) => (patches.has(t.id) ? { ...t, ...patches.get(t.id) } : t);
          const { results, note } = get();
          set(admit(results.map(fix), note?.leftOut?.some((r) => r.why === 'unsure' && patches.has(r.track.id)) ? { ...note, leftOut: note.leftOut.map((r) => (r.why === 'unsure' ? { ...r, track: fix(r.track) } : r)) } : note, aside ?? get().criteria));
        },

        keep: (id, wanted = true) => {
          const { results, note } = get();
          if (!note) return;
          const track = wanted ? note.leftOut?.find((r) => r.track.id === id)?.track : results.find((t) => t.id === id && t.kept);
          if (!track) return;
          if (wanted) set({ results: [...results, { ...track, kept: true }], note: { ...note, leftOut: note.leftOut!.filter((r) => r.track.id !== id) }, error: null });
          else set({ results: results.filter((t) => t.id !== id), note: { ...note, leftOut: [{ track: { ...track, kept: undefined } }, ...(note.leftOut ?? [])] } });
          // La búsqueda guardada también lo recuerda.
          if (shown && note.cachedAt) shown = { ...shown, save: true };
          persistShownSoon(get);
        },

        applyLateFilter: (updates) => {
          const listed = get().results;
          const note = get().note;
          const waits = new Set(waiting(note).map((t) => t.id));
          const current = [...listed, ...waiting(note)];
          if (!current.length) return { removed: 0 };
          const strictCountries = note?.strictCountries?.length ? note.strictCountries : undefined;
          const strictGenres = note?.strictGenres?.length ? note.strictGenres : undefined;
          const strictPeriod = note?.strictPeriod;
          const region = regionById(note?.strictRegion);
          let changed = false;
          let verifiedChanged = false;
          const droppedCountryArtists = new Map<string, string>();
          let removedByYear = 0;
          let removedByGenre = 0;
          const nextResults: Track[] = [];
          const gone: LeftOut[] = [];
          const knownDroppedNames = new Set((note?.droppedExamples ?? []).map((e) => normalize(e.split(' (')[0] ?? e)));

          for (const t of current) {
            const info = updates[t.id];
            // Lo que agregó la persona se queda, diga lo que diga la ficha.
            if (!info || t.kept) {
              nextResults.push(t);
              continue;
            }
            const place = region ? inRegion({ area: info.city, places: info.places, countryCode: info.countryCode, tags: info.genreTags ?? [] }, region) : 'yes';
            if (place === 'no' || (info.countryCode && strictCountries && !strictCountries.includes(info.countryCode))) {
              const artistName = (t.artist.split(',')[0] ?? t.artist).trim();
              const artistNorm = normalize(artistName);
              if (!knownDroppedNames.has(artistNorm) && !droppedCountryArtists.has(artistNorm)) {
                droppedCountryArtists.set(artistNorm, `${artistName} (${(info.countryCode === region?.country ? info.city : undefined) ?? countryByCode(info.countryCode)?.name ?? info.countryCode ?? 'otro lugar'})`);
              }
              gone.push({ track: { ...t, countryCode: info.countryCode ?? t.countryCode, countrySource: info.countrySource ?? t.countrySource, city: info.city ?? t.city, countryUnchecked: undefined }, why: 'country' });
              changed = true;
              continue;
            }
            if (info.year && !info.estimatedYear && strictPeriod && !inYears(info.year, strictPeriod)) {
              removedByYear++;
              gone.push({ track: { ...t, year: info.year, estimatedYear: false }, why: 'year' });
              changed = true;
              continue;
            }
            if (info.genreTags?.length && strictGenres && !note?.abroad && !t.titleSays && !t.match?.near && t.genreSource !== 'discogs' && !matchesGenre(info.genreTags, strictGenres) &&
              !(t.genreSource === 'wikipedia' && info.aboutSource === 'wikidata')) {
              removedByGenre++;
              gone.push({ track: t, why: 'genre' });
              changed = true;
              continue;
            }
            const patch: Partial<Track> = {};
            if (info.countryCode && (!t.countryCode || t.countryUnchecked || countryByAi(t))) {
              patch.countryCode = info.countryCode;
              patch.countrySource = info.countrySource ?? (info.about ? 'musicbrainz' : t.countrySource);
              // Saber que es británico no basta si se pidió Escocia.
              if (t.countryUnchecked && place === 'yes') {
                patch.countryUnchecked = undefined;
                verifiedChanged = true;
              }
            }
            if (info.city && info.city !== t.city && (!t.city || t.aboutSource === 'ai' || t.cityUnchecked)) patch.city = info.city;
            if (info.city && t.cityUnchecked) patch.cityUnchecked = undefined;
            const source = info.aboutSource ?? 'musicbrainz';
            if (info.about && (info.about !== t.about || t.aboutSource !== source)) {
              patch.about = info.about;
              patch.aboutSource = source;
              patch.aboutUrl = info.aboutUrl;
            }
            if (info.year && (!t.year || (t.estimatedYear && !info.estimatedYear))) {
              patch.year = info.year;
              patch.estimatedYear = Boolean(info.estimatedYear);
            }
            if (Object.keys(patch).length) {
              changed = true;
              nextResults.push({ ...t, ...patch });
            } else {
              nextResults.push(t);
            }
          }

          if (!changed) return { removed: 0 };
          // Lo que esperaba fuera sigue fuera hasta que `admit` lo deje entrar.
          const still = new Map(nextResults.filter((t) => waits.has(t.id)).map((t) => [t.id, t]));
          if (waits.size) nextResults.splice(0, nextResults.length, ...nextResults.filter((t) => !waits.has(t.id)));
          const removed = listed.length - nextResults.length;
          let nextNote = note;
          if (note && (removed > 0 || (verifiedChanged && strictCountries))) {
            const newDropped = droppedCountryArtists.size;
            const droppedOtherCountry = (note.droppedOtherCountry ?? 0) + newDropped;
            const droppedExamples = [...new Set([...(note.droppedExamples ?? []), ...droppedCountryArtists.values()])].slice(0, 4);
            let selection = note.selection ?? '';
            if (strictCountries) {
              const where = region?.label ?? note.strictLabel ?? strictCountries.map((c) => countryByCode(c)?.name ?? c).join(' y ');
              const sure = nextResults.filter((t) => !t.countryUnchecked && strictCountries.includes(t.countryCode ?? '')).length;
              const summary = `${sure} de ${nextResults.length} artistas con origen comprobado en ${where}.`;
              const pattern = /^\d+ de \d+ artistas (?:tienen su origen en .+ comprobado en (?:MusicBrainz|Wikidata|los catálogos)(?: y (?:MusicBrainz|Wikidata))?|con origen comprobado en .+)\./;
              selection = pattern.test(selection) ? selection.replace(pattern, summary) : [summary, selection].filter(Boolean).join(' ');
              if (newDropped > 0) {
                const droppedLine = `Descarté ${droppedOtherCountry} ${droppedOtherCountry === 1 ? 'artista' : 'artistas'} de otros ${region ? 'lugares' : 'países'}${droppedExamples.length ? ` (${droppedExamples.join(', ')})` : ''}.`;
                const droppedPattern = /Descarté \d+ artistas? de otros (?:países|lugares)(?: \((?:[^()]|\([^()]*\))*\))?\./;
                selection = droppedPattern.test(selection) ? selection.replace(droppedPattern, droppedLine) : `${selection} ${droppedLine}`;
              }
            }
            if (removedByYear > 0 && strictPeriod) {
              const yearLine = `Descarté ${removedByYear} ${removedByYear === 1 ? 'canción' : 'canciones'} fuera del período ${yearLabel(strictPeriod)}.`;
              selection = [selection, yearLine].filter(Boolean).join(' ');
            }
            if (removedByGenre > 0) {
              selection = [selection, `Descarté ${removedByGenre} ${removedByGenre === 1 ? 'canción de un artista' : 'canciones de artistas'} de otros géneros al comprobar sus fichas.`].filter(Boolean).join(' ');
            }
            nextNote = {
              ...note,
              selection: selection || undefined,
              droppedOtherCountry: droppedOtherCountry || undefined,
              droppedExamples: droppedExamples.length ? droppedExamples : undefined,
            };
          }
          if (nextNote?.leftOut || gone.length) {
            const rows = nextNote?.leftOut?.map((r) => (still.has(r.track.id) ? { ...r, track: still.get(r.track.id)! } : r)).filter((r) => !gone.some((g) => g.track.id === r.track.id));
            nextNote = nextNote && { ...nextNote, leftOut: gone.length ? mergeLeftOut(nextResults, [], gone, rows) : rows };
          }
          const next = admit(nextResults, nextNote, aside ?? get().criteria);
          set({
            ...next,
            ...(next.results.length && get().error ? { error: null } : {}),
            ...(removed > 0 && next.results.length === 0
              ? { error: 'Al comprobar los datos en segundo plano, no quedaron canciones que cumplan todos los filtros.' }
              : {}),
          });
          persistShownSoon(get);
          return { removed };
        },
      };
    },
    {
      name: 'atlas.explore.v3',
      version: 3,
      // Conservar filtros e historial, sin restaurar una lista o un error de la versión anterior.
      migrate: (persisted) => {
        const p = persisted as ExploreStore;
        // El historial empieza con las búsquedas que ya se recordaban.
        const searches = (p.recent ?? []).map((r): PastSearch => ({ key: searchId({ ...EMPTY_CRITERIA, ...r.criteria }), title: describeCriteria({ ...EMPTY_CRITERIA, ...r.criteria }), criteria: { ...EMPTY_CRITERIA, ...r.criteria }, at: r.at, uses: r.uses }));
        return { ...p, criteria: { ...EMPTY_CRITERIA, ...p.criteria, popularity: 'any' as const }, searches: [...new Map(searches.reverse().map((s) => [s.key, s])).values()].reverse(), results: [], note: null };
      },
      partialize: (s) => ({ criteria: aside ?? s.criteria, results: s.results.slice(0, 200), note: s.note && storable(s.note), recent: s.recent, searches: s.searches, base: s.base && { ...s.base, tracks: s.base.tracks.slice(0, 200) } }),
      merge: (persisted, current) => {
        const p = persisted as Partial<ExploreStore>;
        return { ...current, ...p, criteria: { ...EMPTY_CRITERIA, ...p.criteria, area: cleanFilter(p.criteria?.area) }, recent: p.recent ?? [], searches: p.searches ?? [], base: p.base ?? null, status: p.results?.length ? 'done' : 'idle' };
      },
    },
  ),
);
