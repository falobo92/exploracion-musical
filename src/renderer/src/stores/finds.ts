import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { artistLookupKey } from '@shared/musicbrainz';
import { listeningInput } from '@/hooks/useAtlas';
import { findRarities, type Find } from '@/lib/finds';
import { knownMusic } from '@/lib/listening';
import { bridge } from '@/platform/bridge';
import { passportCounts } from './library';

interface FindsStore {
  finds: Find[];
  /** Día (local) en que se buscaron: los hallazgos cambian cada día. */
  day: string;
  /** Artistas ya mostrados, para no repetirlos. */
  shown: string[];
  loading: boolean;
  /** Los de hoy: si ya están, no hace nada. */
  today(): Promise<void>;
  more(): Promise<void>;
}

const MAX_SHOWN = 200;
const dayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
/** Un intento sin resultados no se repite cada vez que se vuelve a la portada. */
const RETRY_MS = 10 * 60_000;
let lastTry = 0;

export const useFinds = create<FindsStore>()(
  persist(
    (set, get) => ({
      finds: [],
      day: '',
      shown: [],
      loading: false,
      today: async () => {
        if (get().day === dayKey() || Date.now() - lastTry < RETRY_MS) return;
        await get().more();
      },
      more: async () => {
        if (get().loading || !bridge.indie) return;
        lastTry = Date.now();
        set({ loading: true });
        try {
          const input = listeningInput();
          const fresh = await findRarities(bridge, {
            heard: new Set(passportCounts(input.history, input.artistCountry).keys()),
            known: knownMusic(input).artists,
            avoid: new Set(get().shown),
          });
          // Los de antes se quedan hasta que hay otros: la portada no se vacía.
          if (fresh.length) set({ finds: fresh, day: dayKey(), shown: [...fresh.map((f) => artistLookupKey(f.track.artist)), ...get().shown].slice(0, MAX_SHOWN) });
        } finally {
          set({ loading: false });
        }
      },
    }),
    { name: 'atlas.finds', partialize: ({ finds, day, shown }) => ({ finds, day, shown }) },
  ),
);
