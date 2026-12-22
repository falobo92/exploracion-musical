import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from '@shared/native';
import { createAgent } from '../../src/phone/agent';

/** Una página de YouTube Music de mentira: lo justo para que el agente crea que está en ella. */
function fakePage(options: { premium?: boolean; stored?: string; search?: string } = {}) {
  // Una por página: el agente le cambia el prototipo.
  class FakeMediaSession {
    handlers: Record<string, unknown> = {};
    metadata: { title: string; artist: string } | null = null;
    setActionHandler(action: string, handler: unknown) {
      this.handlers[action] = handler;
    }
  }
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const store = new Map<string, string>(options.stored ? [['atlas.agent', options.stored]] : []);
  const yt = { id: '', state: -1, time: 0, duration: 200, playability: 'OK', ad: false, broken: new Set<string>(), loads: [] as Array<{ video_id: string; start: number; aac_high: boolean }>, preloads: [] as string[], assigned: [] as string[] };
  class FakeVideo {
    videoWidth = 0;
    readyState = 4;
    currentTime = 0;
    seconds = 0;
    get buffered() {
      return { length: 1, start: () => 0, end: () => this.seconds };
    }
  }
  const video = new FakeVideo();
  const player = {
    getPlayerState: () => yt.state,
    getVideoData: () => ({ video_id: yt.id, title: `Título ${yt.id}`, author: 'Artista - Topic' }),
    getPlayerResponse: () => ({ playabilityStatus: { status: yt.broken.has(yt.id) ? 'UNPLAYABLE' : yt.playability }, videoDetails: { videoId: yt.id } }),
    getCurrentTime: () => yt.time,
    getDuration: () => yt.duration,
    loadVideoByPlayerVars: (v: { video_id: string; start: number; aac_high: boolean }) => {
      yt.loads.push(v);
      Object.assign(yt, { id: v.video_id, state: yt.broken.has(v.video_id) ? -1 : 1, time: v.start });
    },
    cueVideoByPlayerVars: (v: { video_id: string; start: number }) => Object.assign(yt, { id: v.video_id, state: 5, time: v.start }),
    preloadVideoByPlayerVars: (v: { video_id: string }) => yt.preloads.push(v.video_id),
    playVideo: () => (yt.state = 1),
    pauseVideo: () => (yt.state = 2),
    stopVideo: () => (yt.state = -1),
    seekTo: (s: number) => (yt.time = s),
    classList: { contains: () => yt.ad },
  };
  const document = {
    hidden: false,
    head: { append: () => undefined },
    body: {},
    cookie: '',
    getElementById: (id: string) => (id === 'movie_player' ? player : null),
    querySelector: (s: string) => (s === 'video' ? video : null),
    querySelectorAll: () => [],
    createElement: () => ({}),
    addEventListener: (type: string, l: (event: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l]),
  };
  const mediaSession = new FakeMediaSession();
  const page = {
    document,
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    location: { search: options.search ?? '', origin: 'https://music.youtube.com', assign: (url: string) => yt.assigned.push(url) },
    navigator: { mediaSession },
    MediaSession: FakeMediaSession,
    MediaMetadata: class {
      constructor(data: object) {
        Object.assign(this, data);
      }
    },
    HTMLVideoElement: FakeVideo,
    ytcfg: { get: (k: string) => (k === 'IS_SUBSCRIBER' ? options.premium : undefined), set: () => undefined },
  };
  return { page: page as unknown as Parameters<typeof createAgent>[0], yt, store, mediaSession, document, video, fire: (type: string) => listeners.get(type)?.forEach((l) => l({ target: video })) };
}

const ids = (...names: Array<string | null>) => names.map((n) => n && `video-${n}`);
const queue = (list: Array<string | null>, index = 0, more = {}) => ({ ids: ids(...list), index, repeat: 'off' as const, rev: 1, ...more });

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

function start(list: Array<string | null>, options: Parameters<typeof fakePage>[0] = { premium: true }, more = {}) {
  const fake = fakePage(options);
  const messages: AgentMessage[] = [];
  const agent = createAgent(fake.page, (m) => messages.push(m));
  agent.queue(queue(list, 0, more));
  agent.load(`video-${list[0]}`);
  vi.advanceTimersByTime(1000);
  const end = () => {
    // El final natural, ya pasada la espera del arranque.
    vi.advanceTimersByTime(7000);
    fake.yt.state = 0;
    fake.fire('ended');
  };
  const of = (type: string) => messages.filter((m) => m.type === type);
  return { ...fake, agent, messages, end, of };
}

