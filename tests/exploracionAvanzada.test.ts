import { SCENES } from '@/data/scenes';
import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { scoreGuess } from '@/lib/blindMap';
import { computePassportMetrics, layoutPassport } from '@/lib/passport';
import { interleaveSides, SIDE_BY_SIDE_PRESETS } from '@/lib/sideBySide';
import { findMusicalBridge } from '@/lib/sixDegrees';

const measure = (text: string, style: { size: number }) => text.length * style.size * 0.55;
const song = (id: string, artist: string, countryCode?: string, extra: Partial<Track> = {}): Track => ({
  id,
  title: `Tema ${id}`,
  artist,
  countryCode,
  ...extra,
});

describe('pasaporte sonoro (layoutPassport)', () => {
  it('maqueta título, totales, continentes y podio top 3 dentro de 4:5 y 9:16', () => {
    const input = {
      period: '2026',
      countries: [
        { code: 'CL', count: 14 },
        { code: 'JP', count: 9 },
        { code: 'NG', count: 6 },
        { code: 'PE', count: 3 },
        { code: 'XX', count: 99 }, // código inválido se ignora
      ],
    };

    for (const format of ['4:5', '9:16'] as const) {
      const layout = layoutPassport(input, format, measure);
      expect(layout.title.lines).toEqual(['Tu mapa musical']);
      expect(layout.metrics.countriesCount).toBe(4);
      expect(layout.metrics.continentsCount).toBe(3);
      expect(layout.metrics.totalPlays).toBe(32);
      expect(layout.metrics.topCountries.map((c) => c.code)).toEqual(['CL', 'JP', 'NG']);
      expect(layout.topSlots).toHaveLength(3);
      // Las portadas no tapan su rótulo.
      expect(layout.topSlots[0].y).toBeGreaterThan(layout.topHeading.baselines[0]);
      expect(layout.intensity.CL).toBe(1);
      expect(layout.intensity.PE).toBeLessThan(layout.intensity.CL);

      // Todos los elementos quedan dentro del lienzo y sin solapar el mapa con las portadas.
      expect(layout.map.y + layout.map.height).toBeLessThan(layout.stats.baselines[0]);
      for (const slot of layout.topSlots) {
        expect(slot.x).toBeGreaterThanOrEqual(layout.margin);
        expect(slot.x + slot.size).toBeLessThanOrEqual(layout.width - layout.margin);
        expect(slot.y + slot.size + 62).toBeLessThanOrEqual(layout.height);
      }
    }
  });

  it('maneja un pasaporte vacío sin valores inválidos', () => {
    const { metrics, intensity } = computePassportMetrics({ countries: [] });
    expect(metrics.countriesCount).toBe(0);
    expect(metrics.continentsCount).toBe(0);
    expect(metrics.totalPlays).toBe(0);
    expect(metrics.topCountries).toEqual([]);
    expect(intensity).toEqual({});
  });
});

describe('comparador lado a lado (interleaveSides)', () => {
  it('trae las parejas curadas pedidas, con escenas que existen', () => {
    const pairs = SIDE_BY_SIDE_PRESETS.map((p) => `${p.sideA.countryCode}-${p.sideB.countryCode}`);
    expect(pairs).toEqual(expect.arrayContaining(['PE-TR', 'NG-ET', 'CL-GB']));
    for (const side of SIDE_BY_SIDE_PRESETS.flatMap((p) => [p.sideA, p.sideB])) {
      expect(SCENES[side.countryCode].some((s) => s.label === side.scene)).toBe(true);
    }
  });


  it('alterna A y B evitando repetir artista consecutivo y conservando el lado', () => {
    const a = [song('a1', 'Los Mirlos', 'PE'), song('a2', 'Los Mirlos', 'PE'), song('a3', 'Juaneco', 'PE')];
    const b = [song('b1', 'Barış Manço', 'TR'), song('b2', 'Selda Bağcan', 'TR')];

    const mixed = interleaveSides(a, b);
    expect(mixed).toHaveLength(5);
    expect(mixed.map((m) => m.side)).toEqual(['A', 'B', 'A', 'B', 'A']);
    for (let i = 1; i < mixed.length; i++) {
      expect(mixed[i].track.artist).not.toBe(mixed[i - 1].track.artist);
    }
  });

  it('desduplica ids y no pierde canciones cuando un lado es más largo', () => {
    const a = [song('a1', 'Artista Uno', 'CL'), song('a2', 'Artista Dos', 'CL'), song('dup', 'Artista Tres', 'CL')];
    const b = [song('dup', 'Artista Tres', 'GB')];

    const mixed = interleaveSides(a, b);
    expect(mixed).toHaveLength(3);
    expect(new Set(mixed.map((m) => m.track.id)).size).toBe(3);
  });
});

describe('seis grados musicales (findMusicalBridge)', () => {
  it('encuentra una cadena determinista de 3 a 6 paradas con vínculos explicados', () => {
    const first = findMusicalBridge('CL', 'JP', 6);
    const second = findMusicalBridge('CL', 'JP', 6);

    expect(first).not.toBeNull();
    expect(first).toEqual(second);
    expect(first!.stops.length).toBeGreaterThanOrEqual(3);
    expect(first!.stops.length).toBeLessThanOrEqual(6);
    expect(first!.stops[0].code).toBe('CL');
    expect(first!.stops[first!.stops.length - 1].code).toBe('JP');
    for (const stop of first!.stops.slice(1)) {
      expect(stop.reason).toBeTruthy();
      expect(['tag', 'family', 'neighbor']).toContain(stop.linkKind);
    }
  });

  it('construye puente intermedio entre países vecinos como Chile y Argentina', () => {
    const bridge = findMusicalBridge('CL', 'AR', 6);
    expect(bridge).not.toBeNull();
    expect(bridge!.stops.length).toBeGreaterThanOrEqual(3);
    expect(bridge!.stops.length).toBeLessThanOrEqual(6);
    expect(bridge!.stops[0].code).toBe('CL');
    expect(bridge!.stops[bridge!.stops.length - 1].code).toBe('AR');
  });

  it('devuelve null para códigos inexistentes y una sola parada cuando origen y destino coinciden', () => {
    expect(findMusicalBridge('ZZ', 'CL')).toBeNull();
    const same = findMusicalBridge('PE', 'PE');
    expect(same).not.toBeNull();
    expect(same!.steps).toBe(0);
    expect(same!.stops).toHaveLength(1);
  });
});

describe('ciego al mapa (scoreGuess)', () => {
  it('premia el acierto exacto con 0 km y 1000 puntos', () => {
    const exact = scoreGuess('CL', 'CL');
    expect(exact.exactCountry).toBe(true);
    expect(exact.sameContinent).toBe(true);
    expect(exact.distanceKm).toBe(0);
    expect(exact.points).toBe(1000);
    expect(exact.label).toContain('Chile');
  });

  it('distingue mismo continente de otro continente y calcula distancia real en km', () => {
    const near = scoreGuess('CL', 'PE');
    const far = scoreGuess('CL', 'JP');
    expect(near.exactCountry).toBe(false);
    expect(near.sameContinent).toBe(true);
    expect(near.distanceKm).toBeGreaterThan(1500);
    expect(near.distanceKm).toBeLessThan(3500);
    expect(near.label).toContain('Mismo continente');

    expect(far.sameContinent).toBe(false);
    expect(far.distanceKm).toBeGreaterThan(15_000);
    expect(far.points).toBeLessThan(near.points);
  });
});
