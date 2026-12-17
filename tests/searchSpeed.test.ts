import { it, expect, vi } from 'vitest';
import { type AtlasBridge } from '@shared/bridge';
import { artistLookupKey } from '@shared/musicbrainz';
import { discover, EMPTY_CRITERIA } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';

it('agrupa las comprobaciones de una respuesta de veinte canciones', async () => {
  vi.useFakeTimers();
  try {
    const batches: number[] = [];
    const names = Array.from({ length: 20 }, (_, i) => 'Banda del puerto ' + (10 + i));
    const bridge = {
      platform: 'desktop',
      ytm: {
        async search(q: string) {
          const artist = names.find((name) => q.startsWith(name));
          return artist ? [{ artist, title: 'Un mar', id: 'yt:' + artist, videoId: artist, kind: 'song', year: '2025' }] : [];
        },
        async searchPlaylists() { return []; },
      },
      musicbrainz: {
        async artists() { return []; },
        async identify(batch: string[]) {
          batches.push(batch.length);
          await new Promise((resolve) => setTimeout(resolve, 1100));
          return Object.fromEntries(batch.map((name) => [artistLookupKey(name), [{ name, countryCode: 'CL', begin: '2022', type: 'Group', tags: ['rock'], score: 100 }]]));
        },
      },
    } as unknown as AtlasBridge;
    const text = 'bandas chilenas de rock emergente entre 2024 y 2026';
    const start = Date.now();
    const result = discover({ ...EMPTY_CRITERIA, text, countryCode: 'CL', popularity: 'any', count: 20 }, {
      bridge, accounts: { youtube: { connected: false }, spotify: { connected: false } },
      interpretation: interpret(text),
      ai: { run: async ({ onPick }) => {
        for (const artist of names) onPick({ artist, countryCode: 'CL', title: 'Un mar', year: '2025' });
      } },
    }).then(({ tracks }) => ({ tracks, elapsed: Date.now() - start }));
    await vi.runAllTimersAsync();
    const { elapsed, tracks } = await result;
    expect(tracks).toHaveLength(20);
    // Los lotes se solapan: la cola de MusicBrainz (no la exploración) es la que espacia las consultas.
    expect({ batches, elapsed }).toEqual({ batches: [10, 10], elapsed: 1100 });
  } finally {
    vi.useRealTimers();
  }
});
