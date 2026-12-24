import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanLinkArgs } from '@shared/linkArgs';
import type { SavedStation } from '@shared/types';
import { cleanStation, MAX_STATIONS, mergeLibrary, normalizeLibrary } from '@/lib/librarySync';
import { releaseAudio } from '@/lib/audioFocus';

const stations = vi.hoisted(() => vi.fn(async () => []));
vi.mock('@/platform/bridge', () => ({ bridge: { radio: { stations } } }));
vi.mock('@/stores/settings', () => ({ useSettings: { getState: () => ({ volume: 80, muted: false }), subscribe: () => () => undefined } }));

const { libraryData, useLibrary } = await import('@/stores/library');
const { setRadioControllerForTest, useRadio } = await import('@/stores/radio');

const station = (id: string, extra: Partial<SavedStation> = {}): SavedStation => ({
  id, name: `Radio ${id}`, url: `https://radio.example/${id}`, country: 'Colombia', countryCode: 'CO', tags: [], savedAt: 1, ...extra,
});
const played: string[] = [];
class FakeAudio {
  src = '';
  play() { played.push(this.src); return Promise.resolve(); }
  pause() { /* nada */ }
  addEventListener() { /* nada */ }
}

beforeEach(() => {
  releaseAudio('radio');
  played.length = 0;
  stations.mockClear();
  useLibrary.setState({ stations: {}, stamps: {}, removed: {} });
  setRadioControllerForTest(() => new FakeAudio());
  useRadio.setState({ place: null, stations: [], line: null, active: null, status: 'idle', loadingStations: false });
});

describe('emisoras guardadas', () => {
  it('se guardan y se quitan, con su marca', () => {
    expect(useLibrary.getState().toggleStation({ ...station('a'), votes: 3 } as SavedStation)).toBe(true);
    expect(libraryData().stations?.a).not.toHaveProperty('votes');
    expect(libraryData().stamps['station:a']).toBeGreaterThan(0);
    expect(useLibrary.getState().toggleStation(station('a'))).toBe(false);
    expect(libraryData().stations).toBeUndefined();
    expect(libraryData().removed['station:a']).toBeGreaterThan(libraryData().stamps['station:a']);
  });

  it('gana la copia más reciente y el borrado se respeta', () => {
    const old = { stations: { a: station('a', { name: 'Vieja', savedAt: 10 }) }, stamps: { 'station:a': 10 } };
    const fresh = { stations: { a: station('a', { name: 'Nueva', savedAt: 20 }) }, stamps: { 'station:a': 20 } };
    expect(mergeLibrary(old, fresh).stations?.a.name).toBe('Nueva');
    expect(mergeLibrary(fresh, old).stations?.a.name).toBe('Nueva');
    expect(mergeLibrary(fresh, { removed: { 'station:a': 30 } }).stations).toBeUndefined();
    // Una copia de antes, sin el campo, no borra nada.
    expect(mergeLibrary(fresh, {}).stations?.a).toBeDefined();
  });

  it('solo entra lo válido, con tope de texto y de cantidad', () => {
    const dirty = {
      a: station('a', { name: 'x'.repeat(500), favicon: 'http://inseguro.test/a.png' }),
      http: station('http', { url: 'http://radio.example' }),
      otra: station('b'),
      constructor: station('constructor'),
    };
    const clean = normalizeLibrary({ stations: dirty }).stations!;
    expect(Object.keys(clean)).toEqual(['a']);
    expect(clean.a.name).toHaveLength(120);
    expect(clean.a).not.toHaveProperty('favicon');
    const many = Object.fromEntries(Array.from({ length: MAX_STATIONS + 5 }, (_, i) => [`s${i}`, station(`s${i}`, { savedAt: i })]));
    const capped = normalizeLibrary({ stations: many }).stations!;
    expect(Object.keys(capped)).toHaveLength(MAX_STATIONS);
    expect(capped.s0).toBeUndefined();
  });

  it('viajan por el enlace con el computador', () => {
    const data = { favorites: [], stations: { a: station('a') } };
    expect(cleanLinkArgs('library.sync', [data])![0]).toEqual(data);
  });
});

describe('poner una guardada', () => {
  it('fija su país, pide sus emisoras y Anterior y Siguiente recorren las guardadas', () => {
    useLibrary.setState({ stations: { a: station('a', { savedAt: 2 }), b: station('b', { savedAt: 1, countryCode: 'JP' }) } });
    useRadio.getState().playSaved(useLibrary.getState().stations!.a);
    expect(useRadio.getState().place).toBe('CO');
    expect(useRadio.getState().active?.id).toBe('a');
    expect(stations).toHaveBeenCalledWith({ countryCode: 'CO', tag: undefined });
    useRadio.getState().step(1);
    expect(useRadio.getState().active?.id).toBe('b');
    useRadio.getState().step(1);
    expect(useRadio.getState().active?.id).toBe('a');
    expect(played.at(-1)).toBe('https://radio.example/a');
  });

  it('una búsqueda pendiente de otro país no la corta', async () => {
    let arrive!: () => void;
    stations.mockImplementationOnce(() => new Promise((done) => { arrive = () => done([station('z') as never]); }));
    const tuning = useRadio.getState().tune('PE');
    useRadio.getState().playSaved(station('a'));
    arrive();
    await tuning;
    expect(useRadio.getState().active?.id).toBe('a');
    expect(played).toEqual(['https://radio.example/a']);
  });

  it('guarda la dirección en la forma que acepta el servidor: una mal escrita no bloquea la sincronización', () => {
    for (const url of ['HTTPS://radio.example/a', ' https://radio.example/a', 'https:/radio.example/a']) {
      expect(cleanStation({ id: 'x', name: 'Radio', url, savedAt: 1 })?.url).toBe('https://radio.example/a');
    }
  });
});
