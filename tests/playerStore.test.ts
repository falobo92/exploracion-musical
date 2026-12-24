import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerCommand, PlayerState, Track } from '@shared/types';

let stateListener: ((s: PlayerState) => void) | null = null;
let commandListener: ((c: PlayerCommand) => void) | null = null;
let mockIsDesktop = true;

const bridgeMock = {
  platform: 'desktop' as 'desktop' | 'web',
  ytm: {
    search: vi.fn(async (_q = '') => [] as Track[]),
    radio: vi.fn(async () => [] as Track[]),
  },
  player: {
    load: vi.fn(async () => undefined),
    prepare: vi.fn(async (_videoId: string) => undefined),
    play: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    seek: vi.fn(async () => undefined),
    setVolume: vi.fn(async () => undefined),
    setMuted: vi.fn(async () => undefined),
    onState: vi.fn((l: (s: PlayerState) => void) => {
      stateListener = l;
      return () => {
        stateListener = null;
      };
    }),
    onCommand: vi.fn((l: (c: PlayerCommand) => void) => {
      commandListener = l;
      return () => {
        commandListener = null;
      };
    }),
  },
  system: {
    openExternal: vi.fn(async () => undefined),
  },
};

const toasts: Array<{ msg: string; kind: string; options?: { action?: { run: () => void } } }> = [];
const explorePatched: Array<{ id: string; patch: Partial<Track> }> = [];
const libraryPatched: Array<{ id: string; patch: Partial<Track> }> = [];

