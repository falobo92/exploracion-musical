import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

const findMissing = vi.fn();
vi.mock('@/platform/bridge', () => ({ bridge: {}, isDesktop: true, hasAccounts: true, errorMessage: String }));
vi.mock('@/lib/missing', async (original) => ({ ...(await original<object>()), findMissing }));
const player = { queue: [] as Track[], index: 0, mine: [], repeat: 'off', current: () => player.queue[player.index] ?? null, patchTracks: (p: Map<string, Partial<Track>>) => { player.queue = player.queue.map((t) => ({ ...t, ...p.get(t.id) })); } };
vi.mock('@/stores/player', () => ({ usePlayer: { getState: () => player, subscribe: () => () => undefined } }));
vi.mock('@/stores/explore', () => ({ useExplore: { getState: () => ({ results: [], patchTracks: () => undefined }) } }));

const { locateQueue } = await import('@/lib/queuePlace');
const song = (n: number, extra: Partial<Track> = {}): Track => ({ id: `yt:${n}`, videoId: `v${n}`, artist: `Artista ${n}`, title: `Tema ${n}`, artistId: `UC${String(n).padStart(22, '0')}`, ...extra });

beforeEach(() => {
  findMissing.mockReset();
  player.index = 0;
});

describe('el lugar de lo que suena', () => {
  it('busca la que suena y la siguiente, sin IA, y no toda la cola', async () => {
    player.queue = [song(1), song(2), song(3)];
    findMissing.mockImplementation(async ([t]: Track[], { onFound }) => {
      const found = new Map([[t.artistId!, { countryCode: 'CL', city: 'Valparaíso', source: 'wikidata' }]]);
      onFound(found);
      return { found, unknown: [], byAi: 0, incomplete: false };
    });
    await locateQueue();
    expect(findMissing.mock.calls.map(([tracks]) => tracks[0].id)).toEqual(['yt:1', 'yt:2']);
    expect(findMissing.mock.calls.every(([, options]) => options.ai === false)).toBe(true);
    expect(player.queue.map((t) => t.countryCode)).toEqual(['CL', 'CL', undefined]);
  });

  it('no pregunta por las que ya lo tienen ni dos veces por el mismo artista', async () => {
    player.queue = [song(10, { countryCode: 'PE' }), song(11)];
    findMissing.mockResolvedValue({ found: new Map(), unknown: ['Artista 11'], byAi: 0, incomplete: false });
    await locateQueue();
    await locateQueue();
    expect(findMissing).toHaveBeenCalledTimes(1);
  });
});
