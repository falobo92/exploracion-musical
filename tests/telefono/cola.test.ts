import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentQueue, AgentSync } from '@shared/native';
import type { LinkWindowRequest } from '@shared/link';
import type { PlayerState, Track } from '@shared/types';

/** La cola del teléfono: la interfaz manda la lista a la página que suena y se pone al día al despertar. */

let onAdvance: (e: { rev: number; index: number; videoId: string }) => void;
let onRequest: (r: LinkWindowRequest) => void;
const queues: AgentQueue[] = [];
const replies: Array<[string, boolean, unknown]> = [];
let synced: AgentSync | null = null;
const ok = vi.fn(async () => undefined);
const load = vi.fn(async (_id: string, _options?: object) => undefined);
const search = vi.fn(async (_q: string) => [] as Track[]);
const radio = vi.fn(async (_id: string) => [] as Track[]);
const bridge = {
  platform: 'phone',
  ytm: { search, radio },
  player: {
    load, prepare: ok, play: ok, pause: ok, stop: ok, seek: ok, setVolume: ok, setMuted: ok,
    queue: async (q: AgentQueue) => void queues.push(q),
    sync: async () => synced,
    onAdvance: (l: typeof onAdvance) => ((onAdvance = l), () => undefined),
    onState: (_l: (s: PlayerState) => void) => () => undefined,
    onCommand: () => () => undefined,
  },
  link: {
    onRequest: (l: typeof onRequest) => ((onRequest = l), () => undefined),
    reply: async (...a: [string, boolean, unknown]) => void replies.push(a),
  },
  system: {},
};
vi.mock('@/platform/bridge', () => ({ bridge, isDesktop: false, isPhone: true, hasAccounts: true, errorMessage: (e: Error) => e.message }));

const track = (id: string, videoId: string | undefined = `video-${id}`): Track => ({ id, title: `Canción ${id}`, artist: `Grupo ${id}`, videoId });
const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const state = (videoId: string): PlayerState => ({ videoId, status: 'playing', position: 12, duration: 200, volume: 100, muted: false, isAd: false });

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  queues.length = replies.length = 0;
  synced = null;
  search.mockResolvedValue([]);
  radio.mockResolvedValue([]);
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { title: '', visibilityState: 'visible' }));
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const { usePlayer } = await import('@/stores/player');
  const { useLibrary } = await import('@/stores/library');
  const stop = usePlayer.getState().init();
  await flush();
  return { usePlayer, useLibrary, stop, wake: async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
  } };
}

describe('la cola en el teléfono', () => {
  it('al elegir una lista, la página recibe todo lo que viene y la radio del final', async () => {
    radio.mockResolvedValue([track('r1'), track('r2')]);
    const { usePlayer, stop } = await setup();
    usePlayer.getState().playList([track('a'), track('b')]);
    await flush();
    expect(queues.at(-1)).toMatchObject({ ids: ['video-a', 'video-b', 'video-r1', 'video-r2'], index: 0, repeat: 'off' });
    // La radio espera callada: en la cola visible aún no está.
    expect(usePlayer.getState().queue).toHaveLength(2);
    usePlayer.getState().cycleRepeat();
    expect(queues.at(-1)!.ids).toEqual(['video-a', 'video-b']);
    stop();
  });

  it('las que no tienen vídeo se buscan antes, no cuando les toca', async () => {
    search.mockImplementation(async (q) => (q.includes('Grupo b') ? [{ ...track('b', 'video-hallado') }] : []));
    const { usePlayer, stop } = await setup();
    usePlayer.getState().playList([track('a'), { ...track('b'), videoId: undefined }]);
    await flush();
    expect(queues.at(-1)!.ids).toEqual(['video-a', 'video-hallado']);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it('sigue a la página cuando avanza sola, sin volver a cargar, y pasa a la radio', async () => {
    radio.mockResolvedValueOnce([track('r1')]);
    const { usePlayer, stop } = await setup();
    usePlayer.getState().playList([track('a'), track('b')]);
    await flush();
    const { rev } = queues.at(-1)!;
    onAdvance({ rev, index: 1, videoId: 'video-b' });
    expect(usePlayer.getState().current()?.id).toBe('b');
    onAdvance({ rev, index: 2, videoId: 'video-r1' });
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['a', 'b', 'r1']);
    expect(usePlayer.getState().index).toBe(2);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it('un avance de antes de tu última elección no la cambia', async () => {
    const { usePlayer, stop } = await setup();
    usePlayer.getState().playList([track('a'), track('b')]);
    await flush();
    const old = queues.at(-1)!.rev;
    usePlayer.getState().playList([track('x'), track('b')]);
    onAdvance({ rev: old, index: 1, videoId: 'video-b' });
    expect(usePlayer.getState().current()?.id).toBe('x');
    stop();
  });

  it('al despertar se pone al día: qué suena y qué escuchaste, en su orden y sin repetir', async () => {
    const { usePlayer, useLibrary, stop, wake } = await setup();
    usePlayer.getState().playList([track('a'), track('b'), track('c')]);
    await flush();
    const at = Date.now();
    synced = { rev: queues.at(-1)!.rev, index: 2, state: state('video-c'), heard: [{ videoId: 'video-a', at: at - 600_000 }, { videoId: 'video-b', at: at - 300_000 }] };
    await wake();
    expect(usePlayer.getState()).toMatchObject({ index: 2, wants: true });
    expect(usePlayer.getState().state.position).toBe(12);
    await wake();
    expect(useLibrary.getState().history.map((h) => h.track.id)).toEqual(['b', 'a']);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe('lo que contesta el computador', () => {
  it('mezcla las bibliotecas y respeta lo borrado', async () => {
    const { useLibrary } = await import('@/stores/library');
    const { answerPhone } = await import('@/stores/desk');
    answerPhone();
    useLibrary.getState().toggleFavorite(track('mia'));
    useLibrary.getState().toggleFavorite(track('borrada'));
    const now = Date.now() + 1000;
    onRequest({ id: '1', channel: 'library.sync', args: [{ favorites: [track('suya')], stamps: { 'fav:suya': now }, removed: { 'fav:borrada': now } }] });
    const merged = replies[0][2] as { favorites: Track[] };
    expect(merged.favorites.map((t) => t.id).sort()).toEqual(['mia', 'suya']);
    expect(useLibrary.getState().favorites.map((t) => t.id).sort()).toEqual(['mia', 'suya']);
  });

  it('sigue la lista del teléfono en su segundo, y rechaza una que no lo es', async () => {
    const { usePlayer } = await import('@/stores/player');
    const { answerPhone } = await import('@/stores/desk');
    answerPhone();
    onRequest({ id: '1', channel: 'desk.play', args: [{ tracks: [track('a'), track('b')], index: 1, position: 73, title: 'Lista' }] });
    await flush();
    expect(usePlayer.getState()).toMatchObject({ index: 1, label: 'Lista' });
    expect(load).toHaveBeenCalledWith('video-b', expect.objectContaining({ start: 73 }));
    onRequest({ id: '2', channel: 'desk.play', args: [{ tracks: 'nada' }] });
    onRequest({ id: '3', channel: 'desk.play', args: [] });
    expect(replies.map((r) => r[1])).toEqual([true, false, false]);
  });
});
