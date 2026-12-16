import { describe, expect, it } from 'vitest';
import { parseViewCount } from '@shared/text';

describe('parseViewCount', () => {
  const cases: Array<[string, number]> = [
    ['1.234.567 views', 1234567],
    ['1,234,567 views', 1234567],
    ['1 234 567 visualizaciones', 1234567],
    ['1 234 567 vistas', 1234567],
    ['1,2 M de visualizaciones', 1200000],
    ['1.2M views', 1200000],
    ['345 k reproducciones', 345000],
    ['3,4 mil vistas', 3400],
    ['12 K plays', 12000],
    ['2.1B views', 2100000000],
    ['1,5 mil M', 1500000000],
    ['2 mil millones de vistas', 2000000000],
    ['3,5 mill. de reproducciones', 3500000],
    ['4 millones de visualizaciones', 4000000],
    ['8,7 млн просмотров', 8700000],
    ['No views', 0],
    ['Sin vistas', 0],
    ['0 views', 0],
    ['523 views', 523],
    ['1 view', 1],
    ['Artista • 1,2 M de vistas', 1200000],
  ];
  it.each(cases)('%s → %d', (input, expected) => {
    expect(parseViewCount(input)).toBe(expected);
  });
  it('devuelve undefined sin número', () => {
    expect(parseViewCount('')).toBeUndefined();
    expect(parseViewCount(undefined)).toBeUndefined();
    expect(parseViewCount(null)).toBeUndefined();
    expect(parseViewCount('Artista')).toBeUndefined();
  });
});
