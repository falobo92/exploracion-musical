import { describe, expect, it } from 'vitest';
import { REGIONS } from '@shared/regions';
import { COUNTRIES, countryByCode } from '@/data/countries';
import { REGION_SCENES } from '@/data/scenes';
import { findPlaces } from '@/lib/findPlaces';
import { axesOf, drag, flight, project, radiusFor, unproject, zoomAt, type Camera } from '@/lib/globe';
import { CONTINENT_VIEWS, PLACES, SHAPES, angle, detailFor, neighborsOf, placeById, shapeAt, shapeOf, toVec, viewOf } from '@/lib/worldGeometry';
import { LABELS, lineAt, placeLabels } from '@/components/globe/labels';

const camera: Camera = { lat: 12, lng: -30, radius: 500, x: 700, y: 400, tilt: 0, focal: 1350 };
const degrees = (radians: number) => (radians * 180) / Math.PI;

describe('mapa: todo lugar se puede ver y elegir', () => {
  it('ningún país habitado ni región falta', () => {
    expect(COUNTRIES.filter((c) => c.continent !== 'AN' && !placeById(c.code))).toEqual([]);
    expect(REGIONS.filter((r) => !placeById(r.id))).toEqual([]);
    expect(REGIONS.filter((r) => !REGION_SCENES[r.id]?.length).map((r) => r.id)).toEqual([]);
  });

  it('Rapa Nui existe, es de Chile, se ve con la Polinesia y se encuentra por sus dos nombres', () => {
    const rapanui = placeById('rapa-nui')!;
    expect(rapanui).toMatchObject({ name: 'Rapa Nui', country: 'CL', continent: 'OC' });
    const oceania = CONTINENT_VIEWS.OC;
    expect(angle(rapanui.at, oceania.center)).toBeLessThan(oceania.radius);
    for (const name of ['rapa nui', 'Isla de Pascua', 'pascua']) expect(findPlaces(name)[0], name).toMatchObject({ id: 'rapa-nui' });
  });

  it('los territorios lejanos no se confunden con su metrópoli', () => {
    for (const code of ['GF', 'RE', 'GP', 'MQ', 'YT']) expect(shapeOf(code), code).toBeDefined();
    // Francia se mira en Europa; Chile, sin sus islas del Pacífico; Estados Unidos, sin Alaska.
    expect(degrees(viewOf(placeById('FR')!).radius)).toBeLessThan(20);
    expect(degrees(viewOf(placeById('CL')!).radius)).toBeLessThan(30);
    expect(degrees(viewOf(placeById('US')!).radius)).toBeLessThan(35);
  });

  it('se toca un país y es ese país', () => {
    for (const [code, lat, lng] of [['ET', 9, 39], ['CL', -33.4, -70.7], ['AF', 34.5, 66], ['RU', 66, 178], ['FJ', -17.8, 178], ['ZA', -26.2, 28], ['LS', -29.5, 28.2]] as const) expect(shapeAt(lat, lng)?.code, code).toBe(code);
    expect(shapeAt(0, -30)).toBeUndefined();
  });

  it('los nombres van dentro del país', () => {
    for (const code of ['CL', 'NO', 'RU', 'ET', 'HR', 'US']) {
      const { label } = shapeOf(code)!;
      expect(shapeAt(label.lat, label.lng)?.code, code).toBe(code);
      expect(label.room, code).toBeGreaterThan(0);
    }
  });

  it('de lejos se dibuja con menos puntos que de cerca', () => {
    const size = (radius: number) => detailFor(radius).lands.flat().reduce((n, t) => n + t.points.length, 0);
    expect(size(300)).toBeLessThan(size(6000));
    expect(detailFor(300).lands).toHaveLength(SHAPES.length);
  });
});

describe('cámara', () => {
  it('va y vuelve sin perder el sitio', () => {
    const axes = axesOf(camera);
    for (const [lat, lng] of [[0, 0], [-27.12, -60], [40, -70], [-54, -40]]) {
      const p = project(camera, axes, toVec(lat, lng));
      expect(p.depth).toBeGreaterThan(0);
      const back = unproject(camera, p.x, p.y)!;
      expect(back.lat).toBeCloseTo(lat, 5);
      expect(back.lng).toBeCloseTo(lng, 5);
    }
    expect(unproject(camera, camera.x + 501, camera.y)).toBeNull();
  });

  it('acercar deja quieto lo que hay bajo el puntero, y arrastrar mueve el globo con el dedo', () => {
    const [x, y] = [820, 300];
    const before = unproject(camera, x, y)!;
    const after = unproject(zoomAt(camera, 1400, x, y), x, y)!;
    expect(after.lat).toBeCloseTo(before.lat, 1);
    expect(after.lng).toBeCloseTo(before.lng, 1);
    expect(drag(camera, 50, 0).lng).toBeLessThan(camera.lng);
    expect(drag(camera, 0, 50).lat).toBeGreaterThan(camera.lat);
    expect(Math.abs(drag(camera, 0, 9000).lat)).toBeLessThanOrEqual(82);
  });

  it('el viaje empieza y termina donde debe, también al otro lado del Pacífico', () => {
    const to: Camera = { ...camera, lat: -27, lng: 170, radius: 900 };
    const path = flight(camera, to);
    expect(path(0).lng).toBeCloseTo(camera.lng, 4);
    expect(path(1).lng).toBeCloseTo(170, 4);
    expect(path(1).radius).toBeCloseTo(900, 4);
    for (const t of [0.2, 0.5, 0.8]) expect(Number.isFinite(path(t).lat + path(t).lng + path(t).radius)).toBe(true);
  });

  it('todo lugar cabe en su encuadre', () => {
    for (const place of PLACES) {
      const view = viewOf(place);
      expect(view.radius, place.id).toBeGreaterThan(0);
      expect(radiusFor(view, 900, 700), place.id).toBeGreaterThan(300);
    }
  });
});

