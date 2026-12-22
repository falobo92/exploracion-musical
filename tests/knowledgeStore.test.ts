import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import { EMPTY_CRITERIA } from '@/lib/discovery';

// Exploración simulada y base de conocimiento en memoria: nada de red ni de IA.
vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));
vi.mock('@/hooks/useAtlas', () => ({ listeningInput: () => ({}) }));
vi.mock('@/lib/listening', () => ({
  knownMusic: () => ({ ids: new Set<string>(), artists: new Set<string>(), names: [] }),
  countryListening: () => [],
  nextDestinations: () => ['CL'],
}));
vi.mock('@/platform/bridge', () => ({
  bridge: { knowledge: { summary: vi.fn(async () => ({ title: 'Rock de Chile', extract: 'El rock chileno…', url: 'https://es.wikipedia.org/wiki/Rock_de_Chile' })) } },
  errorMessage: (e: Error) => e.message,
}));
vi.mock('@/lib/exploreRun', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/exploreRun')>()),
  runExploration: vi.fn(),
}));

const { useExplore, shownQuery } = await import('@/stores/explore');
const { runExploration } = await import('@/lib/exploreRun');
const knowledge = await import('@/lib/knowledge');
const { canonicalQuery } = await import('@/lib/searchQuery');
const { interpret } = await import('@/lib/interpret');

const track = (n: number, extra: Partial<Track> = {}): Track => ({
  id: `yt:v${n}`,
  videoId: `v${n}`,
  title: `Tema ${n}`,
  artist: `Banda ${n}`,
  kind: 'song',
  countryCode: 'CL',
  countrySource: 'musicbrainz',
  genreSource: 'wikipedia',
  year: '1986',
  views: 12_000,
  ...extra,
});
const tracks = (count: number, extra: Partial<Track> = {}) => Array.from({ length: count }, (_, i) => track(i + 1, extra));
const note = {
  title: 'Rock chileno', interpretation: '', chips: [], story: 'Historia del rock chileno.\n\nPara empezar, escucha «Tema 1» de Banda 1.',
  storyStatus: 'done' as const, method: '', countries: ['CL'], strictCountries: ['CL'], strictGenres: ['rock'],
};
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

beforeEach(() => {
  knowledge.resetKnowledgeForTests();
  vi.mocked(runExploration).mockReset().mockResolvedValue({ tracks: tracks(20), note });
  useExplore.setState({ criteria: { ...EMPTY_CRITERIA, popularity: 'hidden', count: 20 }, results: [], note: null, status: 'idle', recent: [], variant: 0 });
});
afterEach(() => useExplore.getState().cancel());

describe('búsquedas guardadas con su consulta canónica', () => {
  it('otra forma de escribir lo mismo sale de lo guardado, sin volver a buscar', async () => {
    await useExplore.getState().run({ text: 'rock chileno' });
    await flush();
    expect(runExploration).toHaveBeenCalledTimes(1);

    await useExplore.getState().run({ text: 'Rock de Chile' });
    expect(runExploration).toHaveBeenCalledTimes(1);
    expect(useExplore.getState().results).toHaveLength(20);
    expect(useExplore.getState().note?.cachedAt).toBeTypeOf('number');
    // El título sigue lo que se escribió ahora.
    expect(useExplore.getState().note?.title).toBe('Rock de Chile');
  });

  it('pedir menos canciones recorta lo guardado; pedir más vuelve a buscar', async () => {
    await useExplore.getState().run({ text: 'rock chileno' });
    await flush();
    await useExplore.getState().run({ text: 'rock chileno', count: 10 });
    expect(runExploration).toHaveBeenCalledTimes(1);
    expect(useExplore.getState().results).toHaveLength(10);

    vi.mocked(runExploration).mockResolvedValueOnce({ tracks: tracks(30), note });
    await useExplore.getState().run({ text: 'rock chileno', count: 30 });
    expect(runExploration).toHaveBeenCalledTimes(2);
  });

  it('«Actualizar» y «Otra selección» siempre buscan de nuevo', async () => {
    await useExplore.getState().run({ text: 'rock chileno' });
    await flush();
    await useExplore.getState().run(undefined, { fresh: true });
    await useExplore.getState().again();
    expect(runExploration).toHaveBeenCalledTimes(3);
  });

  it('expone la consulta de lo que se muestra (para exportar)', async () => {
    await useExplore.getState().run({ text: 'rock chileno' });
    expect(shownQuery()).toEqual(canonicalQuery({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'rock chileno' }, interpret('rock chileno')));
  });
});

describe('escena armada con canciones comprobadas', () => {
  it('otra popularidad de la misma escena sale de lo comprobado, sin IA ni catálogos', async () => {
    await useExplore.getState().run({ text: 'rock chileno', popularity: 'hidden' });
    await flush();
    expect((await knowledge.knowledgeStats()).tracks).toBe(20);

    await useExplore.getState().run({ text: 'rock chileno', popularity: 'any', count: 10 });
    await flush();
    expect(runExploration).toHaveBeenCalledTimes(1);
    const state = useExplore.getState();
    expect(state.results).toHaveLength(10);
    expect(state.note?.knowledge).toBe(true);
    expect(state.note?.method).toContain('ya comprobadas');
    // La descripción de la escena se reutiliza, con ejemplos de esta selección.
    expect(state.note?.story).toContain('Historia del rock chileno.');
    expect(state.note?.story).not.toContain('«Tema 1» de Banda 1.\n');
  });

  it('si la frase pide algo que la base no comprueba (sin guitarras), busca en vivo', async () => {
    await useExplore.getState().run({ text: 'rock chileno' });
    await flush();
    await useExplore.getState().run({ text: 'rock chileno sin guitarras', popularity: 'any', count: 10 });
    expect(runExploration).toHaveBeenCalledTimes(2);
  });

  it('lo que no tiene el país comprobado no entra en la base', async () => {
    vi.mocked(runExploration).mockResolvedValueOnce({ tracks: tracks(20, { countryUnchecked: true }), note });
    await useExplore.getState().run({ text: 'rock chileno' });
    await flush();
    expect((await knowledge.knowledgeStats()).tracks).toBe(0);
  });
});

describe('certeza que llega después', () => {
  it('cuando la verificación de fondo comprueba lo pendiente, la búsqueda pasa de una hora a un mes', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(runExploration).mockResolvedValueOnce({ tracks: [track(1, { countryUnchecked: true, countryCode: undefined, countrySource: undefined })], note: { ...note, strictGenres: undefined } });
      await useExplore.getState().run({ text: 'rock chileno', count: 1 });
      await flush();
      const query = canonicalQuery({ ...EMPTY_CRITERIA, popularity: 'hidden', text: 'rock chileno' }, interpret('rock chileno'));
      const later = () => knowledge.findSearch(query, { count: 1, aiActive: false, now: Date.now() + 2 * 3600_000 });
      expect(await later()).toBeNull();

      useExplore.getState().applyLateFilter({ 'yt:v1': { countryCode: 'CL', countrySource: 'musicbrainz', about: 'Banda de Santiago' } });
      await vi.advanceTimersByTimeAsync(2500);
      await flush();
      expect(await later()).not.toBeNull();
      expect((await knowledge.knowledgeStats()).tracks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
