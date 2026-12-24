import { beforeEach, describe, expect, it } from 'vitest';
import type { Track } from '../src/shared/types';
import { nextStop } from '@/lib/roam';
import { stylesOf } from '@/lib/tuner';
import { angle, placeById, toLatLng } from '@/lib/worldGeometry';
import { isRoaming, useUi } from '@/stores/ui';

const never = () => false;
/** Azar repetible: la prueba recorre muchos casos y siempre los mismos. */
function dice(seed = 7) {
  let n = seed;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}

describe('el recorrido del mapa limpio', () => {
  it('avanza hacia el este, ni al país vecino ni al otro lado del mundo, y no repite', () => {
    const random = dice();
    const seen: string[] = [];
    let here = nextStop({ seen, heard: never, random })!;
    for (let i = 0; i < 38; i++) {
      seen.push(here.id);
      const from = placeById(here.id)!.at;
      const next = nextStop({ from, seen, heard: never, random })!;
      const to = placeById(next.id)!.at;
      expect(seen).not.toContain(next.id);
      expect(stylesOf(placeById(next.id)!).slice(0, 3)).toContain(next.style);
      if (i < 15) {
        expect(angle(from, to)).toBeGreaterThanOrEqual(0.6);
        // Solo cruzando el Pacífico no hay nada más cerca.
        expect(angle(from, to)).toBeLessThanOrEqual(1.9);
        expect((toLatLng(to).lng - toLatLng(from).lng + 360) % 360).toBeLessThan(180);
      }
      here = next;
    }
  });

  it('prefiere lo que no has escuchado, pero nunca se queda sin propuestas', () => {
    const from = placeById('CL')!.at;
    const all = new Set<string>();
    const random = dice();
    for (let i = 0; i < 200; i++) all.add(nextStop({ from, seen: [], heard: never, random })!.id);
    const only = [...all][0];
    for (let i = 0; i < 20; i++) expect(nextStop({ from, seen: [], heard: (code) => code !== only, random })!.id).toBe(only);
    expect(nextStop({ from, seen: [], heard: () => true, random })!.id).toBeTruthy();
  });
});

describe('limpiar el mapa', () => {
  const record = { id: 'x', title: 'Disco', artist: 'A' } as Track;
  beforeEach(() => useUi.setState({ roam: null, view: 'explore', pane: 'results', mapContinent: null, mapCountry: null, resultPlace: 'PE', record, tuned: null, panel: null, listing: false }));

  it('quita lo que había y al salir lo devuelve', () => {
    useUi.getState().clearMap();
    expect(isRoaming(useUi.getState())).toBe(true);
    expect(useUi.getState()).toMatchObject({ pane: 'places', resultPlace: null, record: null, tuned: null });
    useUi.getState().roamTo('ZM', 'Zamrock');
    expect(useUi.getState().tuned).toEqual({ id: 'ZM', style: 'Zamrock' });
    useUi.getState().leaveRoam();
    expect(isRoaming(useUi.getState())).toBe(false);
    expect(useUi.getState()).toMatchObject({ roam: null, pane: 'results', resultPlace: 'PE', record, tuned: null });
  });

  it('limpiar dos veces no olvida lo primero', () => {
    useUi.getState().clearMap();
    useUi.getState().clearMap();
    useUi.getState().leaveRoam();
    expect(useUi.getState().pane).toBe('results');
  });

  it('una búsqueda lo deja esperando detrás', () => {
    useUi.getState().clearMap();
    useUi.getState().roamTo('ZM', 'Zamrock');
    useUi.getState().beginResults();
    expect(isRoaming(useUi.getState())).toBe(false);
    useUi.getState().setPane('places');
    expect(isRoaming(useUi.getState())).toBe(true);
    expect(useUi.getState().tuned?.id).toBe('ZM');
  });
});
