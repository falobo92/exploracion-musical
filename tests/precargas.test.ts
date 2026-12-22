import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import type { ExploreNote } from '@/lib/exploreRun';

// Caché en memoria y exploración simulada: nada de red ni de IA.
const cache = new Map<string, { v: unknown; at: number }>();
vi.mock('@/lib/cache', () => ({
  cacheGet: vi.fn(async (key: string) => cache.get(key) ?? null),
  cacheSet: vi.fn(async (key: string, v: unknown) => void cache.set(key, { v, at: 1 })),
}));
vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));
vi.mock('@/hooks/useAtlas', () => ({ listeningInput: () => ({}) }));
vi.mock('@/lib/listening', () => ({
  knownMusic: () => ({ ids: new Set<string>(), artists: new Set<string>(), names: [] }),
  countryListening: () => [],
  nextDestinations: () => ['CL', 'AR', 'PE'],
}));
const playerBridge = vi.hoisted(() => ({ load: vi.fn(async () => undefined), prepare: vi.fn(async () => undefined) }));
vi.mock('@/platform/bridge', () => ({ bridge: { player: playerBridge }, errorMessage: (e: Error) => e.message }));
vi.mock('@/lib/exploreRun', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/exploreRun')>()),
  runExploration: vi.fn(),
}));

const { useExplore, snapCount, COUNT_CHOICES, RUN_SOON_MS } = await import('@/stores/explore');
const { runExploration } = await import('@/lib/exploreRun');
const { cacheSet } = await import('@/lib/cache');
const { knowledgeStats, resetKnowledgeForTests } = await import('@/lib/knowledge');
const { listenTo } = await import('@/lib/go');
const { useUi } = await import('@/stores/ui');
const { usePlayer } = await import('@/stores/player');

const track = (n: number) => ({ id: `t${n}`, title: `Tema ${n}`, artist: `Artista ${n}`, origin: 'ytmusic' }) as never;
const note = { title: 'Nota', interpretation: '', chips: [], story: '', storyStatus: 'none', method: '', countries: [] } as never;
const answer = () => ({ tracks: [track(1)], note });
/** Una exploración que no termina hasta que se cancela, para ver su señal. */
const pending = () =>
  vi.mocked(runExploration).mockImplementation((_c, hooks) => new Promise((_resolve, reject) => {
    hooks?.signal?.addEventListener('abort', () => reject(new Error('cancelado')), { once: true });
  }));
// La lectura de lo guardado (búsqueda y canciones comprobadas) encadena varias promesas antes de explorar.
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  cache.clear();
  resetKnowledgeForTests();
  vi.mocked(runExploration).mockReset().mockResolvedValue(answer());
  vi.mocked(cacheSet).mockClear();
  useExplore.setState({ criteria: { ...EMPTY_CRITERIA, text: 'rock chileno' }, results: [], note: null, status: 'idle', recent: [], variant: 0 });
});
afterEach(() => {
  useExplore.getState().cancel();
  vi.useRealTimers();
});

describe('navegación del atlas', () => {
  it('abrir una lista guardada desde el inicio muestra los resultados de inmediato', () => {
    useUi.getState().setPane('places');
    useExplore.getState().showTracks([track(1)], 'Noches');
    expect(useUi.getState().pane).toBe('results');
    expect(useExplore.getState().note?.title).toBe('Noches');
  });

  it('detener antes del primer resultado devuelve el buscador al inicio', async () => {
    pending();
    const running = useExplore.getState().run();
    await flush();
    expect(useUi.getState().pane).toBe('results');
    useExplore.getState().cancel();
    await running;
    expect(useUi.getState().pane).toBe('places');
    expect(useExplore.getState().status).toBe('idle');
  });
});

