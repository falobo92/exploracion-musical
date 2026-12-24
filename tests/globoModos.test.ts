import { describe, expect, it } from 'vitest';
import { countryByCode } from '@/data/countries';
import { BORDER_REGIONS, bordersOfCountry } from '@/data/borders';
import { GENEALOGY_LINKS, genealogyForCountry, genealogyForScene } from '@/data/genealogy';
import { RELIEF_CATEGORIES, type ReliefKind } from '@/data/relief';
import { SCENES } from '@/data/scenes';
import { antipodeOf, findAntipodeCountry } from '@/lib/antipodes';
import { countriesInDayPart, dayPartOf, isNightNow, localHourOf } from '@/lib/nightNow';
import { countriesForRelief } from '@/lib/reliefDrift';
import { TIME_DIAL_MIN_YEAR, activeScenesInYear, yearHistogram } from '@/lib/timeDial';

describe('dial de época (timeDial)', () => {
  it('muestra muchas más escenas y países activos en 1975 que en 1930', () => {
    const en1930 = activeScenesInYear(1930, { maxYear: 2026 });
    const en1975 = activeScenesInYear(1975, { maxYear: 2026 });

    expect(en1930.year).toBe(1930);
    expect(en1975.year).toBe(1975);
    expect(en1930.sceneCount).toBeGreaterThan(0);
    expect(en1975.sceneCount).toBeGreaterThan(en1930.sceneCount * 5);
    expect(en1975.countryCount).toBeGreaterThan(en1930.countryCount);
    expect(en1975.scenes.some((s) => s.label === 'Ethio-jazz')).toBe(true);
    expect(en1930.scenes.some((s) => s.label === 'Amapiano')).toBe(false);
    expect(en1930.scenes.some((s) => s.label === 'Highlife')).toBe(true);
  });

  it('acota años fuera del rango permitido e incluye tradicionales si se solicita', () => {
    expect(activeScenesInYear(1800, { maxYear: 2026 }).year).toBe(TIME_DIAL_MIN_YEAR);
    expect(activeScenesInYear(2099, { maxYear: 2026 }).year).toBe(2026);
    const soloEpocas = activeScenesInYear(1930, { maxYear: 2026 });
    const conTradicionales = activeScenesInYear(1930, { maxYear: 2026, includeTimeless: true });
    expect(conTradicionales.sceneCount).toBeGreaterThan(soloEpocas.sceneCount);
  });

  it('construye un histograma de densidad normalizado entre 0 y 1', () => {
    const bins = yearHistogram(5, { from: 1920, to: 2024 });
    expect(bins.length).toBe(21);
    expect(bins[0].from).toBe(1920);
    expect(bins.at(-1)?.to).toBe(2024);
    expect(bins.every((b) => b.density >= 0 && b.density <= 1)).toBe(true);
    expect(Math.max(...bins.map((b) => b.density))).toBe(1);
    const bin1975 = bins.find((b) => 1975 >= b.from && 1975 <= b.to)!;
    const bin1930 = bins.find((b) => 1930 >= b.from && 1930 <= b.to)!;
    expect(bin1975.sceneCount).toBeGreaterThan(bin1930.sceneCount);
  });
});

