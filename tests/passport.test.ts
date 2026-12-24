import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { buildPassport, provenCity, provenCountry, type PassportStop } from '@/lib/passport';
import { machineLines, othersLine, POSTER_MOST, posterRows, stampCells, yearTurn } from '@/lib/print/passportLayout';
import { firstsAfter, wholeAfter } from '@/stores/firstHeard';
import type { HistoryEntry } from '@/stores/library';

const day = (year: number, month: number, date = 1) => new Date(year, month - 1, date, 12).getTime();
const play = (countryCode: string | undefined, playedAt: number, extra: Partial<Track> = {}): HistoryEntry => ({ playedAt, track: { id: `${countryCode}${playedAt}`, title: 'T', artist: 'A', countryCode, ...extra } });
const now = day(2026, 12, 24);

describe('pasaporte sonoro', () => {
  it('cuenta escuchas por país, de más a menos, y deja fuera lo que no tiene lugar', () => {
    const history = [play('JP', day(2026, 5)), play('CL', day(2026, 4)), play('CL', day(2026, 3)), play(undefined, day(2026, 2)), play('XX', day(2026, 1))];
    const passport = buildPassport({ history, artistCountry: {}, now });
    expect(passport.stops.map((stop) => [stop.code, stop.plays])).toEqual([['CL', 2], ['JP', 1]]);
    expect(passport.total).toBe(3);
    expect(passport.continents).toHaveLength(2);
    expect(passport.stops[0].first).toBe(day(2026, 3));
    expect(passport.period).toBe('2026');
  });

  it('usa la primera escucha guardada aunque el historial ya la haya soltado', () => {
    const passport = buildPassport({ history: [play('CL', day(2026, 4))], artistCountry: {}, firsts: { CL: day(2024, 7), PE: day(2023, 1) }, now });
    expect(passport.stops[0].first).toBe(day(2024, 7));
    // Un país sin escuchas a la vista no aparece solo por tener fecha.
    expect(passport.stops).toHaveLength(1);
    expect(passport.period).toBe('2024 a 2026');
  });

  it('dice el estilo y la ciudad más oídos, nunca los que dijo la IA', () => {
    const proven = { style: 'cumbia', genreSource: 'wikidata', city: 'Lima' } as const;
    const guess = { style: 'chicha', genreSource: 'ai', city: 'Cusco', aboutSource: 'ai' } as const;
    const { stops } = buildPassport({ history: [play('PE', 5, guess), play('PE', 4, guess), play('PE', 3, proven)], artistCountry: {}, now });
    expect(stops[0]).toMatchObject({ style: 'Cumbia', city: 'Lima' });
  });

  it('no sella un país que nadie ha confirmado, y dice cuántas escuchas deja fuera', () => {
    const doubtful = [
      play('PE', 9, { countryUnchecked: true }),
      play(undefined, 8, { countryHint: 'JP' }),
      play('CU', 7, { origin: 'ai' }),
      play('MA', 6, { aboutSource: 'ai' }),
    ];
    expect(buildPassport({ history: [...doubtful, play('CL', 5)], artistCountry: {}, now })).toMatchObject({ stops: [{ code: 'CL' }], total: 1, left: 4 });
  });

  it('lo que propuso la IA cuenta en cuanto un catálogo dice de dónde es', () => {
    const track = { ...play('CU', 7, { origin: 'ai', artist: 'Los Van Van' }).track };
    expect(provenCountry(track, {})).toBeUndefined();
    expect(provenCountry(track, { 'los van van': 'CU' })).toBe('CU');
    // Si el catálogo dice otra cosa, manda el catálogo.
    expect(provenCountry(track, { 'los van van': 'pe' })).toBe('PE');
    expect(provenCountry({ ...track, countrySource: 'wikidata' }, { 'los van van': 'PE' })).toBe('CU');
    // Con el nombre en duda, solo vale lo que se sepa de su canal.
    const shared = { ...track, countryUnchecked: true, artistId: 'UC1' };
    expect(provenCountry(shared, { 'los van van': 'CU' })).toBeUndefined();
    expect(provenCountry(shared, { UC1: 'CU' })).toBe('CU');
  });

  it('la ciudad que propuso la IA no se imprime aunque la ficha sea de un catálogo', () => {
    const track = play('CU', 7, { city: 'La Habana', aboutSource: 'wikidata' }).track;
    expect(provenCity(track)).toBe('La Habana');
    expect(provenCity({ ...track, cityUnchecked: true })).toBeUndefined();
    expect(provenCity({ ...track, aboutSource: undefined, origin: 'ai' })).toBeUndefined();
  });

  it('sin escuchas no inventa nada', () => {
    expect(buildPassport({ history: [], artistCountry: {}, now })).toMatchObject({ stops: [], total: 0, continents: [], period: '2026' });
  });
});