describe('estilos escritos sobre el globo', () => {
  const options = { blocked: [] as Array<[number, number, number, number]>, width: 1440, height: 900, forced: new Set<string>(), hidden: new Set<string>(), shown: new Set<string>() };

  it('no se pisan, no entran en los paneles y nunca se repite un lugar', () => {
    const blocked: Array<[number, number, number, number]> = [[0, 0, 500, 900]];
    const placed = placeLabels(camera, axesOf(camera), { ...options, blocked });
    expect(placed.length).toBeGreaterThan(8);
    expect(new Set(placed.map((p) => p.label.place.id)).size).toBe(placed.length);
    placed.forEach(({ box }, i) => {
      expect(box[0]).toBeGreaterThanOrEqual(500);
      for (const other of placed.slice(i + 1)) expect(box[0] < other.box[2] && box[2] > other.box[0] && box[1] < other.box[3] && box[3] > other.box[1]).toBe(false);
    });
  });

  it('el indicador reproduce el estilo y el nombre de debajo abre el país', () => {
    const placed = placeLabels(camera, axesOf(camera), options);
    const marker = placed.find((p) => p.lines[0].marker)!;
    const [style, country] = marker.lines;
    expect(lineAt(placed, style.x - style.width / 2 - 11, style.y)?.line).toBe(style);
    expect(lineAt(placed, country.x, country.y)?.line).toBe(country);
    expect(country.style).toBe(false);
    const blocked = placeLabels(camera, axesOf(camera), { ...options, blocked: [marker.box], forced: new Set([marker.label.place.id]) });
    expect(blocked.some((p) => p.label === marker.label)).toBe(false);
  });

  it('de cerca, junto a los resultados, los vecinos conservan su nombre pero pocos muestran estilos', () => {
    const near: Camera = { ...camera, lat: -13.5, lng: 28, radius: 1500 };
    const placed = placeLabels(near, axesOf(near), { ...options, world: 430, results: true, forced: new Set(['ZM']) });
    const others = placed.filter((p) => p.label.place.id !== 'ZM');
    expect(others.filter((p) => p.lines.some((l) => l.style))).toHaveLength(5);
    expect(others.length).toBeGreaterThan(8);
  });

  it('el lugar elegido siempre se nombra; el que ya lleva título, no', () => {
    const rapanui = viewOf(placeById('rapa-nui')!);
    const near: Camera = { ...camera, lat: -27, lng: -109, radius: radiusFor(rapanui, 800, 800) };
    const ids = (extra: Partial<typeof options>) => placeLabels(near, axesOf(near), { ...options, ...extra }).map((p) => p.label.place.id);
    expect(ids({ forced: new Set(['rapa-nui']) })).toContain('rapa-nui');
    expect(ids({ hidden: new Set(['rapa-nui']) })).not.toContain('rapa-nui');
  });

  it('todo estilo sale de la lista de escenas', () => {
    for (const { place, styles } of LABELS) if (place.region) expect(styles).toEqual(REGION_SCENES[place.region]);
  });
});

describe('buscar lugares y estilos', () => {
  it('encuentra países, islas y estilos sin tildes ni orden', () => {
    expect(findPlaces('etiopia')[0]).toMatchObject({ id: 'ET' });
    expect(findPlaces('taarab').some((p) => p.id === 'zanzibar' && p.style)).toBe(true);
    expect(findPlaces('cumbia amazonica')[0]).toMatchObject({ id: 'PE', style: 'Cumbia amazónica' });
    expect(findPlaces('zzzz')).toEqual([]);
    expect(findPlaces('')).toEqual([]);
  });
});

describe('vecinos', () => {
  it('por tierra si hay frontera, por mar si es una isla', () => {
    expect(neighborsOf('ET')).toEqual({ land: true, codes: ['DJ', 'ER', 'KE', 'SO', 'SS', 'SD'].sort((a, b) => countryByCode(a)!.name.localeCompare(countryByCode(b)!.name, 'es')) });
    const cuba = neighborsOf('CU');
    expect(cuba.land).toBe(false);
    expect(cuba.codes).toContain('JM');
  });
});
