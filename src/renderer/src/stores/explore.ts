import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@shared/types';
import { normalize, shuffle } from '@shared/text';
import { errorMessage } from '@/platform/bridge';
import { EMPTY_CRITERIA, type Criteria } from '@/lib/discovery';
import { explorationKey, runExploration, type ExploreNote } from '@/lib/exploreRun';
import { cacheGet, cacheSet } from '@/lib/cache';
import { locateArtists } from '@/lib/enrich';
import { countryListening, knownMusic, nextDestinations } from '@/lib/listening';
import { listeningInput } from '@/hooks/useAtlas';
import { SCENES } from '@/data/scenes';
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

interface ExploreStore {
  criteria: Criteria;
  results: Track[];
  note: ExploreNote | null;
  status: ExploreStatus;
  progress: string;
  error: string | null;
  recent: RecentSearch[];
  /** Cuántas veces se pidió «otra selección» para la búsqueda actual. */
  variant: number;
  setCriteria(patch: Partial<Criteria>): void;
  run(override?: Partial<Criteria>, options?: { fresh?: boolean }): Promise<void>;
  /** Otra selección para la misma búsqueda (salta la caché y pide variedad). */
  again(): Promise<void>;
  /** Al azar: una escena de un país (el elegido, o cualquiera del mundo). */
  surprise(): Promise<void>;
  /** Música de un lugar que nunca escuchaste (o del país indicado), sin artistas que ya conoces. */
  discoverNew(countryCode?: string): Promise<void>;
  /** Deja lista la próxima «Absolutamente nuevo» (al pasar el cursor por el botón). */
  prepareNew(): void;
  /** Prepara una exploración en segundo plano (para que salga al instante). */
  prefetch(override: Partial<Criteria>): void;
  forgetRecent(text: string): void;
  cancel(): void;
  clear(): void;
  showTracks(tracks: Track[], title: string, criteria?: Criteria): void;
  patchTrack(id: string, patch: Partial<Track>): void;
}

interface CachedExploration {
  tracks: Track[];
  note: ExploreNote;
}

const DAY = 24 * 3600_000;
const CACHE_TTL = 7 * DAY;
/** Qué IA y qué modelo escriben: cambiarlos da una exploración nueva, no la guardada. */
function aiSignature(): string {
  const ai = pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider);
  if (!ai) return 'none';
  const choice = resolveChoice(ai, useSettings.getState().aiChoices[ai.id]);
  return `${ai.id}:${choice.model}:${choice.effort}`;
}
// Los resultados antiguos podían omitir el período. Cambiar de fuentes también invalida la selección.
const cacheKeyOf = (c: Criteria) => `explore.v4:${aiSignature()}:${useAccounts.getState().accounts.spotify.connected}:${explorationKey(c)}`;

let controller: AbortController | null = null;
/** Exploraciones preparándose en segundo plano, por clave. */
const prefetching = new Map<string, Promise<CachedExploration | null>>();
/** La próxima «Absolutamente nuevo», ya lista. */
let nextNew: { criteria: Criteria; result: Promise<CachedExploration | null> } | null = null;

const storable = (note: ExploreNote): ExploreNote => ({ ...note, storyStatus: note.storyStatus === 'loading' ? 'none' : note.storyStatus });

function rememberSearch(recent: RecentSearch[], c: Criteria): RecentSearch[] {
  const text = c.text.trim();
  if (!text) return recent;
  const key = normalize(text);
  const existing = recent.find((r) => normalize(r.text) === key);
  const entry: RecentSearch = { text, criteria: { ...c }, at: Date.now(), uses: (existing?.uses ?? 0) + 1 };
  return [entry, ...recent.filter((r) => normalize(r.text) !== key)].slice(0, 40);
}

/** Corre una exploración sin tocar la interfaz y la guarda en la caché. */
function background(criteria: Criteria, known?: ReturnType<typeof knownMusic>): Promise<CachedExploration | null> {
  const key = cacheKeyOf(criteria);
  return runExploration(criteria, { known })
    .then(async ({ tracks, note }) => {
      if (!tracks.length) return null;
      const result = { tracks, note: storable(note) };
      if (!known && !note.aiProblem) await cacheSet(key, result, CACHE_TTL);
      return result;
    })
    .catch(() => null);
}

/** Elige el próximo destino desconocido: país + escena. */
function pickNewDestination(base: Criteria, fixed?: string): Criteria {
  // Evita repetir el país que acaba de sonar (aún puede no figurar en tu historial).
  const code = fixed ?? nextDestinations(countryListening(listeningInput()), 3).find((c) => c !== base.countryCode) ?? Object.keys(SCENES)[0];
  const scene = shuffle(SCENES[code] ?? [])[0];
  return { ...base, text: '', decade: '', countryCode: code, scene: scene?.label ?? '' };
}

