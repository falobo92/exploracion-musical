import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

const track = (n: number): Track => ({ id: `yt:${n}`, videoId: `v${n}`, title: `Tema ${n}`, artist: `Artista ${n}`, kind: 'song' }) as Track;
const list = (from: number, count = 6) => Array.from({ length: count }, (_, i) => track(from + i));

const saved = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
});

vi.stubGlobal('window', globalThis);

let built: Track[] = [];
vi.mock('@/lib/globeShowcase', () => ({ buildShowcaseTracks: () => built }));
vi.mock('@/stores/classics', () => ({ useClassics: { getState: () => ({ tracks: [], load: async () => undefined }) } }));
vi.mock('@/stores/finds', () => ({ useFinds: { getState: () => ({ finds: [], today: async () => undefined, more: async () => undefined }) } }));
vi.mock('@/stores/library', () => ({ useLibrary: { getState: () => ({ favorites: [], history: [] }) } }));

const ids = (tracks: Track[]) => tracks.map((t) => t.id);
const open = async () => (await import('@/stores/today')).useToday;

describe('los discos con que abre el atlas', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    saved.clear();
    built = [];
  });

  it('salen de lo guardado en el primer cuadro y no cambian solos', async () => {
    localStorage.setItem('atlas.today', JSON.stringify({ version: 0, state: { next: list(1) } }));
    const today = await open();
    expect(ids(today.getState().tracks)).toEqual(ids(list(1)));
    built = list(50);
    today.getState().prepare();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ids(today.getState().tracks)).toEqual(ids(list(1)));
    // Los nuevos esperan a la próxima apertura.
    expect(ids(today.getState().next)).toEqual(ids(list(50)));
  });

  it('la primera vez esperan a estar completos', async () => {
    const today = await open();
    built = list(1, 2);
    today.getState().prepare();
    await vi.advanceTimersByTimeAsync(1000);
    expect(today.getState().tracks).toEqual([]);
    built = list(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(today.getState().tracks).toHaveLength(6);
  });

  it('cambian cuando la persona pide otros', async () => {
    localStorage.setItem('atlas.today', JSON.stringify({ version: 0, state: { next: list(1) } }));
    const today = await open();
    built = list(20);
    await today.getState().another();
    expect(ids(today.getState().tracks)).toEqual(ids(list(20)));
  });
});