vi.mock('@/platform/bridge', () => ({
  bridge: bridgeMock,
  get isDesktop() {
    return mockIsDesktop;
  },
  get hasAccounts() {
    return mockIsDesktop;
  },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock('@/stores/settings', () => ({
  useSettings: {
    getState: () => ({ volume: 80, muted: false, continueWithRadio: true }),
    setState: () => undefined,
  },
}));

vi.mock('@/stores/explore', () => ({
  useExplore: {
    getState: () => ({
      results: [],
      note: null,
      patchTrack: (id: string, patch: Partial<Track>) => explorePatched.push({ id, patch }),
      showTracks: vi.fn(),
    }),
  },
}));

vi.mock('@/stores/library', () => ({
  useLibrary: {
    getState: () => ({
      patchTrack: (id: string, patch: Partial<Track>) => libraryPatched.push({ id, patch }),
      addHistory: vi.fn(),
    }),
  },
}));

vi.mock('@/stores/ui', () => ({
  useUi: {
    getState: () => ({
      toast: (msg: string, kind: string, options?: { action?: { run: () => void } }) => {
        toasts.push({ msg, kind, options });
        return 't1';
      },
      updateToast: vi.fn(),
      dismissToast: vi.fn(),
    }),
  },
}));

const track = (id: string, title: string, artist: string, videoId?: string): Track => ({
  id,
  title,
  artist,
  videoId,
  kind: videoId ? 'song' : undefined,
});

async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe('usePlayer store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    stateListener = null;
    commandListener = null;
    mockIsDesktop = true;
    bridgeMock.platform = 'desktop';
    bridgeMock.ytm.search.mockReset().mockResolvedValue([]);
    bridgeMock.ytm.radio.mockReset().mockResolvedValue([]);
    bridgeMock.player.load.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.prepare.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.play.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.pause.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.stop.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.seek.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.setVolume.mockReset().mockResolvedValue(undefined);
    bridgeMock.player.setMuted.mockReset().mockResolvedValue(undefined);
    bridgeMock.system.openExternal.mockReset().mockResolvedValue(undefined);
    toasts.length = 0;
    explorePatched.length = 0;
    libraryPatched.length = 0;
    vi.stubGlobal('document', { title: '' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('limpia recoveredFor en cargas manuales para reintentar la recuperación tras un error', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();

    const t = track('t1', 'Bruma', 'Norte', 'vid-bad');
    bridgeMock.ytm.search.mockResolvedValue([]);
    store.playList([t], 0);
    await flush();

    stateListener!({ videoId: 'vid-bad', status: 'error', position: 0, duration: 0, volume: 80, muted: false, isAd: false, error: 'fallo' });
    await flush();
    expect(bridgeMock.ytm.search).toHaveBeenCalledTimes(2);

    // Cada recuperación mira el catálogo y luego los vídeos.
    // Segundo error sin carga manual: no vuelve a lanzar recuperación.
    stateListener!({ videoId: 'vid-bad', status: 'error', position: 0, duration: 0, volume: 80, muted: false, isAd: false, error: 'fallo' });
    await flush();
    expect(bridgeMock.ytm.search).toHaveBeenCalledTimes(2);

    // Reproducir manualmente desde estado de error (toggle): limpia recoveredFor y failedVersions.
    store.toggle();
    await flush();
    stateListener!({ videoId: 'vid-bad', status: 'error', position: 0, duration: 0, volume: 80, muted: false, isAd: false, error: 'fallo' });
    await flush();
    expect(bridgeMock.ytm.search).toHaveBeenCalledTimes(4);
  });

  it('con repeat one, un fallo repetido pasa a la siguiente en vez de reciclar', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();
    usePlayer.setState({ repeat: 'one' });

    const a = track('a', 'Primera', 'Norte', 'vid-a');
    const b = track('b', 'Segunda', 'Sur', 'vid-b');
    bridgeMock.ytm.search.mockResolvedValue([]);

    store.playList([a, b], 0);
    await flush();
    expect(usePlayer.getState().index).toBe(0);

    // Fin normal con repeat one sí repite la misma pista.
    stateListener!({ videoId: usePlayer.getState().current()!.videoId!, status: 'playing', position: 1, duration: 100, volume: 80, muted: false, isAd: false });
    commandListener!('ended');
    await flush();
    expect(usePlayer.getState().index).toBe(0);
    expect(bridgeMock.player.load).toHaveBeenCalledTimes(2);

    // Fallo de reproducción: avanza a la siguiente en lugar de repetir 'a'.
    stateListener!({ videoId: 'vid-a', status: 'error', position: 0, duration: 0, volume: 80, muted: false, isAd: false, error: 'bloqueado' });
    await flush();
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(usePlayer.getState().index).toBe(1);
    expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-b', expect.anything());
  });

  it('ignora el resultado de radio si el usuario cambió de pista mientras esperaba', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();

    let resolveRadio!: (tracks: Track[]) => void;
    bridgeMock.ytm.radio.mockImplementation(
      () => new Promise((resolve) => {
        resolveRadio = resolve;
      }),
    );

    const a = track('a', 'Uno', 'Norte', 'vid-a');
    const b = track('b', 'Dos', 'Sur', 'vid-b');
    store.playList([a], 0);
    await flush();

    const pendingNext = store.next(true);
    await flush();

    // El usuario pone otra pista antes de que responda la radio.
    store.playList([b], 0);
    await flush();

    resolveRadio([track('r1', 'Radio1', 'X', 'vid-r1')]);
    await pendingNext;
    await flush();

    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['b']);
    expect(usePlayer.getState().index).toBe(0);
  });

  it('reproduce lo recién encolado antes que la radio que termina de llegar', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    let finish!: (tracks: Track[]) => void;
    bridgeMock.ytm.radio.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    store.playList([track('a', 'Uno', 'Norte', 'vid-a')]);
    const pending = store.next(true);
    store.enqueue([track('b', 'Dos', 'Sur', 'vid-b')]);
    finish([track('r', 'Radio', 'Radio', 'vid-r')]);
    await pending;
    expect(usePlayer.getState().current()?.id).toBe('b');
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('una radio solicitada a mano no sustituye otra pista elegida mientras esperaba', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    let finish!: (tracks: Track[]) => void;
    bridgeMock.ytm.radio.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const pending = store.startRadio(track('a', 'Uno', 'Norte', 'vid-a'));
    store.playList([track('b', 'Dos', 'Sur', 'vid-b')]);
    finish([track('r', 'Radio', 'Radio', 'vid-r')]);
    await pending;
    expect(usePlayer.getState().current()?.id).toBe('b');
  });

  it('removeAt y move mantienen unshuffled coherente al desactivar shuffle', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();

    const list = [
      track('t1', 'Uno', 'A', 'v1'),
      track('t2', 'Dos', 'B', 'v2'),
      track('t3', 'Tres', 'C', 'v3'),
      track('t4', 'Cuatro', 'D', 'v4'),
    ];
    store.playList(list, 0);
    await flush();

    store.toggleShuffle();
    expect(usePlayer.getState().shuffle).toBe(true);

    const shuffledBefore = usePlayer.getState().queue;
    const removedIdx = shuffledBefore.findIndex((t) => t.id === 't2');
    store.removeAt(removedIdx);

    // Movemos t4 antes de t3 en la cola mezclada.
    const afterRemove = usePlayer.getState().queue;
    const from = afterRemove.findIndex((t) => t.id === 't4');
    const to = afterRemove.findIndex((t) => t.id === 't3');
    store.move(from, to);

    store.toggleShuffle();
    const restoredIds = usePlayer.getState().queue.map((t) => t.id);
    expect(restoredIds).not.toContain('t2');
    expect(restoredIds).toHaveLength(3);
    expect(restoredIds.indexOf('t4')).toBe(restoredIds.indexOf('t3') + (from < to ? 1 : -1));
  });

  it('precarga en segundo plano el videoId de la pista N+1 y lo propaga', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();

    const a = track('a', 'Uno', 'Norte', 'vid-a');
    const b = track('q:sur-dos', 'Dos', 'Sur');
    bridgeMock.ytm.search.mockResolvedValue([track('yt:vid-b', 'Dos', 'Sur', 'vid-b')]);

    store.playList([a, b], 0);
    await flush(10);

    expect(bridgeMock.ytm.search).toHaveBeenCalledWith('Sur Dos', expect.anything());
    expect(usePlayer.getState().queue[1].videoId).toBe('vid-b');
    expect(explorePatched).toContainEqual(expect.objectContaining({ id: 'q:sur-dos', patch: expect.objectContaining({ videoId: 'vid-b' }) }));
    expect(libraryPatched).toContainEqual(expect.objectContaining({ id: 'q:sur-dos', patch: expect.objectContaining({ videoId: 'vid-b' }) }));
    expect(usePlayer.getState().resolving).toBe(false);
  });

  it('al quitar aleatorio se conserva lo escuchado y los vídeos que ya se resolvieron', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    bridgeMock.ytm.search.mockResolvedValue([track('x', 'Dos', 'Sur', 'vid-b')]);
    store.playList([track('a', 'Uno', 'Norte', 'vid-a'), track('b', 'Dos', 'Sur')]);
    store.toggleShuffle();
    await flush(30);
    store.toggleShuffle();
    expect(usePlayer.getState().queue[1].videoId).toBe('vid-b');

    store.playList([track('a', 'Uno', 'Norte', 'vid-a'), track('b', 'Dos', 'Sur', 'vid-b'), track('c', 'Tres', 'Sur', 'vid-c')]);
    store.toggleShuffle();
    store.next();
    const seen = usePlayer.getState().queue.slice(0, 2);
    store.toggleShuffle();
    expect(usePlayer.getState().queue.slice(0, 2)).toEqual(seen);
    expect(usePlayer.getState().index).toBe(1);
  });

  it('un fallo del transporte sin estado de error también recupera la reproducción', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    bridgeMock.player.load.mockRejectedValueOnce(new Error('IPC interrumpido'));
    bridgeMock.ytm.search.mockResolvedValue([track('x', 'Uno', 'Norte', 'vid-alt')]);
    store.playList([track('a', 'Uno', 'Norte', 'vid-a')]);
    await flush(30);
    expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-alt', expect.anything());
    expect(usePlayer.getState().current()?.videoId).toBe('vid-alt');
  });

  it('en web resuelve con ytm.search antes de abrir fuera y prueba versiones alternativas', async () => {
    mockIsDesktop = false;
    bridgeMock.platform = 'web';
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();

    // Caso 1: encuentra canción en ytm.search → la carga en el reproductor embebido.
    const t = track('q:norte-bruma', 'Bruma', 'Norte');
    bridgeMock.ytm.search
      .mockResolvedValueOnce([track('yt:vid-1', 'Bruma', 'Norte', 'vid-1')])
      .mockResolvedValueOnce([track('yt:vid-2', 'Bruma', 'Norte', 'vid-2')]);

    store.playList([t], 0);
    await flush(10);
    expect(bridgeMock.player.load).toHaveBeenCalledWith('vid-1', expect.anything());
    expect(bridgeMock.system.openExternal).not.toHaveBeenCalled();

    // Falla vid-1 en web → prueba vid-2 alternativa.
    stateListener!({ videoId: 'vid-1', status: 'error', position: 0, duration: 0, volume: 80, muted: false, isAd: false, error: 'inserción bloqueada' });
    await flush(10);
    expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-2', expect.anything());

    // Caso 2: no encuentra resultados en web → ofrece abrirla fuera, sin abrir nada solo.
    bridgeMock.ytm.search.mockResolvedValueOnce([]);
    store.playList([track('q:nadie-nada', 'Nada', 'Nadie')], 0);
    await flush(10);
    expect(bridgeMock.system.openExternal).not.toHaveBeenCalled();
    toasts.at(-1)!.options!.action!.run();
    expect(bridgeMock.system.openExternal).toHaveBeenCalledTimes(1);

    // Caso 3: si la búsqueda falla en web → avisa y sigue con la siguiente.
    bridgeMock.ytm.search.mockRejectedValueOnce(new Error('YouTube temporalmente caído'));
    store.playList([track('q:fallo-red', 'Fallo', 'Red'), track('yt:sig', 'Siguiente', 'Banda', 'sig')], 0);
    await flush(10);
    expect(bridgeMock.system.openExternal).toHaveBeenCalledTimes(1);
    expect(usePlayer.getState().index).toBe(1);
    expect(bridgeMock.player.load).toHaveBeenLastCalledWith('sig', expect.anything());
  });

  it('un inicio bloqueado en web deja disponible el botón de reproducir para reintentar', async () => {
    mockIsDesktop = false;
    bridgeMock.platform = 'web';
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();
    store.playList([track('a', 'Uno', 'Norte', 'vid-a')]);
    const paused: PlayerState = { videoId: 'vid-a', status: 'paused', position: 0, duration: 100, volume: 80, muted: false, isAd: false };
    stateListener!(paused);
    expect(usePlayer.getState().wants).toBe(false);
    store.toggle();
    expect(usePlayer.getState().wants).toBe(true);
    expect(bridgeMock.player.play).toHaveBeenCalledTimes(1);
    stateListener!(paused);
    expect(usePlayer.getState().wants).toBe(false);
  });

  it('«buscando…» no queda pegado si se pulsa otra canción antes de que responda la primera', async () => {
    const { usePlayer } = await import('@/stores/player');
    bridgeMock.ytm.search.mockImplementation(() => new Promise<Track[]>(() => undefined));
    usePlayer.getState().playList([track('q:lenta', 'Lenta', 'Norte')], 0);
    expect(usePlayer.getState().resolving).toBe(true);
    usePlayer.getState().playList([track('yt:ya', 'Lista', 'Sur', 'ya')], 0);
    await flush();
    expect(usePlayer.getState().resolving).toBe(false);
  });

  it('cambiar lo que viene no toca lo que suena', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();
    const [a, b, c] = ['a', 'b', 'c'].map((id) => track(id, id.toUpperCase(), `Artista ${id}`, `vid-${id}`));
    store.playList([a, b, c], 0);
    await flush();
    bridgeMock.player.load.mockClear();
    store.setUpcoming([c, b]);
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual([a.id, c.id, b.id]);
    expect(usePlayer.getState().index).toBe(0);
    expect(bridgeMock.player.load).not.toHaveBeenCalled();
  });

  it('un lote posterior no pierde un vídeo resuelto que ya estaba en cola', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    const a = track('a', 'Uno', 'Norte', 'vid-a');
    const b = track('b', 'Dos', 'Sur', 'vid-b');
    store.playList([a, b]);
    store.setUpcoming([track('b', 'Dos', 'Sur')]);
    expect(usePlayer.getState().queue[1]).toMatchObject({ videoId: 'vid-b', kind: 'song' });
  });

  it('encolar solo repetidas lo dice, y «Reproducir ahora» no pausa la que suena', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    store.init();
    const a = track('a', 'Uno', 'Norte', 'vid-a');
    const b = track('b', 'Dos', 'Sur', 'vid-b');
    store.playList([a, b], 0);
    await flush();
    store.enqueue([b]);
    expect(toasts.at(-1)!.msg).toBe('“Dos” sonará a continuación');
    store.enqueue([b]);
    expect(toasts.at(-1)!.msg).toBe('“Dos” ya estaba en la cola');
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['a', 'b']);

    stateListener!({ videoId: 'vid-a', status: 'playing', position: 1, duration: 100, volume: 80, muted: false, isAd: false });
    store.playTrack(a);
    expect(bridgeMock.player.pause).not.toHaveBeenCalled();
    // La fila de la lista (con contexto) sí alterna.
    store.playTrack(a, [a, b]);
    expect(bridgeMock.player.pause).toHaveBeenCalledTimes(1);
  });

  describe('una sola verdad', () => {
    const list = (ids: string) => [...ids].map((id) => track(id, id.toUpperCase(), `Artista ${id}`, `vid-${id}`));
    const heard = (id: string, patch: Partial<PlayerState> = {}): PlayerState => ({ videoId: `vid-${id}`, status: 'playing', position: 5, duration: 100, volume: 80, muted: false, isAd: false, ...patch });
    async function open(ids: string, start = 0) {
      const { usePlayer } = await import('@/stores/player');
      const playback = await import('@/lib/playback');
      usePlayer.getState().init();
      usePlayer.getState().playList(list(ids), start, 'Lista');
      await flush();
      const get = usePlayer.getState;
      return { get, ids: () => get().queue.map((t) => t.id).join(''), phase: () => playback.phaseOf(get()), next: (skip = false) => playback.upNext(get(), true, skip), ...playback };
    }

    it('reanudar desde fuera quita el turno a lo que la había callado', async () => {
      const p = await open('a');
      const { claimAudio, currentAudioOwner } = await import('@/lib/audioFocus');
      stateListener!(heard('a'));
      const stopRadio = vi.fn();
      claimAudio('radio', stopRadio);
      stateListener!(heard('a', { status: 'paused' }));
      stateListener!(heard('a'));
      expect(p.get().wants).toBe(true);
      expect(stopRadio).toHaveBeenCalledTimes(1);
      expect(currentAudioOwner()).toBe('player');
    });

    it('un «playing» que venía en camino al callarla no corta lo que acaba de empezar', async () => {
      const p = await open('a');
      const { claimAudio, currentAudioOwner } = await import('@/lib/audioFocus');
      stateListener!(heard('a'));
      const stopArchive = vi.fn();
      claimAudio('archive', stopArchive);
      stateListener!(heard('a', { position: 6 }));
      expect(p.get().wants).toBe(false);
      expect(stopArchive).not.toHaveBeenCalled();
      expect(currentAudioOwner()).toBe('archive');
    });

    it('lo que el reproductor diga de la canción anterior no se le atribuye a la nueva', async () => {
      const p = await open('abc');
      stateListener!(heard('a', { position: 60 }));
      expect(p.phase()).toBe('playing');
      p.get().jumpTo(1);
      await flush();
      stateListener!(heard('a', { position: 61, volume: 30 }));
      expect(p.get().state).toMatchObject({ videoId: 'vid-b', position: 0, status: 'loading', volume: 30 });
      expect(p.phase()).toBe('loading');
    });

    it('un «terminó» de la anterior, que llega tarde, no salta la nueva; si es suyo, avanza', async () => {
      const p = await open('abc');
      stateListener!(heard('a'));
      p.get().jumpTo(1);
      await flush();
      commandListener!('ended');
      expect(p.get().index).toBe(1);
      stateListener!(heard('b', { status: 'ended' }));
      expect(p.get().index).toBe(2);
    });

    it('lo añadido suena antes que la lista, en orden, y sobrevive al cambiar de lista', async () => {
      const p = await open('abc');
      const [x, y, z] = list('xyz');
      p.get().enqueue([x]);
      p.get().enqueue([y]);
      expect(toasts.at(-1)!.msg).toBe('“Y” sonará después de “X”');
      p.get().enqueue([z], 'next');
      expect(p.ids()).toBe('azxybc');
      expect(p.next()).toMatchObject({ track: { id: 'z' }, why: 'mine' });
      expect(p.upcomingSections(p.get()).map((s) => [s.mine, s.items.map((i) => i.track.id).join('')])).toEqual([[true, 'zxy'], [false, 'bc']]);
      p.get().playList(list('mno'), 1, 'Otra');
      expect(p.ids()).toBe('mnzxyo');
      expect(p.get().current()?.id).toBe('n');
    });

    it('la lista que termina de llegar no borra lo que añadiste', async () => {
      const p = await open('ab');
      p.get().enqueue(list('x'));
      p.get().setUpcoming(list('bcd'));
      expect(p.ids()).toBe('axbcd');
    });

    it('adelantar una que ya venía la mueve en vez de decir que ya estaba', async () => {
      const p = await open('abcd');
      p.get().enqueue([p.get().queue[3]], 'next');
      expect(p.ids()).toBe('adbc');
    });

    it('saltar a otra de la lista no pierde lo que añadiste', async () => {
      const p = await open('abcd');
      p.get().enqueue(list('x'));
      p.get().jumpTo(3);
      expect(p.get().current()?.id).toBe('c');
      expect(p.ids()).toBe('abcxd');
      expect(p.next().why).toBe('mine');
    });

    it('barajar no mezcla lo que añadiste', async () => {
      const p = await open('abcdef');
      p.get().enqueue(list('xy'));
      p.get().toggleShuffle();
      expect(p.ids().slice(0, 3)).toBe('axy');
      p.get().toggleShuffle();
      expect(p.ids()).toBe('axybcdef');
    });

    it('lo que se anuncia como siguiente es lo que suena', async () => {
      const p = await open('ab');
      for (const repeat of ['off', 'all', 'one'] as const) {
        while (p.get().repeat !== repeat) p.get().cycleRepeat();
        for (const start of [0, 1]) {
          p.get().playList(list('ab'), start);
          await flush();
          const announced = p.next();
          stateListener!(heard(p.get().current()!.id));
          commandListener!('ended');
          await flush();
          if (announced.track) expect(p.get().current()?.id).toBe(announced.track.id);
          else expect(announced.why).toBe('radio');
        }
      }
    });

    it('la intención manda mientras el reproductor obedece, y lo que pasa fuera también cuenta', async () => {
      const p = await open('ab');
      stateListener!(heard('a'));
      p.get().toggle();
      expect(p.phase()).toBe('paused');
      stateListener!(heard('a'));
      expect(p.phase()).toBe('paused');
      stateListener!(heard('a', { status: 'paused' }));
      // Reanudada desde el propio vídeo o con el teclado.
      stateListener!(heard('a'));
      expect(p.phase()).toBe('playing');
      stateListener!(heard('a', { status: 'paused' }));
      expect(p.phase()).toBe('paused');
      p.get().toggle();
      expect(bridgeMock.player.play).toHaveBeenCalledTimes(1);
    });

    it('al recargar, la cola vuelve y se retoma lo que seguía sonando; lo que no se ve, se calla', async () => {
      const disk = new Map<string, string>();
      vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => disk.set(k, v), removeItem: (k: string) => disk.delete(k) });
      const p = await open('abc', 1);
      p.get().enqueue(list('x'));
      stateListener!(heard('b', { position: 42 }));
      await vi.advanceTimersByTimeAsync(500);

      const reload = async () => {
        bridgeMock.player.stop.mockClear();
        vi.resetModules();
        const { usePlayer } = await import('@/stores/player');
        const { phaseOf } = await import('@/lib/playback');
        usePlayer.getState().init();
        return { get: usePlayer.getState, phase: () => phaseOf(usePlayer.getState()) };
      };
      let q = await reload();
      expect(q.get().queue.map((t) => t.id).join('')).toBe('abxc');
      expect([q.get().current()?.id, q.get().mine, q.get().label, q.get().state.position]).toEqual(['b', ['x'], 'Lista', 42]);
      expect(q.phase()).toBe('idle');
      expect(bridgeMock.player.stop).not.toHaveBeenCalled();
      // El reproductor seguía con ella.
      stateListener!(heard('b', { position: 43 }));
      expect(q.phase()).toBe('playing');

      // Reabierta la app no suena nada: al pulsar, sigue donde iba.
      q = await reload();
      q.get().toggle();
      await flush();
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-b', expect.objectContaining({ start: 42, autoplay: true }));

      // Suena otra cosa que la que se ve.
      q = await reload();
      stateListener!(heard('z'));
      expect(bridgeMock.player.stop).toHaveBeenCalledTimes(1);
      disk.clear();
      await reload();
      expect(bridgeMock.player.stop).toHaveBeenCalledTimes(1);
    });

    it('pausar mientras se busca en YouTube Music la deja cargada sin sonar', async () => {
      const p = await open('a');
      let answer!: (t: Track[]) => void;
      bridgeMock.ytm.search.mockReturnValue(new Promise<Track[]>((r) => (answer = r)));
      p.get().playList([track('q', 'Quieta', 'Artista q')], 0);
      await flush();
      expect(p.phase()).toBe('finding');
      p.get().toggle();
      expect(p.phase()).toBe('paused');
      answer([{ id: 'yt:q', title: 'Quieta', artist: 'Artista q', videoId: 'vid-q', kind: 'song' }]);
      await flush(30);
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-q', expect.objectContaining({ autoplay: false }));
    });
  });

  describe('volver a Safari', () => {
    function webBrowser() {
      mockIsDesktop = false;
      bridgeMock.platform = 'web';
      const page: EventTarget & { title: string; visibilityState: 'visible' | 'hidden' } = Object.assign(new EventTarget(), { title: '', visibilityState: 'visible' as const });
      const browser = new EventTarget();
      const disk = new Map<string, string>();
      vi.stubGlobal('document', page);
      vi.stubGlobal('window', browser);
      vi.stubGlobal('localStorage', { getItem: (key: string) => disk.get(key) ?? null, setItem: (key: string, value: string) => disk.set(key, value), removeItem: (key: string) => disk.delete(key) });
      return {
        disk,
        hide() {
          page.visibilityState = 'hidden';
          page.dispatchEvent(new Event('visibilitychange'));
        },
        show() {
          page.visibilityState = 'visible';
          page.dispatchEvent(new Event('visibilitychange'));
          browser.dispatchEvent(new Event('pageshow'));
        },
        page,
      };
    }
    const seen = (status: PlayerState['status'], position: number, videoId = 'vid-a'): PlayerState => ({ videoId, status, position, duration: 100, volume: 80, muted: false, isAd: false });
    const songs = [track('a', 'Uno', 'A', 'vid-a'), track('b', 'Dos', 'B', 'vid-b')];

    it('guarda al ocultarse sin esperar al temporizador y respeta la pausa del navegador al volver', async () => {
      const browser = webBrowser();
      const { usePlayer, PLAYER_KEY } = await import('@/stores/player');
      const close = usePlayer.getState().init();
      usePlayer.getState().playList(songs);
      stateListener!(seen('playing', 3));
      browser.hide();
      expect(JSON.parse(browser.disk.get(PLAYER_KEY)!).at).toBe(3);
      stateListener!(seen('paused', 4));
      browser.show();
      expect(JSON.parse(browser.disk.get(PLAYER_KEY)!).at).toBe(4);
      expect(usePlayer.getState().wants).toBe(false);
      expect(bridgeMock.player.load).toHaveBeenCalledTimes(1);
      expect(bridgeMock.player.play).not.toHaveBeenCalled();
      close();
    });

    it('al terminar fuera de vista, deja la siguiente pendiente de un toque en el regreso', async () => {
      const browser = webBrowser();
      const { usePlayer, PLAYER_KEY } = await import('@/stores/player');
      const close = usePlayer.getState().init();
      usePlayer.getState().playList(songs);
      stateListener!(seen('playing', 80));
      browser.hide();
      stateListener!(seen('ended', 100));
      commandListener!('ended');
      expect(usePlayer.getState().index).toBe(0);
      expect(bridgeMock.player.load).toHaveBeenCalledTimes(1);
      expect(JSON.parse(browser.disk.get(PLAYER_KEY)!).finished).toBe(true);
      browser.show();
      await flush();
      expect(usePlayer.getState().index).toBe(1);
      expect(bridgeMock.player.load).toHaveBeenCalledTimes(2);
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-b', expect.objectContaining({ autoplay: false }));
      expect(bridgeMock.player.play).not.toHaveBeenCalled();
      stateListener!(seen('paused', 0, 'vid-b'));
      usePlayer.getState().toggle();
      expect(bridgeMock.player.play).toHaveBeenCalledTimes(1);
      close();
    });

    it('si el fin llega en la transición de vuelta, tampoco arranca la siguiente sola', async () => {
      const browser = webBrowser();
      const { usePlayer } = await import('@/stores/player');
      const close = usePlayer.getState().init();
      usePlayer.getState().playList(songs);
      stateListener!(seen('playing', 80));
      browser.hide();
      // El IframePlayer se entera del fin antes de que la tienda reciba
      // su evento de visibilidad.
      browser.page.visibilityState = 'visible';
      stateListener!(seen('ended', 100));
      commandListener!('ended');
      expect(bridgeMock.player.load).toHaveBeenCalledTimes(1);
      browser.show();
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-b', expect.objectContaining({ autoplay: false }));
      close();
    });

    it('si una búsqueda acaba con Safari dormido, la pista se prepara en pausa', async () => {
      const browser = webBrowser();
      const { usePlayer } = await import('@/stores/player');
      const close = usePlayer.getState().init();
      let answer!: (tracks: Track[]) => void;
      bridgeMock.ytm.search.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      usePlayer.getState().playList([track('a', 'Uno', 'A')]);
      await flush();
      browser.hide();
      answer(songs);
      await flush(30);
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-a', expect.objectContaining({ autoplay: false }));
      browser.show();
      expect(usePlayer.getState().wants).toBe(false);
      expect(bridgeMock.player.play).not.toHaveBeenCalled();
      close();
    });

    it('conserva el segundo de restauración mientras el iframe tarda en llegar', async () => {
      const browser = webBrowser();
      const { usePlayer, PLAYER_KEY } = await import('@/stores/player');
      browser.disk.set(PLAYER_KEY, JSON.stringify({ queue: songs, index: 0, mine: [], label: 'Lista', shuffle: false, repeat: 'off', at: 42 }));
      const close = usePlayer.getState().init();
      usePlayer.getState().toggle();
      expect(bridgeMock.player.load).toHaveBeenLastCalledWith('vid-a', expect.objectContaining({ start: 42 }));
      browser.hide();
      expect(JSON.parse(browser.disk.get(PLAYER_KEY)!).at).toBe(42);
      expect(usePlayer.getState().wants).toBe(false);
      close();
    });

    it('si Safari descargó la página tras el fin, restaura la siguiente sin reproducir', async () => {
      const browser = webBrowser();
      const { usePlayer, PLAYER_KEY } = await import('@/stores/player');
      browser.disk.set(PLAYER_KEY, JSON.stringify({ queue: songs, index: 0, mine: ['b'], label: 'Lista', shuffle: false, repeat: 'off', at: 100, finished: true }));
      const close = usePlayer.getState().init();
      expect(usePlayer.getState().current()?.id).toBe('b');
      expect(usePlayer.getState().mine).toEqual([]);
      expect(usePlayer.getState().wants).toBe(false);
      expect(bridgeMock.player.load).not.toHaveBeenCalled();
      close();
    });
  });

  it('clearUpcoming actualiza unshuffled para que al quitar el aleatorio no reaparezcan pistas borradas', async () => {
    const { usePlayer } = await import('@/stores/player');
    const list = [
      track('yt:1', 'Uno', 'A', '1'),
      track('yt:2', 'Dos', 'B', '2'),
      track('yt:3', 'Tres', 'C', '3'),
    ];
    usePlayer.getState().playList(list, 0);
    usePlayer.getState().toggleShuffle();
    usePlayer.getState().clearUpcoming();
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['yt:1']);
    usePlayer.getState().toggleShuffle();
    expect(usePlayer.getState().queue.map((t) => t.id)).toEqual(['yt:1']);
  });
  it('deja preparada en el reproductor la canción que sigue', async () => {
    const { usePlayer } = await import('@/stores/player');
    usePlayer.getState().playList([track('a', 'Bruma', 'Norte', 'vid-a'), track('b', 'Sal', 'Sur', 'vid-b')], 0);
    await flush();
    expect(bridgeMock.player.prepare).toHaveBeenCalledWith('vid-b');
  });

  it('si a la siguiente le falta el vídeo, lo busca y la prepara', async () => {
    const { usePlayer } = await import('@/stores/player');
    bridgeMock.ytm.search.mockResolvedValue([track('x', 'Sal', 'Sur', 'vid-found')]);
    usePlayer.getState().playList([track('a', 'Bruma', 'Norte', 'vid-a'), track('b', 'Sal', 'Sur')], 0);
    await flush(30);
    expect(bridgeMock.player.prepare).toHaveBeenCalledWith('vid-found');
  });

  it('en escritorio pre-resuelve hasta AHEAD=3 pistas cuando suena y no antes', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    const close = store.init();
    bridgeMock.ytm.search.mockImplementation(async (q: string) => [track(`yt:${q}`, q.split(' ')[1], q.split(' ')[0], `vid-${q.split(' ')[1]}`)]);
    const list = [
      track('a', 'Uno', 'A', 'vid-a'),
      track('b', 'Dos', 'B'),
      track('c', 'Tres', 'C'),
      track('d', 'Cuatro', 'D'),
      track('e', 'Cinco', 'E'),
    ];
    store.playList(list, 0);
    await flush(20);
    // Mientras está cargando solo prefetchNext busca N+1.
    expect(bridgeMock.ytm.search.mock.calls.map(([q]) => q)).toEqual(['B Dos']);

    // Al empezar a sonar se pre-resuelven N+2 y N+3 (no N+4).
    stateListener!({ videoId: 'vid-a', status: 'playing', position: 1, duration: 100, volume: 80, muted: false, isAd: false });
    await flush(40);
    expect(usePlayer.getState().queue.slice(1, 4).every((t) => Boolean(t.videoId))).toBe(true);
    expect(usePlayer.getState().queue[4].videoId).toBeUndefined();
    close();
  });

  it('limpia earlyEnd con timeout de seguridad si el iframe nunca envía ended', async () => {
    const { usePlayer } = await import('@/stores/player');
    const store = usePlayer.getState();
    const close = store.init();
    store.playList([track('a', 'Uno', 'A', 'vid-a'), track('b', 'Dos', 'B', 'vid-b'), track('c', 'Tres', 'C', 'vid-c')], 0);
    await flush();
    stateListener!({ videoId: 'vid-a', status: 'playing', position: 5, duration: 100, volume: 80, muted: false, isAd: false });
    store.jumpTo(1);
    await flush();
    commandListener!('ended');
    expect(usePlayer.getState().index).toBe(1);
    // Pasado el timeout de seguridad de 5 s, un ended suelto sin comando ya no avanza.
    await vi.advanceTimersByTimeAsync(5_000);
    stateListener!({ videoId: 'vid-b', status: 'ended', position: 0, duration: 100, volume: 80, muted: false, isAd: false });
    expect(usePlayer.getState().index).toBe(1);
    close();
  });
});

