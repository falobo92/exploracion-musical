import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { ArtistIdentity, Track } from '@shared/types';
import { citiesAround, citiesOf, cityKey, findCity, loadCities } from '@/components/globe/cities';
import { placeLabels } from '@/components/globe/labels';
import { spotSize } from '@/components/globe/paint';
import { placesOf, tracksIn, type CityOf } from '@/hooks/useSpots';
import { loadCatalog } from '@/lib/catalog';
import { pickArtists, songsOf, withArtist } from '@/lib/cityMusic';
import { axesOf, type Camera } from '@/lib/globe';
import { goAhead, goBack, startTrail, useTrail } from '@/lib/trail';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

const { ytm } = vi.hoisted(() => {
  const ytm = {} as { artistSongs: AtlasBridge['ytm']['artistSongs'] };
  return { ytm };
});
vi.mock('@/platform/bridge', () => ({ bridge: { ytm, player: {} }, isDesktop: true, hasAccounts: true, errorMessage: String }));

const track = (id: string, countryCode?: string, city?: string): Track => ({ id, title: id, artist: `Artista ${id}`, countryCode, city });
const cityOf: CityOf = (t) => findCity(t.city, t.countryCode);

beforeAll(() => loadCities());

describe('las ciudades del catálogo', () => {
  it('se encuentran por su nombre original o en español, y solo en su país', () => {
    expect(findCity('Lima', 'PE')).toMatchObject({ name: 'Lima', code: 'PE' });
    expect(findCity('Londres', 'GB')).toBe(findCity('London', 'GB'));
    expect(findCity('Lima', 'JP')).toBeUndefined();
    expect(findCity(undefined, 'PE')).toBeUndefined();
    expect(citiesOf('PE', 3)[0].name).toBe('Lima');
  });

  it('sabe qué ciudades hay alrededor, sin repetir la propia', () => {
    const around = citiesAround(findCity('Ayacucho', 'PE')!);
    expect(around.length).toBeGreaterThan(2);
    expect(around.map(cityKey)).not.toContain('PE|Ayacucho');
  });

  it('da sus músicos, todos de esa ciudad', async () => {
    const { artists, others, total } = (await loadCatalog()).from('PE', 'Ayacucho');
    expect(artists.length).toBeGreaterThan(3);
    expect(total).toBeGreaterThanOrEqual(artists.length + others.length);
    expect([...artists, ...others].every((a) => a.area === 'Ayacucho')).toBe(true);
    expect((await loadCatalog()).from('PE', 'No existe')).toEqual({ artists: [], others: [], total: 0 });
  });
});

describe('los resultados en el mapa', () => {
  const several = [track('a', 'PE', 'Lima'), track('b', 'PE', 'Ayacucho'), track('c', 'ML', 'Bamako'), track('d')];

  it('se reparten por país y, si son de uno solo, por ciudad', () => {
    expect(placesOf(several, cityOf, {}).map((p) => [p.id, p.tracks.length])).toEqual([['PE', 2], ['ML', 1]]);
    expect(placesOf(several.slice(0, 2), cityOf, {}).map((p) => p.id)).toEqual(['PE|Lima', 'PE|Ayacucho']);
  });

  it('se filtran por lugar, y un lugar que ya no está no deja la lista vacía', () => {
    expect(tracksIn(several, 'PE', cityOf, {}).map((t) => t.id)).toEqual(['a', 'b']);
    expect(tracksIn(several, 'PE|Lima', cityOf, {}).map((t) => t.id)).toEqual(['a']);
    expect(tracksIn(several, 'JP', cityOf, {})).toBe(several);
    expect(tracksIn(several, null, cityOf, {})).toBe(several);
  });

  it('con el mundo a la vista no se mezclan con estilos de otros países', () => {
    const camera: Camera = { lat: 5, lng: -20, radius: 400, x: 700, y: 450, tilt: 0, focal: 1300 };
    const options = { blocked: [], width: 1400, height: 900, world: 400, forced: new Set<string>(), hidden: new Set<string>(), shown: new Set<string>() };
    expect(placeLabels(camera, axesOf(camera), options).length).toBeGreaterThan(4);
    expect(placeLabels(camera, axesOf(camera), { ...options, results: true })).toEqual([]);
  });

  it('el punto crece con las canciones, sin tapar el mapa', () => {
    expect(spotSize(4)).toBeGreaterThan(spotSize(1));
    expect(spotSize(500)).toBeLessThan(10);
  });
});

