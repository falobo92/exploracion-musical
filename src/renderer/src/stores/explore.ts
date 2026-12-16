import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AiPlan, Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { bridge, errorMessage, isLoginError } from '@/platform/bridge';
import { EMPTY_CRITERIA, describeMethod, discover, type Criteria } from '@/lib/discovery';
import { interpret, type Interpretation } from '@/lib/interpret';
import { locateArtists } from '@/lib/enrich';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { pickAi, useAccounts } from './accounts';
import { useSettings } from './settings';
import { useUi } from './ui';

export type ExploreStatus = 'idle' | 'running' | 'done' | 'error';

/** La nota que acompaña cada exploración: qué se entendió, un texto sobre el estilo y el criterio. */
export interface ExploreNote {
  title: string;
  interpretation: string;
  chips: string[];
  story: string;
  storyStatus: 'loading' | 'done' | 'none';
  source?: { kind: 'ai' | 'wikipedia'; label: string; url?: string };
  /** Aviso si la IA falló. */
  aiProblem?: string;
  /** Cómo se armó la selección (sin IA, a partir de lo que se hizo). */
  method: string;
  countries: string[];
}

interface ExploreStore {
  criteria: Criteria;
  results: Track[];
  note: ExploreNote | null;
  status: ExploreStatus;
  progress: string;
  error: string | null;
  setCriteria(patch: Partial<Criteria>): void;
  run(override?: Partial<Criteria>): Promise<void>;
  /** Al azar: una escena de un país (el elegido, o cualquiera del mundo). */
  surprise(): Promise<void>;
  cancel(): void;
  clear(): void;
  showTracks(tracks: Track[], title: string, criteria?: Criteria): void;
  patchTrack(id: string, patch: Partial<Track>): void;
}

let controller: AbortController | null = null;

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function baseNote(c: Criteria, interp: Interpretation | null): ExploreNote {
  const country = countryByCode(c.countryCode);
  const title = c.text.trim()
    ? capitalize(c.text.trim())
    : c.scene
      ? c.scene
      : country
        ? `Música de ${country.name}`
        : 'Sorpresa del mundo';
  const chips = interp?.chips.length
    ? [...interp.chips]
    : [c.scene && country ? country.name : '', !c.scene && country ? country.name : '', c.decade ? `Años ${c.decade.slice(2)}` : ''].filter(Boolean);
  if (interp && country && !chips.includes(country.name)) chips.push(country.name);
  if (interp && c.decade && !interp.decade) chips.push(`Años ${c.decade.slice(2)}`);
  return {
    title,
    interpretation: interp?.summary ?? '',
    chips,
    story: '',
    storyStatus: 'loading',
    method: '',
    countries: interp?.countries.length ? interp.countries : c.countryCode ? [c.countryCode] : [],
  };
}

/** Tema que se busca en Wikipedia cuando no hay IA. */
function wikiTopic(c: Criteria, interp: Interpretation | null): string {
  const country = countryByCode(c.countryCode ?? interp?.countries[0]);
  if (c.scene && country) return `${c.scene} ${country.name}`;
  if (interp?.instruments.length) return interp.instruments[0];
  if (interp?.tags.length && interp.tags[0] !== 'rock' && interp.tags[0] !== 'pop') return [interp.chips[0], country?.name].filter(Boolean).join(' ');
  if (country) return `Música de ${country.name}`;
  if (interp?.chips.length) return interp.chips[0];
  return c.text.trim();
}

