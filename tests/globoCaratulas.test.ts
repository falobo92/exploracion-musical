import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';

vi.mock('@/platform/bridge', () => ({ bridge: { platform: 'web', ytm: {}, musicbrainz: {}, knowledge: {}, ai: {} }, errorMessage: String, hasAccounts: false, isDesktop: false }));

import { askPhrase, askPlace } from '@/lib/askFirst';
import { gather, type Stop } from '@/lib/covers';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { drag, fling, gripOf, project, axesOf, unproject, zoomAt, type Camera } from '@/lib/globe';
import { NO_SIFT, options, sift } from '@/lib/sift';
import { toVec } from '@/lib/worldGeometry';
import { useExplore } from '@/stores/explore';
import { useUi } from '@/stores/ui';

const song = (id: string, more: Partial<Track> = {}): Track => ({ id, artist: id, title: id, kind: 'song', ...more });
const camera: Camera = { lat: 20, lng: -70, radius: 500, x: 207, y: 260, tilt: 0, focal: 1300 };
const on = (c: Camera, lat: number, lng: number) => project(c, axesOf(c), toVec(lat, lng));

describe('el globo bajo el dedo', () => {
  it('soltar con el dedo quieto no lo lanza; un impulso, sí, y con tope', () => {
    const swipe = Array.from({ length: 8 }, (_, i) => ({ x: i * 10, y: 0, at: i * 10 }));
    expect(fling(swipe, 75)!.dx).toBeCloseTo(1, 1);
    expect(fling(swipe, 200)).toBeNull();
    expect(fling([], 0)).toBeNull();
    // iOS entrega varios toques en el mismo instante: entre ellos no hay velocidad.
    expect(fling([{ x: 0, y: 0, at: 5 }, { x: 40, y: 0, at: 5 }], 6)).toBeNull();
    const wild = fling([{ x: 0, y: 0, at: 0 }, { x: 900, y: 0, at: 20 }], 21)!;
    expect(Math.hypot(wild.dx, wild.dy)).toBeLessThanOrEqual(1.71);
  });

  it('el agarre no cambia a mitad de gesto', () => {
    const grip = gripOf(70);
    const a = drag({ ...camera, lat: 70 }, 10, 0, grip);
    const b = drag({ ...a, lat: 80 }, 10, 0, grip);
    expect(b.lng - a.lng).toBeCloseTo(a.lng - camera.lng, 6);
  });

  it('pellizcar deja quieto lo que hay entre los dedos, y en el borde nunca salta', () => {
    const under = unproject(camera, 240, 220)!;
    const next = zoomAt(camera, 560, 240, 220);
    const after = on(next, under.lat, under.lng);
    expect(Math.hypot(after.x - 240, after.y - 220)).toBeLessThan(1.5);
    for (let x = 0; x < 414; x += 6) for (const y of [-160, 20, 700]) {
      const zoomed = zoomAt(camera, 520, x, y);
      expect(Math.abs(zoomed.lat - camera.lat), `${x},${y}`).toBeLessThan(12);
    }
  });
});

describe('las carátulas del mapa', () => {
  const stop = (id: string, lat: number, lng: number, ids: string[]): Stop => ({ id, name: id, place: id, at: toVec(lat, lng), tracks: ids.map((t) => song(t)) });
  const stops = () => [stop('Londres', 51.5, 0, ['a']), stop('Leeds', 53.8, -1.5, ['b', 'c']), stop('Tokio', 35, 139, ['d'])];

  it('de lejos se juntan las que se taparían y de cerca se separan, sin perder ninguna', () => {
    const far = gather(stops(), 300);
    expect(far.map((s) => s.id).sort()).toEqual(['Leeds', 'Tokio']);
    expect(far.flatMap((s) => s.tracks.map((t) => t.id)).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(gather(stops(), 3000)).toHaveLength(3);
  });
  it('manda el sitio de la tarjeta que se mira', () => expect(gather(stops(), 300, 'a').map((s) => s.id)).toContain('Londres'));
});

describe('filtrar lo encontrado', () => {
  const tracks = [song('a', { style: 'Crust', year: '1983' }), song('b', { style: 'crust', year: '1991' }), song('c', { style: 'Oi!', year: '1984' }), song('d')];
  const context = { asked: {}, heard: new Set(['a']) };
  it('no busca nada: solo deja a la vista una parte', () => {
    expect(sift(tracks, NO_SIFT, context)).toBe(tracks);
    expect(sift(tracks, { ...NO_SIFT, style: 'crust' }, context).map((t) => t.id)).toEqual(['a', 'b']);
    expect(sift(tracks, { ...NO_SIFT, decade: '1980', fresh: true }, context).map((t) => t.id)).toEqual(['c']);
  });
  it('cada opción dice cuántas quedarían con lo ya elegido', () => {
    const { styles, decades } = options(tracks, { ...NO_SIFT, style: 'crust' }, context);
    expect(styles.map((o) => [o.label, o.count])).toEqual([['Crust', 2], ['Oi!', 1]]);
    expect(decades.map((o) => [o.value, o.count])).toEqual([['1980', 1], ['1990', 1]]);
  });
});

describe('en el teléfono, antes de buscar se confirman los filtros', () => {
  const run = vi.fn(async () => undefined);
  beforeEach(() => {
    run.mockClear();
    useExplore.setState({ run, criteria: { ...EMPTY_CRITERIA, decade: '1970' } } as never);
    useUi.setState({ asking: null });
    vi.stubGlobal('document', { querySelector: () => ({}) });
    return () => vi.unstubAllGlobals();
  });
  it('no busca hasta que se confirma', () => {
    askPhrase('cueca chilena');
    expect(run).not.toHaveBeenCalled();
    expect(useUi.getState().asking).toMatchObject({ text: 'cueca chilena' });
    useUi.getState().asking!.go();
    expect(run).toHaveBeenCalledOnce();
    expect(useUi.getState().asking).toBeNull();
  });
  it('cancelar deja los filtros como estaban', () => {
    askPlace('Zambia', { countryCode: 'ZM' });
    expect(useExplore.getState().criteria).toMatchObject({ countryCode: 'ZM', decade: '' });
    useUi.getState().asking!.undo();
    expect(useExplore.getState().criteria).toMatchObject({ countryCode: '', decade: '1970' });
    expect(run).not.toHaveBeenCalled();
  });
  it('en el escritorio sale directo', () => {
    vi.stubGlobal('document', { querySelector: () => null });
    askPhrase('cueca chilena');
    expect(run).toHaveBeenCalledOnce();
    expect(useUi.getState().asking).toBeNull();
  });
});
