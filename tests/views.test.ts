import { describe, expect, it } from 'vitest';
import { parseViewCount } from '@shared/text';
import type { Track } from '@shared/types';
import { tintOf } from '@/lib/coverTint';
import { splitTitle } from '@/lib/title';
import { nextSentence, nextWords } from '@/lib/upNextText';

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

describe('splitTitle', () => {
  it('no deja paréntesis sueltos cuando hay dos señas', () => {
    expect(splitTitle('Senza Paura feat. Rosalia De Souza (2026 Remaster) (con Rosalia De Souza)')[1]).toBe('2026 Remaster, con Rosalia De Souza');
  });
  it('deja entero un título corto', () => {
    expect(splitTitle('Pedro Navaja (En vivo)')).toEqual(['Pedro Navaja (En vivo)', '']);
  });
  it('separa el nombre de sus señas en los largos', () => {
    expect(splitTitle('Evocacion A Los Apus Medley: Evocacion A Los Apus / Jacha Ayllis')).toEqual(['Evocacion A Los Apus Medley', 'Evocacion A Los Apus / Jacha Ayllis']);
    expect(splitTitle('Concierto para charango y orquesta (versión de 1988)')).toEqual(['Concierto para charango y orquesta', 'versión de 1988']);
  });
  it('no corta si no hay por dónde', () => {
    const long = 'Una canción con un nombre larguísimo que no tiene ninguna marca';
    expect(splitTitle(long)).toEqual([long, '']);
  });
});

describe('tintOf', () => {
  const pixels = (...rgb: Array<[number, number, number]>) => rgb.flatMap(([r, g, b]) => [r, g, b, 255]);
  it('toma el color que domina y lo lleva a una luz media', () => {
    expect(tintOf(pixels([100, 20, 20], [100, 20, 20], [20, 20, 90], [10, 10, 10]))).toBe('rgb(190 38 38)');
  });
  it('una portada gris no tiñe nada', () => {
    expect(tintOf(pixels([200, 200, 200], [30, 30, 30], [120, 125, 122]))).toBeNull();
  });
});

describe('lo que sigue, en palabras', () => {
  const track = { id: 'yt:a', title: 'Melancolía', artist: 'Arkanos' } as Track;
  it('nombra la canción y por qué viene', () => {
    expect(nextSentence({ track, why: 'list' })).toBe('Sigue: Melancolía, Arkanos');
    expect(nextSentence({ track, why: 'repeat-one' })).toBe('Se repite: Melancolía, Arkanos');
    expect(nextWords({ track, why: 'repeat-all' }).lead).toBe('Vuelve a la primera');
  });
  it('dice qué pasa cuando no queda ninguna', () => {
    expect(nextSentence({ track: null, why: 'radio' })).toBe('Sigue la radio de YouTube Music');
    expect(nextSentence({ track: null, why: 'end' })).toBe('Es la última');
  });
});