export const useExplore = create<ExploreStore>()(
  persist(
    (set, get) => ({
      criteria: EMPTY_CRITERIA,
      results: [],
      note: null,
      status: 'idle',
      progress: '',
      error: null,
      setCriteria: (patch) => set({ criteria: { ...get().criteria, ...patch } }),

      run: async (override) => {
        controller?.abort();
        const local = new AbortController();
        controller = local;
        const live = () => controller === local;
        const criteria = { ...get().criteria, ...override };
        const interp = criteria.text.trim() ? interpret(criteria.text) : null;
        const country = countryByCode(criteria.countryCode);
        set({ criteria, status: 'running', progress: 'Preparando la exploración…', error: null, results: [], note: baseNote(criteria, interp) });
        const patchNote = (patch: Partial<ExploreNote>) => {
          const note = get().note;
          if (live() && note) set({ note: { ...note, ...patch } });
        };

        // ── Texto de acompañamiento: tu IA o, si no hay, Wikipedia ──
        const fromWikipedia = async (problem?: string) => {
          const topic = wikiTopic(criteria, interp);
          const summary = topic ? await bridge.knowledge.summary(topic).catch(() => null) : null;
          if (summary) {
            patchNote({ story: summary.extract, storyStatus: 'done', aiProblem: problem, source: { kind: 'wikipedia', label: `Wikipedia · ${summary.title}`, url: summary.url } });
          } else {
            patchNote({ storyStatus: 'none', aiProblem: problem });
          }
        };
        const ai = pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider);
        let plan: Promise<AiPlan | null> | undefined;
        if (ai) {
          const request = {
            text: criteria.text.trim() || (criteria.scene && country ? `${criteria.scene} de ${country.name}` : country ? `música poco conocida de ${country.name}` : ''),
            country: criteria.countryCode || undefined,
            placeName: country?.name,
            scene: criteria.scene || undefined,
            decade: criteria.decade || undefined,
            popularity: criteria.popularity,
            count: criteria.count,
          };
          plan = bridge.ai.plan(request, ai.id).then(
            (p) => {
              patchNote({
                title: p.title || get().note?.title,
                interpretation: p.interpretation || get().note?.interpretation,
                story: p.story,
                storyStatus: p.story ? 'done' : 'none',
                source: { kind: 'ai', label: `Escrito por ${ai.label} con tu cuenta` },
                countries: p.countries.length ? p.countries : (get().note?.countries ?? []),
              });
              return p;
            },
            async (error) => {
              const message = isLoginError(error) ? `${ai.label} no tiene la sesión iniciada.` : errorMessage(error);
              if (live()) void fromWikipedia(message);
              if (isLoginError(error)) void useAccounts.getState().refreshAi();
              return null;
            },
          );
        } else {
          void fromWikipedia();
        }

        try {
          const { tracks, log } = await discover(criteria, {
            bridge,
            accounts: useAccounts.getState().accounts,
            signal: local.signal,
            interpretation: interp,
            plan,
            onProgress: (progress) => live() && set({ progress }),
            onPartial: (partial) => live() && set({ results: partial }),
          });
          if (!live()) return;
          set({ results: tracks, status: 'done', progress: '' });
          patchNote({ method: describeMethod(criteria, log) });
          if (tracks.length === 0) set({ error: 'No encontré canciones con esa combinación. Prueba con otra popularidad o quita el lugar.' });
          locateArtists(tracks);
        } catch (error) {
          if (!live()) return;
          const message = errorMessage(error);
          set({ status: 'error', error: message, progress: '' });
          useUi.getState().toast(message, 'error');
        } finally {
          if (live()) controller = null;
        }
      },

      surprise: async () => {
        const c = get().criteria;
        const codes = Object.keys(SCENES);
        const code = c.countryCode && SCENES[c.countryCode] ? c.countryCode : shuffle(codes)[0];
        const scene = shuffle(SCENES[code] ?? [])[0];
        await get().run({ text: '', countryCode: code, scene: scene?.label ?? '' });
      },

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
    }),
    {
      name: 'atlas.explore.v3',
      partialize: (s) => ({ criteria: s.criteria, results: s.results.slice(0, 80), note: s.note && { ...s.note, storyStatus: s.note.storyStatus === 'loading' ? 'none' : s.note.storyStatus } }),
      merge: (persisted, current) => {
        const p = persisted as Partial<ExploreStore>;
        return { ...current, ...p, criteria: { ...EMPTY_CRITERIA, ...p.criteria }, status: p.results?.length ? 'done' : 'idle' };
      },
    },
  ),
);