describe('la música de una ciudad', () => {
  const artist = (name: string): ArtistIdentity => ({ name, area: 'Ayacucho', countryCode: 'PE', tags: ['huayno'], score: 100 });

  it('elige sin repetir y mezcla conocidos con desconocidos', () => {
    const all = Array.from({ length: 40 }, (_, i) => artist(`M${i}`));
    const picked = pickArtists(all, 12);
    expect(new Set(picked).size).toBe(12);
    expect(pickArtists(all.slice(0, 3), 12)).toHaveLength(3);
  });

  it('si su canal no tiene canciones, busca su página por el nombre', async () => {
    const asked: Array<string | undefined> = [];
    ytm.artistSongs = async (_name, _limit, channel) => {
      asked.push(channel);
      return channel ? [] : [{ ...track('yt:1'), artist: 'Bray On' }, { ...track('yt:2'), artist: 'N/A' }];
    };
    const { tracks, why } = await songsOf({ ...artist('Bray On'), youtubeIds: ['UCvideos'] });
    expect(asked).toEqual(['UCvideos', undefined]);
    expect(tracks.map((t) => t.artist)).toEqual(['Bray On', 'Bray On']);
    expect(why).toBeUndefined();
  });

  it('no pone la música de otro que se llama igual, y dice por qué', async () => {
    ytm.artistSongs = async () => [{ ...track('yt:3'), artist: 'Sergio Ortega', nameShared: true }];
    expect(await songsOf(artist('Sergio Ortega'))).toEqual({ tracks: [], why: 'shared' });
    ytm.artistSongs = async () => [];
    expect(await songsOf(artist('Luis Urquidi'))).toEqual({ tracks: [], why: 'none' });
  });

  it('pone en la canción lo que el catálogo sabe del músico', () => {
    expect(withArtist(track('x'), artist('Trío'))).toMatchObject({ countryCode: 'PE', countrySource: 'wikidata', city: 'Ayacucho', style: 'huayno' });
    // Solo consta su nacionalidad: es una pista, no una comprobación.
    expect(withArtist(track('x'), { ...artist('Trío'), countryCode: undefined, countryHint: 'PE' })).toMatchObject({ countryCode: undefined, countrySource: undefined, countryHint: 'PE' });
  });
});

describe('volver por donde se vino', () => {
  beforeEach(() => {
    useUi.setState({ view: 'explore', pane: 'places', mapContinent: null, mapCountry: null, mapRegion: null, mapCity: null, resultPlace: null });
    useExplore.setState({ results: [], status: 'idle' });
    useTrail.setState({ back: [], ahead: [] });
  });

  it('anota cada lugar una vez, y va atrás y adelante', async () => {
    const stop = startTrail();
    useUi.getState().openPlace('PE');
    await Promise.resolve();
    useUi.getState().openCity('PE', 'Ayacucho');
    await Promise.resolve();
    expect(useTrail.getState().back).toHaveLength(2);
    expect(goBack()).toBe(true);
    await Promise.resolve();
    expect(useUi.getState()).toMatchObject({ mapCountry: 'PE', mapCity: null });
    expect(goAhead()).toBe(true);
    await Promise.resolve();
    expect(useUi.getState().mapCity).toBe('Ayacucho');
    goBack();
    goBack();
    expect(useUi.getState().mapCountry).toBeNull();
    expect(goBack()).toBe(false);
    stop();
  });

  it('se salta unos resultados que ya no están', async () => {
    const stop = startTrail();
    useUi.getState().setPane('results');
    await Promise.resolve();
    useUi.getState().openPlace('CL');
    await Promise.resolve();
    expect(goBack()).toBe(true);
    expect(useUi.getState()).toMatchObject({ pane: 'places', mapCountry: null });
    stop();
  });

  it('subir desde una ciudad deja en su país', () => {
    useUi.getState().openCity('PE', 'Ayacucho');
    useUi.getState().mapUp();
    expect(useUi.getState()).toMatchObject({ mapCountry: 'PE', mapCity: null });
  });
});
