import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track } from '@shared/types';
import { bridge, errorMessage } from '@/platform/bridge';
import { EMPTY_CRITERIA, describeCriteria, discover, type Criteria } from '@/lib/discovery';
import { locateArtists } from '@/lib/enrich';
import { useAccounts } from './accounts';
import { useSettings } from './settings';
import { useUi } from './ui';

export type ExploreStatus = 'idle' | 'running' | 'done' | 'error';

interface ExploreStore {
  criteria: Criteria;
  results: Track[];
  title: string;
  status: ExploreStatus;
  progress: string;
  error: string | null;
  setCriteria(patch: Partial<Criteria>): void;
  resetFilters(): void;
  run(override?: Partial<Criteria>): Promise<void>;
  cancel(): void;
  showTracks(tracks: Track[], title: string, criteria?: Criteria): void;
  patchTrack(id: string, patch: Partial<Track>): void;
}

let controller: AbortController | null = null;

export const useExplore = create<ExploreStore>()(
  persist(
    (set, get) => ({
      criteria: EMPTY_CRITERIA,
      results: [],
      title: '',
      status: 'idle',
      progress: '',
      error: null,
      setCriteria: (patch) => set({ criteria: { ...get().criteria, ...patch } }),
      resetFilters: () => set({ criteria: { ...EMPTY_CRITERIA, count: get().criteria.count, engine: get().criteria.engine } }),
      run: async (override) => {
        controller?.abort();
        const local = new AbortController();
        controller = local;
        const criteria = { ...get().criteria, ...override };
        const title = describeCriteria(criteria);
        set({ criteria, status: 'running', progress: 'Preparando la ruta…', error: null, title, results: [] });
        try {
          const tracks = await discover(criteria, {
            bridge,
            accounts: useAccounts.getState().accounts,
            signal: local.signal,
            aiModel: useSettings.getState().aiModel || undefined,
            onProgress: (progress) => controller === local && set({ progress }),
            onPartial: (partial) => controller === local && set({ results: partial }),
          });
          if (controller !== local) return;
          set({ results: tracks, status: 'done', progress: '' });
          if (tracks.length === 0) {
            set({ error: 'No encontré nada con esa combinación. Prueba quitando un filtro.' });
          }
          locateArtists(tracks);
        } catch (error) {
          if (controller !== local) return;
          const message = errorMessage(error);
          set({ status: 'error', error: message, progress: '' });
          useUi.getState().toast(message, 'error');
        } finally {
          if (controller === local) controller = null;
        }
      },
      cancel: () => {
        controller?.abort();
        controller = null;
        set({ status: get().results.length ? 'done' : 'idle', progress: '' });
      },
      showTracks: (tracks, title, criteria) => {
        controller?.abort();
        set({ results: tracks, title, status: 'done', error: null, progress: '', ...(criteria ? { criteria } : {}) });
        locateArtists(tracks);
      },
      patchTrack: (id, patch) => set({ results: get().results.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
    }),
    {
      name: 'atlas.explore.v2',
      partialize: (s) => ({ criteria: s.criteria, results: s.results.slice(0, 80), title: s.title }),
      merge: (persisted, current) => {
        const p = persisted as Partial<ExploreStore>;
        return { ...current, ...p, criteria: { ...EMPTY_CRITERIA, ...p.criteria }, status: p.results?.length ? 'done' : 'idle' };
      },
    },
  ),
);
