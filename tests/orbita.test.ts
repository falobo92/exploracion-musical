import { beforeEach, describe, expect, it } from 'vitest';
import { phoneDisc, vastDisc } from '@/lib/atlasLayout';
import { anyStation, coordinates, stylesOf, tunedAt } from '@/lib/tuner';
import { placeById, toVec } from '@/lib/worldGeometry';
import { useUi } from '@/stores/ui';

describe('La mira del globo', () => {
  it.each([[-33.4, -70.6, 'CL'], [-15.8, -47.9, 'BR'], [14.7, -17.4, 'SN'], [36, 138, 'JP']])('en %f, %f sintoniza %s', (lat, lng, country) => {
    expect(placeById(tunedAt(toVec(lat, lng)))?.country).toBe(country);
  });
  it('en medio del Pacífico sur no inventa un lugar', () => expect(tunedAt(toVec(-55, -130))).toBeNull());
  it('todo lo que sintoniza tiene estilos que poner', () => {
    for (let lat = -50; lat <= 75; lat += 12) for (let lng = -180; lng < 180; lng += 15) {
      const id = tunedAt(toVec(lat, lng));
      if (id) expect(stylesOf(placeById(id)!).length, id).toBeGreaterThan(0);
    }
  });
  it('empieza en un país con varios estilos, sea cual sea el azar', () => {
    for (const at of [0, 0.37, 0.999]) {
      const place = placeById(anyStation(() => at))!;
      expect(place.region).toBeFalsy();
      expect(stylesOf(place).length).toBeGreaterThanOrEqual(3);
    }
  });
  it('escribe las coordenadas en español', () => {
    expect(coordinates(toVec(-15.2, -47))).toBe('15° S, 47° O');
    expect(coordinates(toVec(36, 138))).toBe('36° N, 138° E');
  });
});

describe('El mundo protagonista', () => {
  it('nunca es más chico que el de la hoja', () => {
    for (const [w, h] of [[414, 640], [375, 420], [320, 300]]) expect(vastDisc(w, h)).toBeGreaterThanOrEqual(phoneDisc(w, h));
  });
});

describe('Tarjetas, lista y búsqueda en el teléfono', () => {
  beforeEach(() => useUi.setState({ listing: false, searching: false, card: null, sheet: 'half' }));
  it('la lista abre entera y al cerrarla vuelven las tarjetas', () => {
    useUi.getState().setListing(true);
    expect(useUi.getState()).toMatchObject({ listing: true, sheet: 'full' });
    useUi.getState().setListing(false);
    expect(useUi.getState()).toMatchObject({ listing: false, sheet: 'half' });
  });
  it('una búsqueda nueva empieza en las tarjetas, sin nada de la anterior', () => {
    useUi.setState({ listing: true, searching: true, card: 'yt:a' });
    useUi.getState().beginResults();
    expect(useUi.getState()).toMatchObject({ pane: 'results', listing: false, searching: false, card: null });
  });
  it('ir a otra sección cierra la búsqueda', () => {
    useUi.setState({ searching: true });
    useUi.getState().setView('library');
    expect(useUi.getState().searching).toBe(false);
  });
  it('repetir el mismo estilo vuelve a llevar el globo hasta él', () => {
    const turn = useUi.getState().tuneTurn;
    useUi.getState().tune('CL', 'Cueca');
    useUi.getState().tune('CL', 'Cueca');
    expect(useUi.getState()).toMatchObject({ tuned: { id: 'CL', style: 'Cueca' }, tuneTurn: turn + 2 });
  });
});
