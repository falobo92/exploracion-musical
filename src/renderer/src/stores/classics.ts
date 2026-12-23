import { create } from 'zustand';
import type { Track } from '@shared/types';
import { cacheGet, cacheSet } from '@/lib/cache';
import { classicsOfDay, DAY, pickRecording } from '@/lib/classics';
import { bridge } from '@/platform/bridge';

const KEEP = 60 * DAY;
const AT_ONCE = 2;

interface ClassicsStore {
  tracks: Track[];
  load(): Promise<void>;
}

let started = false;

/** Los discos con que se presenta el globo antes de que haya hallazgos o historial propios. */
export const useClassics = create<ClassicsStore>()((set, get) => ({
  tracks: [],
  load: async () => {
    if (started) return;
    started = true;
    const pending = classicsOfDay();
    const order = new Map(pending.map((c, i) => [c.countryCode, i]));
    const add = (track: Track) => set({ tracks: [...get().tracks, track].sort((a, b) => order.get(a.countryCode!)! - order.get(b.countryCode!)!) });
    let failed = false;
    const work = async () => {
      for (let classic = pending.shift(); classic; classic = pending.shift()) {
        const key = JSON.stringify(['clasicos.v1', classic.artist, classic.title]);
        const saved = await cacheGet<Track | null>(key).catch(() => null);
        if (saved) {
          if (saved.v) add(saved.v);
          continue;
        }
        try {
          const track = pickRecording(classic, await bridge.ytm.search(`${classic.artist} ${classic.title}`, { kinds: ['song'], limit: 8 }));
          // «No está» también se recuerda, pero pocos días.
          void cacheSet(key, track, track ? KEEP : 3 * DAY);
          if (track) add(track);
        } catch {
          failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    // Sin red se vuelve a intentar la próxima vez que se abra la portada.
    if (failed) started = false;
  },
}));