describe('arcos de genealogía (genealogy)', () => {
  it('contiene al menos 16 rutas verificables con países reales y enlaces a Wikipedia', () => {
    expect(GENEALOGY_LINKS.length).toBeGreaterThanOrEqual(16);
    for (const link of GENEALOGY_LINKS) {
      expect(countryByCode(link.from.countryCode)).toBeDefined();
      expect(countryByCode(link.to.countryCode)).toBeDefined();
      expect(link.reason.length).toBeGreaterThan(20);
      expect(link.era.length).toBeGreaterThan(3);
      expect(link.sourceUrl).toMatch(/^https:\/\/[a-z]{2}\.wikipedia\.org\/wiki\//);
    }
  });

  it('filtra vínculos por país y por escena ignorando mayúsculas y tildes', () => {
    const jamaica = genealogyForCountry('jm');
    expect(jamaica.length).toBeGreaterThanOrEqual(3);
    expect(jamaica.some((l) => l.to.label === 'Jungle')).toBe(true);

    const bossa = genealogyForScene('bossa nova');
    expect(bossa.length).toBeGreaterThanOrEqual(3);
    const conTilde = genealogyForScene('tropicalia');
    expect(conTilde.some((l) => l.to.label === 'Tropicália')).toBe(true);
  });
});

describe('filtro «de noche ahora» (nightNow)', () => {
  const fixedUtcMidnight = new Date('2026-06-21T00:00:00.000Z');

  it('estima la hora local a partir de la longitud media y clasifica las franjas con fecha fija', () => {
    const gbHour = localHourOf('GB', fixedUtcMidnight)!;
    const jpHour = localHourOf('JP', fixedUtcMidnight)!;
    const arHour = localHourOf('AR', fixedUtcMidnight)!;

    // A medianoche UTC: Reino Unido ronda las 00 h, Japón las 09 h (día) y Argentina las 20 h (noche).
    expect(gbHour).toBeCloseTo(23.87, 1);
    expect(jpHour).toBeCloseTo(9.2, 1);
    expect(arHour).toBeCloseTo(19.73, 1);

    expect(isNightNow('GB', fixedUtcMidnight)).toBe(true);
    expect(isNightNow('JP', fixedUtcMidnight)).toBe(false);
    expect(dayPartOf('JP', fixedUtcMidnight)).toBe('day');
    expect(dayPartOf('AR', fixedUtcMidnight)).toBe('dusk');
    expect(dayPartOf('PT', fixedUtcMidnight)).toBe('night');
    expect(dayPartOf('DE', fixedUtcMidnight)).toBe('late');
    expect(localHourOf('XX', fixedUtcMidnight)).toBeNull();
  });

  it('incluye la madrugada dentro de «night» y cubre todos los países entre night, dusk y day', () => {
    const night = countriesInDayPart('night', fixedUtcMidnight);
    const late = countriesInDayPart('late', fixedUtcMidnight);
    const dusk = countriesInDayPart('dusk', fixedUtcMidnight);
    const day = countriesInDayPart('day', fixedUtcMidnight);

    expect(late.length).toBeGreaterThan(0);
    for (const c of late) {
      expect(night.some((n) => n.code === c.code)).toBe(true);
    }
    const covered = new Set([...night, ...dusk, ...day].map((c) => c.code));
    expect(covered.size).toBe(night.length + dusk.length + day.length);
  });
});

describe('fronteras sonoras (borders)', () => {
  it('incluye al menos 12 regiones transfronterizas con códigos ISO2 reales y fuentes Wikipedia', () => {
    expect(BORDER_REGIONS.length).toBeGreaterThanOrEqual(12);
    for (const region of BORDER_REGIONS) {
      expect(region.countries.length).toBeGreaterThanOrEqual(2);
      for (const code of region.countries) {
        expect(countryByCode(code)).toBeDefined();
      }
      expect(region.sharedScenes.length).toBeGreaterThanOrEqual(1);
      expect(region.sourceUrl).toMatch(/^https:\/\/[a-z]{2}\.wikipedia\.org\/wiki\//);
    }
  });

  it('encuentra las regiones compartidas de un país sin depender de mayúsculas', () => {
    const co = bordersOfCountry('co');
    expect(co.some((r) => r.id === 'llanos')).toBe(true);
    const tr = bordersOfCountry('TR');
    expect(tr.some((r) => r.id === 'egeo')).toBe(true);
    expect(tr.some((r) => r.id === 'anatolia-caucaso')).toBe(true);
    expect(bordersOfCountry('ZZ')).toEqual([]);
  });
});

describe('deriva del relieve (relief y reliefDrift)', () => {
  const kinds: ReliefKind[] = ['islands', 'deserts', 'ports', 'mountains', 'rainforests'];

  it('define las 5 categorías geográficas con países reales y escenas existentes en SCENES', () => {
    expect(Object.keys(RELIEF_CATEGORIES).sort()).toEqual([...kinds].sort());
    for (const kind of kinds) {
      const codes = countriesForRelief(kind);
      expect(codes.length).toBeGreaterThanOrEqual(8);
      for (const code of codes) {
        expect(countryByCode(code)).toBeDefined();
      }
      const { scenes } = RELIEF_CATEGORIES[kind];
      expect(scenes.length).toBeGreaterThanOrEqual(4);
      for (const ref of scenes) {
        expect(SCENES[ref.countryCode].some((s) => s.label === ref.label)).toBe(true);
      }
    }
  });

  it('devuelve copias de los países sin mutar el catálogo', () => {
    const codes = countriesForRelief('deserts');
    codes.push('XX');
    expect(countriesForRelief('deserts')).not.toContain('XX');
  });
});

describe('antípodas sonoras (antipodes)', () => {
  it('es simétrica geométricamente al aplicarla dos veces', () => {
    const points = [
      { lat: 40, lng: -4 },
      { lat: -30, lng: -71 },
      { lat: 0, lng: 0 },
      { lat: 35.7, lng: 139.7 },
    ];
    for (const p of points) {
      const opposite = antipodeOf(p.lat, p.lng);
      const back = antipodeOf(opposite.lat, opposite.lng);
      expect(back.lat).toBeCloseTo(p.lat, 8);
      expect(back.lng).toBeCloseTo(p.lng, 8);
    }
    expect(antipodeOf(40, -4)).toEqual({ lat: -40, lng: 176 });
    expect(antipodeOf(-30, -71)).toEqual({ lat: 30, lng: 109 });
  });

  it('encuentra países opuestos reales: España ↔ Nueva Zelanda y Chile ↔ China', () => {
    const desdeEs = findAntipodeCountry('ES')!;
    expect(desdeEs.country.code).toBe('NZ');
    expect(desdeEs.distanceKm).toBeLessThan(300);

    const desdeCl = findAntipodeCountry('CL')!;
    expect(desdeCl.country.code).toBe('CN');
    expect(desdeCl.distanceKm).toBeLessThan(800);

    expect(findAntipodeCountry('XX')).toBeNull();
  });
});