describe('el reproductor del iPhone', () => {
  it('pasa a la siguiente al terminar, sin preguntar a la interfaz', () => {
    const { yt, end, of } = start(['a', 'b', 'c']);
    end();
    expect(yt.id).toBe('video-b');
    expect(yt.state).toBe(1);
    expect(of('advanced')).toEqual([{ type: 'advanced', rev: 1, index: 1, videoId: 'video-b' }]);
    end();
    expect(yt.id).toBe('video-c');
  });

  it('pide la mejor calidad solo con Premium, y deja lista la siguiente', () => {
    const premium = start(['a', 'b']);
    expect(premium.yt.loads[0]).toMatchObject({ video_id: 'video-a', aac_high: true });
    expect(premium.yt.preloads).toEqual(['video-b']);
    expect(start(['a'], { premium: false }).yt.loads[0].aac_high).toBe(false);
  });

  it('si la siguiente no tiene vídeo le da un momento a la interfaz, y si duerme sigue con la otra', () => {
    const { yt, end, of } = start(['a', null, 'c']);
    end();
    expect(of('command')).toEqual([{ type: 'command', command: 'ended' }]);
    expect(yt.id).toBe('video-a');
    vi.advanceTimersByTime(4100);
    expect(yt.id).toBe('video-c');
    expect(of('advanced').at(-1)).toMatchObject({ index: 2 });
  });

  it('si la interfaz sí contesta, el agente no se le adelanta', () => {
    const { yt, end, agent } = start(['a', null, 'c']);
    end();
    vi.advanceTimersByTime(1000);
    agent.queue(queue(['a', 'b', 'c'], 1, { rev: 2 }));
    agent.load('video-b');
    vi.advanceTimersByTime(5000);
    expect(yt.id).toBe('video-b');
  });

  it('si al cambiar la página pone la suya encima, vuelve a la nuestra sin saltarse ninguna', () => {
    const { yt, end, agent } = start(['a', 'b', 'c']);
    end();
    vi.advanceTimersByTime(800);
    Object.assign(yt, { id: 'video-ajeno', state: 1, time: 0 });
    vi.advanceTimersByTime(800);
    expect(yt.id).toBe('video-b');
    vi.advanceTimersByTime(8000);
    expect(agent.sync()).toMatchObject({ index: 1, state: { videoId: 'video-b', status: 'playing' } });
  });

  it('cerca del final, que la página la pause o la suelte cuenta como terminada, no como una pausa tuya', () => {
    for (const yielded of [2, -1, 5]) {
      const { yt, agent } = start(['a', 'b']);
      vi.advanceTimersByTime(7000);
      Object.assign(yt, { time: 199, state: yielded });
      vi.advanceTimersByTime(1000);
      expect(yt.id).toBe('video-b');
      expect(agent.sync().index).toBe(1);
    }
  });

  it('si la página suelta la canción a la mitad, la retoma donde iba', () => {
    const { yt } = start(['a', 'b']);
    vi.advanceTimersByTime(7000);
    yt.time = 80;
    vi.advanceTimersByTime(800);
    yt.state = -1;
    vi.advanceTimersByTime(2500);
    expect(yt).toMatchObject({ id: 'video-a', state: 1, time: 80 });
  });

  it('con mala señal espera mientras lleguen datos, y solo recarga si dejan de llegar', () => {
    const { yt, video } = start(['a']);
    vi.advanceTimersByTime(7000);
    yt.state = 3;
    for (let i = 0; i < 20; i++) {
      video.seconds += 1;
      vi.advanceTimersByTime(1000);
    }
    expect(yt.assigned).toEqual([]);
    vi.advanceTimersByTime(7000);
    expect(yt.assigned).toHaveLength(1);
  });

  it('repite una, repite todo, y al final de la lista avisa y se queda', () => {
    const one = start(['a', 'b'], undefined, { repeat: 'one' });
    one.end();
    expect(one.yt.loads.map((l) => l.video_id)).toEqual(['video-a', 'video-a']);
    const all = start(['a', 'b'], undefined, { repeat: 'all' });
    all.end();
    all.end();
    expect(all.yt.id).toBe('video-a');
    const off = start(['a']);
    off.end();
    vi.advanceTimersByTime(10_000);
    expect(off.yt.loads).toHaveLength(1);
    expect(off.of('command')).toEqual([{ type: 'command', command: 'ended' }]);
  });

  it('una lista que salió antes de saber del avance no lo hace retroceder', () => {
    const { yt, end, agent } = start(['a', 'b', 'c']);
    end();
    agent.queue(queue(['a', 'b', 'c', 'd'], 0));
    expect(agent.sync().index).toBe(1);
    end();
    expect(yt.id).toBe('video-c');
  });

  it('una canción bloqueada se salta sola, pero cinco seguidas paran', () => {
    const { yt, agent } = start(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    for (const id of ids('b', 'c', 'd', 'e', 'f', 'g')) yt.broken.add(id!);
    vi.advanceTimersByTime(7000);
    yt.state = 0;
    vi.advanceTimersByTime(60_000);
    expect(yt.loads.length).toBeLessThanOrEqual(6);
    expect(agent.sync().state.status).toBe('error');
  });

  it('cuenta lo escuchado aunque nadie mire, una vez cada una', () => {
    const { yt, end, agent } = start(['a', 'b']);
    yt.time = 31;
    vi.advanceTimersByTime(1000);
    end();
    yt.time = 40;
    vi.advanceTimersByTime(1000);
    expect(agent.sync().heard.map((h) => h.videoId)).toEqual(['video-a', 'video-b']);
    expect(agent.sync().heard).toEqual([]);
  });

  it('una pausa de fuera se respeta; la del teléfono al apagar la pantalla, solo con Premium se retoma', () => {
    const outside = start(['a']);
    vi.advanceTimersByTime(7000);
    outside.yt.state = 2;
    vi.advanceTimersByTime(1000);
    expect(outside.yt.state).toBe(2);
    for (const premium of [true, false]) {
      const { yt, document, fire } = start(['a'], { premium });
      vi.advanceTimersByTime(7000);
      document.hidden = true;
      fire('visibilitychange');
      yt.state = 2;
      vi.advanceTimersByTime(1000);
      expect(yt.state).toBe(premium ? 1 : 2);
    }
  });

  it('los botones de la pantalla de bloqueo mueven esta lista, aunque la página ponga los suyos', () => {
    const { yt, mediaSession } = start(['a', 'b', 'c']);
    mediaSession.setActionHandler('nexttrack', () => {
      throw new Error('el de la página');
    });
    mediaSession.setActionHandler('seekforward', () => undefined);
    expect(mediaSession.handlers.seekforward).toBeNull();
    (mediaSession.handlers.nexttrack as () => void)();
    expect(yt.id).toBe('video-b');
    yt.time = 2;
    (mediaSession.handlers.previoustrack as () => void)();
    expect(yt.id).toBe('video-a');
    yt.time = 50;
    (mediaSession.handlers.previoustrack as () => void)();
    expect(yt.time).toBe(0);
  });

  it('si la página se recarga a media canción, sigue por donde iba y con la misma lista', () => {
    const first = start(['a', 'b']);
    first.yt.time = 95;
    vi.advanceTimersByTime(1000);
    const again = fakePage({ premium: true, stored: first.store.get('atlas.agent')!.replace(/"at":[\d.]+,"heard"/, '"at":95,"heard"') });
    createAgent(again.page, () => undefined);
    vi.advanceTimersByTime(1000);
    expect(again.yt.loads).toEqual([{ video_id: 'video-a', start: 95, aac_high: true }]);
    vi.advanceTimersByTime(7000);
    again.yt.state = 0;
    again.fire('ended');
    expect(again.yt.id).toBe('video-b');
  });

  it('un vídeo que no arranca se recarga una vez y luego se da por perdido', () => {
    const { yt, agent } = start(['a']);
    agent.load('video-z');
    yt.state = 3;
    vi.advanceTimersByTime(9500);
    expect(yt.assigned).toEqual(['https://music.youtube.com/watch?v=video-z']);
    vi.advanceTimersByTime(21_000);
    expect(agent.sync().state.status).toBe('error');
    expect(yt.assigned).toHaveLength(1);
  });
});