describe('maquetación del pasaporte', () => {
  it('la hoja de sellos se llena justa, sin huecos ni encimados, con cualquier cantidad de países', () => {
    for (const rows of [4, 5] as const) for (let count = 1; count <= 30; count++) {
      const cells = stampCells(count, rows);
      expect(cells.length).toBe(Math.min(count, rows === 4 ? 10 : 14));
      const used = cells.flatMap(([column, row, wide, high]) => Array.from({ length: wide * high }, (_, i) => `${column + (i % wide)},${row + Math.floor(i / wide)}`));
      expect(new Set(used).size, `${count} países en ${rows} filas`).toBe(rows * 4);
      expect(used).toHaveLength(rows * 4);
      // Quien suena menos nunca lleva un sello mayor.
      const areas = cells.map(([, , wide, high]) => wide * high);
      expect(areas).toEqual([...areas].sort((a, b) => b - a));
    }
  });

  it('el cartel reparte todos los nombres, y ningún renglón lleva menos que el de arriba', () => {
    for (let count = 1; count <= 40; count++) {
      const rows = posterRows(count);
      expect(rows.reduce((a, b) => a + b)).toBe(Math.min(count, POSTER_MOST));
      expect(rows).toEqual([...rows].sort((a, b) => a - b));
    }
  });

  it('la vuelta del disco son los doce meses que acaban en este', () => {
    expect(yearTurn(now).months.map((month) => month.name).join(' ')).toBe('ene feb mar abr may jun jul ago sep oct nov dic');
    const march = yearTurn(day(2026, 3, 15));
    expect(march.months[0].name).toBe('abr');
    expect(march.from).toBe(new Date(2025, 3, 1).getTime());
    expect(march.to).toBe(new Date(2026, 3, 1).getTime());
  });

  it('la franja lleva países enteros, en cuarenta letras', () => {
    const stops = Array.from({ length: 24 }, (_, i) => ({ code: 'CL', plays: 100 + i })) as PassportStop[];
    const [head, cells] = machineLines(stops, [2025, 2026]);
    expect([head.length, cells.length]).toEqual([40, 40]);
    expect(head).toMatch(/^P<ATLAS<SONICO<<2025<2026<<24<PAISES<+$/);
    expect(cells).toBe('CL100<CL101<CL102<CL103<CL104<CL105<<<<<');
  });

  it('nombra a los que no cupieron', () => {
    const names = (...all: string[]) => all.map((name) => ({ name }));
    expect(othersLine([])).toBe('');
    expect(othersLine(names('Perú'))).toBe('Y 1 más: Perú');
    expect(othersLine(names('Perú', 'Cuba', 'Fiyi'))).toBe('Y 3 más: Perú, Cuba y Fiyi');
    expect(othersLine(names('a', 'b', 'c', 'd', 'e'))).toBe('Y 5 más: a, b, c, d…');
  });
});

describe('primeras escuchas', () => {
  const full = Array.from({ length: 1000 }, (_, i) => play('CL', 5000 - i));
  const heard = (history: HistoryEntry[], historyClearedAt = 0) => ({ history, artistCountry: {}, historyClearedAt });

  it('guarda la fecha de lo que el historial lleno suelta', () => {
    const before = [...full.slice(0, 999), play('PE', 10)];
    const next = firstsAfter({}, heard(before), heard([play('CL', 6000), ...before.slice(0, 999)]));
    expect(next).toEqual({ PE: 10 });
  });

  it('se queda con la más antigua, y no escribe si nada cambia', () => {
    const before = [...full.slice(0, 999), play('PE', 10)];
    const known = { PE: 3 };
    expect(firstsAfter(known, heard(before), heard([play('CL', 6000), ...before.slice(0, 999)]))).toBe(known);
  });

  it('vaciar el historial también olvida estas fechas', () => {
    expect(firstsAfter({ PE: 10, CL: 90 }, heard(full), heard([], 100))).toEqual({});
  });

  it('con el historial a medias no anota lo que falta', () => {
    expect(firstsAfter({}, heard([play('CL', 20), play('PE', 10)]), heard([play('CL', 20)]))).toEqual({});
  });

  it('no anota la fecha de un país que solo era el de la búsqueda', () => {
    const before = [...full.slice(0, 999), play(undefined, 10, { countryHint: 'JP' })];
    expect(firstsAfter({}, heard(before), heard([play('CL', 6000), ...before.slice(0, 999)]))).toEqual({});
  });

  it('sabe cuándo falta lo más viejo: historial ya lleno, o recortado por otro equipo', () => {
    expect(wholeAfter(undefined, undefined, heard(full.slice(0, 40)))).toBe(true);
    expect(wholeAfter(undefined, undefined, heard(full))).toBe(false);
    // Llegan de golpe las quinientas que manda el otro equipo.
    expect(wholeAfter(true, heard([]), heard(full.slice(0, 500)))).toBe(false);
    // Las propias, de a una, no recortan nada.
    expect(wholeAfter(true, heard(full.slice(1, 600)), heard(full.slice(0, 600)))).toBe(true);
    expect(wholeAfter(false, heard(full.slice(1, 600)), heard(full.slice(0, 600)))).toBe(false);
    // Vaciado, se empieza de nuevo.
    expect(wholeAfter(false, heard(full), heard([], 9999))).toBe(true);
  });
});