describe('escucha progresiva del atlas', () => {
  const song = (id: string, checked = true): Track => ({
    id, videoId: `vid-${id}`, kind: 'song', title: id, artist: id,
    countryCode: 'CL', ...(checked ? { countrySource: 'musicbrainz', views: 100 } : { countryUnchecked: true }),
  });
  const context: ExploreNote = { title: 'Nota', interpretation: '', chips: [], story: '', storyStatus: 'none', method: '', countries: ['CL'], strictCountries: ['CL'] };
  function pendingResults() {
    let hooks!: NonNullable<Parameters<typeof runExploration>[1]>;
    let finish!: (result: Awaited<ReturnType<typeof runExploration>>) => void;
    vi.mocked(runExploration).mockImplementation((_criteria, callbacks) => {
      hooks = callbacks!;
      return new Promise((resolve, reject) => {
        finish = resolve;
        hooks.signal?.addEventListener('abort', () => reject(new Error('cancelado')), { once: true });
      });
    });
    return {
      partial: (tracks: Track[]) => { hooks.onNote?.(context); hooks.onPartial?.(tracks); },
      done: (tracks: Track[]) => finish({ tracks, note: context }),
    };
  }
  const queue = () => usePlayer.getState().queue.map((t) => t.id);

  beforeEach(() => {
    playerBridge.load.mockClear();
    usePlayer.setState(usePlayer.getInitialState());
    vi.stubGlobal('document', { title: '' });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('detener con menos de cuatro canciones nunca inicia el audio', async () => {
    const answer = pendingResults();
    const listen = listenTo('CL');
    await flush();
    answer.partial([song('a'), song('b')]);
    useExplore.getState().cancel();
    await listen;
    expect(useExplore.getState().results).toHaveLength(2);
    expect(playerBridge.load).not.toHaveBeenCalled();
    expect(queue()).toEqual([]);
  });

  it('una lista abierta durante la espera no hereda la orden de escucha anterior', async () => {
    const answer = pendingResults();
    const listen = listenTo('CL');
    await flush();
    answer.partial([song('a')]);
    useExplore.getState().showTracks(['x', 'y', 'z', 'w'].map((id) => song(id)), 'Otra lista');
    await listen;
    expect(playerBridge.load).not.toHaveBeenCalled();
    expect(queue()).toEqual([]);
  });

  it('empieza por las comprobadas, crece en orden y conserva lo que encolaste', async () => {
    const answer = pendingResults();
    const listen = listenTo('CL');
    await flush();
    const first = [song('x', false), song('a'), song('b'), song('c')];
    answer.partial(first);
    expect(queue()).toEqual(['a', 'b', 'c', 'x']);
    expect(playerBridge.load).toHaveBeenCalledTimes(1);
    usePlayer.getState().enqueue([song('manual')]);
    const all = [song('d'), ...first, song('e')];
    answer.partial(all);
    expect(queue()).toEqual(['a', 'manual', 'd', 'b', 'c', 'e', 'x']);
    answer.done(all);
    await listen;
    expect(queue()).toEqual(['a', 'manual', 'd', 'b', 'c', 'e', 'x']);
    expect(playerBridge.load).toHaveBeenCalledTimes(1);
  });

  it('elegir de nuevo la misma canción durante la espera protege la nueva lista', async () => {
    const answer = pendingResults();
    usePlayer.getState().playList([song('old')]);
    const listen = listenTo('CL');
    await flush();
    usePlayer.getState().playList([song('old'), song('manual')]);
    const all = ['a', 'b', 'c', 'd'].map((id) => song(id));
    answer.partial(all);
    answer.done(all);
    await listen;
    expect(queue()).toEqual(['old', 'manual']);
    expect(playerBridge.load).toHaveBeenCalledTimes(2);
  });

  it('vaciar lo que viene durante la búsqueda no vuelve a llenar la cola', async () => {
    const answer = pendingResults();
    const listen = listenTo('CL');
    await flush();
    const first = ['a', 'b', 'c', 'd'].map((id) => song(id));
    answer.partial(first);
    usePlayer.getState().clearUpcoming();
    answer.done([...first, song('e')]);
    await listen;
    expect(queue()).toEqual(['a']);
  });

  it('una búsqueda terminada con menos de cuatro canciones sí inicia el audio', async () => {
    const answer = pendingResults();
    const listen = listenTo('CL');
    await flush();
    answer.done([song('a'), song('b')]);
    await listen;
    expect(queue()).toEqual(['a', 'b']);
    expect(playerBridge.load).toHaveBeenCalledTimes(1);
  });
});

describe('precargas: pasar el puntero solo lee la caché', () => {
  it('sin nada guardado no lanza ninguna exploración', async () => {
    useExplore.getState().prefetch({ text: 'jazz etíope' });
    useExplore.getState().prepareNew();
    await flush();
    expect(runExploration).not.toHaveBeenCalled();
  });

  it('con la exploración guardada, la búsqueda siguiente sale de ahí sin recalcular', async () => {
    const criteria = { ...useExplore.getState().criteria, text: 'jazz etíope' };
    await useExplore.getState().run(criteria); // guarda en la caché
    expect(runExploration).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(runExploration).mockClear();
    useExplore.getState().prefetch({ text: 'jazz etíope' });
    await flush();
    await useExplore.getState().run({ text: 'jazz etíope' });
    expect(runExploration).not.toHaveBeenCalled();
    expect(useExplore.getState().results).toHaveLength(1);
  });

  it('«Nuevo para mí» explora una vez y no deja otra preparada después', async () => {
    await useExplore.getState().discoverNew();
    await flush();
    expect(runExploration).toHaveBeenCalledTimes(1);
  });
});

describe('precargas: lo que corre en segundo plano se cancela', () => {
  it('prefetch con run lleva señal y otra búsqueda la cancela sin guardar nada', async () => {
    pending();
    useExplore.getState().prefetch({ text: 'cumbia psicodélica' }, { run: true });
    await flush();
    expect(runExploration).toHaveBeenCalledTimes(1);
    const signal = vi.mocked(runExploration).mock.calls[0][1]!.signal!;
    expect(signal.aborted).toBe(false);

    vi.mocked(runExploration).mockResolvedValue(answer());
    await useExplore.getState().run({ text: 'funk turco' });
    expect(signal.aborted).toBe(true);
    await flush();
    expect((await knowledgeStats()).searches).toBe(1); // solo la de «funk turco»
  });

  it('cancelar también detiene lo preparado', async () => {
    pending();
    useExplore.getState().prefetch({ text: 'rap japonés' }, { run: true });
    await flush();
    const signal = vi.mocked(runExploration).mock.calls[0][1]!.signal!;
    useExplore.getState().cancel();
    expect(signal.aborted).toBe(true);
  });

  it('la misma búsqueda aprovecha lo que ya se estaba preparando', async () => {
    let finish!: (v: ReturnType<typeof answer>) => void;
    vi.mocked(runExploration).mockImplementation(() => new Promise((r) => (finish = r)));
    useExplore.getState().prefetch({ text: 'funk turco' }, { run: true });
    await flush();
    const started = useExplore.getState().run({ text: 'funk turco' });
    await flush();
    finish(answer());
    await started;
    expect(runExploration).toHaveBeenCalledTimes(1);
    expect(useExplore.getState().results).toHaveLength(1);
  });
});

describe('selector de cantidad', () => {
  it('ofrece 10/20/30/50 y ajusta valores guardados de otra versión', () => {
    expect([...COUNT_CHOICES]).toEqual([10, 20, 30, 50]);
    expect(EMPTY_CRITERIA.count).toBe(20);
    expect(snapCount(undefined)).toBe(20);
    expect(snapCount(0)).toBe(20);
    expect(snapCount(24)).toBe(20);
    expect(snapCount(40)).toBe(30);
    expect(snapCount(60)).toBe(50);
    expect(snapCount(10)).toBe(10);
  });

  it('la cantidad viaja en los criterios', async () => {
    useExplore.getState().setCriteria({ count: 50 });
    await useExplore.getState().run();
    expect(vi.mocked(runExploration).mock.calls[0][0].count).toBe(50);
  });
});

describe('runSoon: una sola búsqueda por ráfaga de cambios', () => {
  it('agrupa cambios seguidos y usa los filtros finales', async () => {
    const store = useExplore.getState();
    store.setCriteria({ decade: '1970' });
    store.runSoon();
    await vi.advanceTimersByTimeAsync(RUN_SOON_MS - 100);
    store.setCriteria({ decade: '1980', count: 30 });
    store.runSoon();
    await vi.advanceTimersByTimeAsync(RUN_SOON_MS - 100);
    expect(runExploration).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(runExploration).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runExploration).mock.calls[0][0]).toMatchObject({ decade: '1980', count: 30 });
  });

  it('cancelar o buscar antes evita la búsqueda pendiente', async () => {
    useExplore.getState().runSoon();
    useExplore.getState().cancel();
    await vi.advanceTimersByTimeAsync(RUN_SOON_MS * 2);
    expect(runExploration).not.toHaveBeenCalled();

    useExplore.getState().runSoon();
    await useExplore.getState().run();
    await vi.advanceTimersByTimeAsync(RUN_SOON_MS * 2);
    expect(runExploration).toHaveBeenCalledTimes(1);
  });
});