describe('IframePlayer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function setupDom() {
    const scripts: Array<{ src: string; onerror: (() => void) | null; remove: ReturnType<typeof vi.fn> }> = [];
    const hostRemove = vi.fn();
    const documentMock = {
      createElement: (tag: string) => {
        if (tag === 'script') {
          const s = { src: '', onerror: null as (() => void) | null, remove: vi.fn() };
          scripts.push(s);
          return s;
        }
        return { style: {}, appendChild: vi.fn(), remove: hostRemove };
      },
      head: { appendChild: vi.fn() },
      body: { appendChild: vi.fn() },
    };
    const windowMock: {
      YT?: { Player: new (el: unknown, opts: { events: { onReady: () => void; onError: (e: { data?: number }) => void; onAutoplayBlocked: () => void } }) => unknown };
      onYouTubeIframeAPIReady?: () => void;
    } = {};
    vi.stubGlobal('document', documentMock);
    vi.stubGlobal('window', windowMock);
    return { scripts, hostRemove, windowMock };
  }

  it('mapea códigos de error de YouTube (101/150 = inserción bloqueada)', async () => {
    const { iframeErrorMessage } = await import('@/platform/iframePlayer');
    expect(iframeErrorMessage(101)).toContain('inserción bloqueada');
    expect(iframeErrorMessage(150)).toContain('inserción bloqueada');
    expect(iframeErrorMessage(100)).toContain('no está disponible');
    expect(iframeErrorMessage(2)).toContain('no es válido');
    expect(iframeErrorMessage(5)).toContain('navegador');
    expect(iframeErrorMessage(153)).toContain('identificar');
    expect(iframeErrorMessage(999)).toContain('fuera de YouTube');
  });

  it('rechaza y limpia ante onerror al cargar la API y permite reintentar', async () => {
    const { scripts } = setupDom();
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    const states: PlayerState[] = [];
    player.onState((s) => states.push(s));

    const first = player.load('abc123');
    scripts[0].onerror?.();
    await expect(first).rejects.toThrow('No se pudo cargar');
    expect(scripts[0].remove).toHaveBeenCalledTimes(1);
    expect(states[states.length - 1]).toMatchObject({ status: 'error', error: expect.stringContaining('No se pudo cargar') });

    // Reintento: añade un nuevo script en vez de quedar atascado en una promesa rechazada.
    const second = player.load('abc123');
    expect(scripts).toHaveLength(2);
    scripts[1].onerror?.();
    await expect(second).rejects.toThrow();

    player.destroy();
  });

  it('rechaza por timeout si la API no responde y destroy() limpia el intervalo', async () => {
    vi.useFakeTimers();
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const { scripts, hostRemove } = setupDom();
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();

    const loading = player.load('xyz789');
    const expectation = expect(loading).rejects.toThrow('tardó demasiado');
    await vi.advanceTimersByTimeAsync(12_000);
    await expectation;
    expect(scripts[0].remove).toHaveBeenCalledTimes(1);

    player.destroy();
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    expect(hostRemove).toHaveBeenCalledTimes(1);
  });

  it('si aún espera al iframe, solo carga la petición más reciente y stop la invalida', async () => {
    const { windowMock } = setupDom();
    let onReady!: () => void;
    const load = vi.fn();
    windowMock.YT = { Player: class {
      constructor(_element: unknown, { events }: { events: { onReady: () => void } }) { onReady = events.onReady; }
      setVolume = vi.fn();
      unMute = vi.fn();
      loadVideoById = load;
      stopVideo = vi.fn();
    } };
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    const old = player.load('old');
    const latest = player.load('latest');
    await flush();
    onReady();
    await Promise.all([old, latest]);
    expect(load).toHaveBeenCalledExactlyOnceWith({ videoId: 'latest', startSeconds: undefined });
    const canceled = player.load('canceled');
    await player.stop();
    await canceled;
    expect(load).toHaveBeenCalledTimes(1);
    player.destroy();
  });

  it('reintenta si la API existe pero su iframe no envía onReady', async () => {
    vi.useFakeTimers();
    const { windowMock } = setupDom();
    const destroy = vi.fn();
    let created = 0;
    windowMock.YT = { Player: class {
      constructor() { created++; }
      destroy = destroy;
    } };
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    const first = expect(player.load('first')).rejects.toThrow('tardó demasiado');
    await vi.advanceTimersByTimeAsync(12_000);
    await first;
    expect(destroy).toHaveBeenCalledTimes(1);
    const second = expect(player.load('second')).rejects.toThrow('tardó demasiado');
    await vi.advanceTimersByTimeAsync(12_000);
    await second;
    expect(created).toBe(2);
    player.destroy();
  });

  it('si se pausa mientras llega el iframe, se deja la pista preparada sin arrancar', async () => {
    const { windowMock } = setupDom();
    let onReady!: () => void;
    const load = vi.fn();
    const cue = vi.fn();
    windowMock.YT = { Player: class {
      constructor(_element: unknown, { events }: { events: { onReady: () => void } }) { onReady = events.onReady; }
      setVolume = vi.fn();
      unMute = vi.fn();
      loadVideoById = load;
      cueVideoById = cue;
      pauseVideo = vi.fn();
    } };
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    const loading = player.load('video');
    const pausing = player.pause();
    await flush();
    onReady();
    await Promise.all([loading, pausing]);
    expect(load).not.toHaveBeenCalled();
    expect(cue).toHaveBeenCalledExactlyOnceWith({ videoId: 'video', startSeconds: undefined });
    player.destroy();
  });

  it('la pausa inicial durante una carga no equivale a bloqueo hasta que YouTube lo confirma', async () => {
    vi.useFakeTimers();
    const { windowMock } = setupDom();
    let onReady!: () => void;
    let onAutoplayBlocked!: () => void;
    windowMock.YT = { Player: class {
      constructor(_element: unknown, { events }: { events: { onReady: () => void; onAutoplayBlocked: () => void } }) {
        onReady = events.onReady;
        onAutoplayBlocked = events.onAutoplayBlocked;
      }
      setVolume = vi.fn();
      unMute = vi.fn();
      loadVideoById = vi.fn();
      getPlayerState = () => 5;
      getCurrentTime = () => 0;
      getDuration = () => 100;
    } };
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    const states: PlayerState[] = [];
    player.onState((s) => states.push(s));
    const loading = player.load('video');
    await flush();
    onReady();
    await loading;
    await vi.advanceTimersByTimeAsync(500);
    expect(states.at(-1)?.status).toBe('loading');
    onAutoplayBlocked();
    expect(states.at(-1)?.status).toBe('paused');
    player.destroy();
  });
});

describe('IframePlayer sin vídeo cargado', () => {
  it('ajustar volumen o silencio al arrancar no descarga la API de YouTube', async () => {
    vi.resetModules();
    const appended = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ style: {}, appendChild: vi.fn(), remove: vi.fn() }), head: { appendChild: appended }, body: { appendChild: vi.fn() } });
    vi.stubGlobal('window', {});
    const { IframePlayer } = await import('@/platform/iframePlayer');
    const player = new IframePlayer();
    await player.setVolume(30);
    await player.setMuted(true);
    await player.pause();
    expect(appended).not.toHaveBeenCalled();
    player.destroy();
    vi.unstubAllGlobals();
  });
});
