import { describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

vi.mock('@/lib/enrich', () => ({ locateArtists: vi.fn(), measureAudience: vi.fn() }));
vi.mock('@/hooks/useAtlas', () => ({ listeningInput: () => ({}) }));
vi.mock('@/platform/bridge', () => ({ bridge: {}, errorMessage: String }));
const { mergeLeftOut, MOST_LEFT_OUT } = await import('@/lib/leftOut');
const { byTrust, trackTrust } = await import('@/lib/trust');
const { useExplore } = await import('@/stores/explore');

const song = (n: number, extra: Partial<Track> = {}): Track => ({ id: `yt:${n}`, videoId: `v${n}`, artist: `Artista ${n}`, title: `Tema ${n}`, ...extra });
const note = { title: 'Cueca', interpretation: '', chips: [], story: '', storyStatus: 'none' as const, method: '', countries: [], strictCountries: ['CL'] };

describe('lo que queda fuera de una búsqueda', () => {
  it('primero lo que se alcanzó a ver, con su motivo, sin repetir ni nombrar lo que está', () => {
    const rows = mergeLeftOut([song(1)], [song(1), song(3)], [{ track: song(2), why: 'genre' }, { track: song(3), why: 'country' }, { track: { ...song(3), id: 'yt:otra' }, why: 'country' }]);
    expect(rows.map((r) => [r.track.id, r.why])).toEqual([['yt:3', 'country'], ['yt:2', 'genre']]);
    expect(mergeLeftOut([], Array.from({ length: 90 }, (_, i) => song(i)))).toHaveLength(MOST_LEFT_OUT);
  });

  it('una canción descartada al comprobar su ficha sigue a mano; si se agrega, ya no se quita', () => {
    const peru = { countryCode: 'PE', countrySource: 'wikidata' as const };
    useExplore.setState({ results: [song(1), song(2)], note, status: 'done' });
    useExplore.getState().applyLateFilter({ 'yt:2': peru });
    expect(useExplore.getState().results.map((t) => t.id)).toEqual(['yt:1']);
    expect(useExplore.getState().note?.leftOut).toMatchObject([{ track: { id: 'yt:2', countryCode: 'PE' }, why: 'country' }]);

    useExplore.getState().keep('yt:2');
    expect(useExplore.getState().note?.leftOut).toEqual([]);
    useExplore.getState().applyLateFilter({ 'yt:2': peru });
    const { results } = useExplore.getState();
    expect(results.map((t) => t.id)).toEqual(['yt:1', 'yt:2']);
    // No se presenta como comprobada.
    const asked = { strictCountries: ['CL'] };
    expect(trackTrust(results[1], asked).level).toBe('yours');
    expect(byTrust(results, asked).map((g) => [g.title, g.items])).toEqual([['Por confirmar', [0]], ['Agregadas por ti', [1]]]);

    useExplore.getState().keep('yt:2', false);
    expect(useExplore.getState().results.map((t) => t.id)).toEqual(['yt:1']);
    expect(useExplore.getState().note?.leftOut?.[0].track.kept).toBeUndefined();
  });
});

describe('una canción sin comprobar entra solo cuando aparece la prueba', () => {
  const waitingRoom = (track: Track) => useExplore.setState({ results: [song(1, { countryCode: 'CL', countrySource: 'wikidata' })], note: { ...note, leftOut: [{ track, why: 'unsure' as const }] }, status: 'done' });
  it('con una fuente que confirma el país, pasa a la lista con su evidencia', () => {
    waitingRoom(song(7, { countryHint: 'CL', origin: 'ai' }));
    useExplore.getState().applyLateFilter({ 'yt:7': { countryCode: 'CL', countrySource: 'wikidata' } });
    const { results, note: after } = useExplore.getState();
    expect(results.map((t) => t.id)).toEqual(['yt:1', 'yt:7']);
    expect(results[1].evidence).toMatchObject({ status: 'verified', auto: true });
    expect(after?.leftOut).toEqual([]);
  });
  it('si la fuente dice otro país, sigue fuera y con el motivo corregido', () => {
    waitingRoom(song(7, { countryHint: 'CL', origin: 'ai' }));
    useExplore.getState().applyLateFilter({ 'yt:7': { countryCode: 'PE', countrySource: 'wikidata' } });
    expect(useExplore.getState().results.map((t) => t.id)).toEqual(['yt:1']);
    expect(useExplore.getState().note?.leftOut).toMatchObject([{ track: { id: 'yt:7' }, why: 'country' }]);
  });
});