export const useExplore = create<ExploreStore>()(
  persist(
    (set, get) => {
      /** Muestra en pantalla una exploración (en vivo, de la caché o preparada). */
      const execute = async (
        criteria: Criteria,
        options: { fresh?: boolean; novelty?: boolean; surprise?: boolean; avoidArtists?: string[]; prepared?: Promise<CachedExploration | null> } = {},
      ) => {
        controller?.abort();
        const local = new AbortController();
        controller = local;
        const live = () => controller === local;
        const key = cacheKeyOf(criteria);
        set({ criteria, status: 'running', progress: 'Preparando la exploración…', error: null, results: [], note: null, recent: rememberSearch(get().recent, criteria) });

        // 1) Lo ya guardado o lo que se estaba preparando: al instante.
        if (!options.fresh) {
          const ready =
            options.prepared ??
            (options.novelty ? undefined : prefetching.get(key)) ??
            (options.novelty ? undefined : cacheGet<CachedExploration>(key).then((hit) => (hit ? { ...hit.v, note: { ...hit.v.note, cachedAt: hit.at } } : null)));
          if (ready) {
            set({ progress: 'Casi listo…' });
            const result = await ready;
            if (!live()) return;
            if (result?.tracks.length) {
              set({ results: result.tracks, note: { ...result.note, novelty: options.novelty || result.note.novelty }, status: 'done', progress: '' });
              locateArtists(result.tracks);
              controller = null;
              return;
            }
          }
        }

        // 2) En vivo.
        const known = options.novelty ? knownMusic(listeningInput()) : undefined;
        try {
          const { tracks, note } = await runExploration(criteria, {
            signal: local.signal,
            variant: get().variant,
            known,
            surprise: options.surprise,
            avoidArtists: options.avoidArtists,
            onProgress: (progress) => live() && set({ progress }),
            onPartial: (partial) => live() && set({ results: partial }),
            onNote: (n) => live() && set({ note: { ...n, novelty: options.novelty } }),
          });
          if (!live()) return;
          set({ results: tracks, status: 'done', progress: '', note: { ...note, novelty: options.novelty } });
          if (tracks.length === 0) set({ error: 'No encontré canciones que cumplan todos los criterios. Prueba con un período más amplio o cambia los filtros.' });
          else if (!options.novelty && !options.surprise && !note.aiProblem) void cacheSet(key, { tracks, note: storable(note) }, CACHE_TTL);
          locateArtists(tracks);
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
        variant: 0,
        setCriteria: (patch) => set({ criteria: { ...get().criteria, ...patch } }),

        run: async (override, options) => {
          const criteria = { ...get().criteria, ...override };
          if (!options?.fresh) set({ variant: 0 });
          await execute(criteria, { fresh: options?.fresh });
        },

        again: async () => {
          set({ variant: get().variant + 1 });
          if (get().note?.novelty) return get().discoverNew();
          // Otra selección: sin los artistas que acaban de salir.
          const shown = [...new Set(get().results.map((t) => (t.artist.split(',')[0] ?? t.artist).trim()))].slice(0, 60);
          await execute(get().criteria, { fresh: true, avoidArtists: shown, surprise: get().note?.surprise });
        },

        surprise: async () => {
          const c = get().criteria;
          // Con IA: ella elige una escena rara de cualquier lugar (punk escocés, rap japonés…).
          if (pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider) && !c.countryCode) {
            set({ variant: 0 });
            await execute({ ...c, text: '', scene: '', countryCode: '', decade: '' }, { fresh: true, surprise: true });
            return;
          }
          const codes = Object.keys(SCENES);
          const code = c.countryCode && SCENES[c.countryCode] ? c.countryCode : shuffle(codes)[0];
          const scene = shuffle(SCENES[code] ?? [])[0];
          await get().run({ text: '', countryCode: code, scene: scene?.label ?? '' });
        },

        discoverNew: async (countryCode) => {
          const base = get().criteria;
          const ready = !countryCode && nextNew && nextNew.criteria.popularity === base.popularity ? nextNew : null;
          if (!countryCode) nextNew = null;
          const criteria = ready?.criteria ?? pickNewDestination(base, countryCode);
          set({ variant: 0 });
          await execute(criteria, { novelty: true, prepared: ready?.result });
          // Deja preparada la siguiente, para que el botón responda al instante.
          get().prepareNew();
        },

        prepareNew: () => {
          if (nextNew) return;
          const following = pickNewDestination(get().criteria);
          nextNew = { criteria: following, result: background(following, knownMusic(listeningInput())) };
        },

        prefetch: (override) => {
          const criteria = { ...get().criteria, ...override };
          const key = cacheKeyOf(criteria);
          if (prefetching.has(key) || prefetching.size >= 2 || get().status === 'running') return;
          const job = cacheGet<CachedExploration>(key).then((hit) => (hit ? hit.v : background(criteria)));
          prefetching.set(key, job);
          void job.finally(() => setTimeout(() => prefetching.delete(key), 60_000));
        },

        forgetRecent: (text) => set({ recent: get().recent.filter((r) => normalize(r.text) !== normalize(text)) }),

        cancel: () => {
          controller?.abort();
          controller = null;
          set({ status: get().results.length ? 'done' : 'idle', progress: '' });
        },

        clear: () => {
          controller?.abort();
          controller = null;
          set({ results: [], note: null, status: 'idle', progress: '', error: null, criteria: { ...get().criteria, text: '', scene: '' } });
        },

        showTracks: (tracks, title, criteria) => {
          controller?.abort();
          set({
            results: tracks,
            status: 'done',
            error: null,
            progress: '',
            note: { title, interpretation: '', chips: [], story: '', storyStatus: 'none', method: '', countries: [] },
            ...(criteria ? { criteria: { ...EMPTY_CRITERIA, ...criteria } } : {}),
          });
          locateArtists(tracks);
        },

        patchTrack: (id, patch) => set({ results: get().results.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
      };
    },
    {
      name: 'atlas.explore.v3',
      version: 1,
      // Conservar filtros e historial, sin restaurar una lista o un error de la versión anterior.
      migrate: (persisted) => ({ ...(persisted as ExploreStore), results: [], note: null }),
      partialize: (s) => ({ criteria: s.criteria, results: s.results.slice(0, 80), note: s.note && storable(s.note), recent: s.recent }),
      merge: (persisted, current) => {
        const p = persisted as Partial<ExploreStore>;
        return { ...current, ...p, criteria: { ...EMPTY_CRITERIA, ...p.criteria }, recent: p.recent ?? [], status: p.results?.length ? 'done' : 'idle' };
      },
    },
  ),
);
