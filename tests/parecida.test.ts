import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { Track } from '@shared/types';

vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));
vi.mock('@/platform/bridge', async () => {
  const ytm = { radio: vi.fn(async () => []), search: vi.fn(async () => []), artistSongs: vi.fn(async () => []) };
  return { bridge: { ytm }, isDesktop: true, hasAccounts: true, errorMessage: (e: Error) => e.message };
});
vi.mock('@/lib/exploreRun', async (actual) => ({ ...(await actual<typeof import('@/lib/exploreRun')>()), runExploration: vi.fn(async () => ({ tracks: [], note: { title: '', interpretation: '', chips: [], story: '', storyStatus: 'none', method: '', countries: [] } })) }));

const { pickSeeds, similarTo } = await import('@/lib/similar');
const { useExplore } = await import('@/stores/explore');
const { bridge } = await import('@/platform/bridge');
const { runExploration } = await import('@/lib/exploreRun');
const { EMPTY_CRITERIA } = await import('@/lib/discovery');

const song = (artist: string, title: string, extra: Partial<Track> = {}): Track => ({ id: `yt:${artist}-${title}`, videoId: `${artist}-${title}`, artist, title, kind: 'song', durationSec: 200, ...extra });
const base = [song('Ana', 'Uno'), song('Ana', 'Dos'), song('Beto', 'Tres'), song('Caro, Dani', 'Cuatro')];
const related = (id: string, name: string, monthly: number) => ({ id, name, audience: { count: monthly, kind: 'monthly' as const } });

describe('lista parecida', () => {
  it('parte de una canción por artista', () => {
    expect(pickSeeds(base, () => 0.5).map((t) => t.artist).sort()).toEqual(['Ana', 'Beto', 'Caro, Dani']);
  });

  it('no repite artistas (ni invitados) ni canciones, y prefiere lo que va bien con varias', async () => {
    const radio = vi.fn(async (id: string) => [
      song('Ana', 'Otra'), song('Dani', 'Sola'), song('Eva', 'Uno'), song('Fito', 'Común'), song(`Solo ${id}`, 'Propia'), song('Fito', 'Segunda'),
    ]);
    const { tracks } = await similarTo({ bridge: { ytm: { radio } } as unknown as AtlasBridge, base, count: 4, popularity: 'any', random: () => 0.4 });
    expect(radio).toHaveBeenCalledTimes(3);
    expect(tracks[0].artist).toBe('Fito');
    expect(tracks).toHaveLength(4);
    expect(new Set(tracks.map((t) => t.artist)).size).toBe(4);
    for (const t of tracks) expect(['Ana', 'Beto', 'Caro', 'Dani', 'Eva']).not.toContain(t.artist);
  });

  it('con «Desconocida» solo entran artistas con poco público; sin dato, tampoco', async () => {
    const artistPage = vi.fn(async (name: string) => ({ id: name, name, songs: [], releases: [], related: [related('p', 'Pequeña', 3_000), related('g', 'Gigante', 5_000_000), { id: 's', name: 'Sin Dato' }, related('a', 'Ana', 10)] }));
    const artistSongs = vi.fn(async (name: string) => [song(name, 'Tema')]);
    const { tracks } = await similarTo({ bridge: { ytm: { artistPage, artistSongs } } as unknown as AtlasBridge, base, count: 5, popularity: 'hidden', random: () => 0 });
    expect(tracks.map((t) => t.artist)).toEqual(['Pequeña']);
    expect(artistSongs).toHaveBeenCalledTimes(1);
  });
});

describe('la lista abierta y el historial', () => {
  it('una lista abierta no hereda los filtros anteriores y «otra vez» parte de ella', async () => {
    useExplore.setState({ criteria: { ...EMPTY_CRITERIA, text: 'rock chileno', popularity: 'hidden' } });
    useExplore.getState().showTracks(base, '2026 Recap');
    expect(useExplore.getState()).toMatchObject({ note: { list: true }, criteria: { text: '', popularity: 'any' }, base: { title: '2026 Recap' } });

    vi.mocked(bridge.ytm.radio).mockResolvedValue([song('Fito', 'Nueva')]);
    await useExplore.getState().again();
    expect(runExploration).not.toHaveBeenCalled();
    expect(useExplore.getState()).toMatchObject({ status: 'done', note: { similarTo: '2026 Recap' } });
    expect(useExplore.getState().results.map((t) => t.artist)).toEqual(['Fito']);

    // La popularidad elegida es de esa lista: con otra se vuelve a «Cualquiera».
    useExplore.setState({ criteria: { ...useExplore.getState().criteria, popularity: 'hidden' } });
    vi.mocked(bridge.ytm.radio).mockResolvedValue([song('Fito', 'Nueva')]);
    await useExplore.getState().similar(base, 'Mi cola');
    expect(useExplore.getState().criteria.popularity).toBe('any');

    // Otra más: tampoco repite lo que acaba de salir.
    vi.mocked(bridge.ytm.radio).mockResolvedValue([song('Fito', 'Nueva'), song('Gala', 'Distinta')]);
    await useExplore.getState().again();
    expect(useExplore.getState().results.map((t) => t.artist)).toEqual(['Gala']);
  });

  it('guarda también las búsquedas del mapa, sin duplicarlas, y se pueden quitar y devolver', async () => {
    useExplore.setState({ searches: [], recent: [] });
    await useExplore.getState().run({ ...EMPTY_CRITERIA, countryCode: 'PE' });
    await useExplore.getState().run({ ...EMPTY_CRITERIA, text: 'huayno' });
    await useExplore.getState().run({ ...EMPTY_CRITERIA, countryCode: 'PE' });
    const { searches } = useExplore.getState();
    expect(searches.map((s) => [s.title, s.uses])).toEqual([['Perú', 2], ['huayno', 1]]);
    useExplore.getState().forgetSearch(searches[0].key);
    expect(useExplore.getState().searches).toHaveLength(1);
    useExplore.getState().restoreSearch(searches[0]);
    expect(useExplore.getState().searches.map((s) => s.title)).toEqual(['Perú', 'huayno']);
  });
});
