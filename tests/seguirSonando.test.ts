import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
vi.mock('@/platform/bridge', () => ({ bridge: { ytm: {} } }));
vi.mock('@/stores/player', () => ({ usePlayer: {} }));
vi.mock('@/stores/ui', () => ({ useUi: {} }));
import { outsideUrl, queueToPass } from '@/lib/keepListening';
import { passList } from '../server/youtube';

const id = (i: number) => String(i).padStart(11, '0');
const queue = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `${i}`, artist: 'A', videoId: id(i) })) as Track[];
afterEach(() => vi.unstubAllGlobals());

describe('Pasar la cola a la app que sigue sonando', () => {
  it('lleva la cola entera y empieza por la que suena', () => {
    expect(queueToPass(queue(8), 3)).toEqual({ ids: Array.from({ length: 8 }, (_, i) => id(i)), current: id(3) });
  });
  it('en una cola larga, la que suena siempre queda entre las 50', () => {
    for (const index of [0, 20, 60, 79]) {
      const { ids, current } = queueToPass(queue(80), index);
      expect(ids).toHaveLength(50);
      expect(ids).toContain(current);
    }
  });
  it('deja fuera las que no tienen vídeo y no arma nada sin la que suena', () => {
    const songs = queue(3);
    songs[1] = { ...songs[1], videoId: undefined };
    expect(queueToPass(songs, 0).ids).toEqual([id(0), id(2)]);
    expect(queueToPass(songs, 1)).toEqual({ ids: [] });
    expect(queueToPass([], -1)).toEqual({ ids: [] });
  });
  it('sin lista de paso, el enlace abre al menos la canción', () => {
    expect(outsideUrl(id(1), null)).toBe(`https://music.youtube.com/watch?v=${id(1)}`);
    expect(outsideUrl(id(1), 'TLGG123', 62.7)).toBe(`https://music.youtube.com/watch?v=${id(1)}&list=TLGG123&t=62`);
  });
  it('el servidor lee la lista de la redirección, sin seguirla', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 303, headers: { location: `https://www.youtube.com/watch?v=${id(1)}&list=TLGGabc-123_XYZ` } }));
    vi.stubGlobal('fetch', fetch);
    expect(await passList([id(1), id(2)])).toBe('TLGGabc-123_XYZ');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`video_ids=${id(1)},${id(2)}`), expect.objectContaining({ redirect: 'manual' }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://consent.youtube.com/m' } })));
    expect(await passList([id(1)])).toBeNull();
  });
});
