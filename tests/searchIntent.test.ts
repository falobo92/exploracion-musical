import { describe, expect, it } from 'vitest';
import { searchIntent } from '@shared/searchIntent';
import { interpret } from '@/lib/interpret';

const NOW = 2026;
const released = (text: string) => searchIntent(text, NOW).released;

describe('searchIntent: períodos abiertos', () => {
  it('«rock emergente chileno del año 2020 en adelante» → 2020 hasta hoy y emergente', () => {
    const intent = searchIntent('rock emergente chileno del año 2020 en adelante', NOW);
    expect(intent.released).toEqual({ from: 2020, to: NOW });
    expect(intent.emerging).toBe(true);
  });

  it.each([
    ['rock 2020 en adelante', 2020],
    ['rock del año 2020 en adelante', 2020],
    ['rock a partir de 2020', 2020],
    ['rock a partir del año 2020', 2020],
    ['rock a partir del 2020', 2020],
    ['rock from 2020 on', 2020],
    ['rock from 2020 onwards', 2020],
    ['rock 2020 onwards', 2020],
    ['rock desde 2020', 2020],
    ['rock desde el año 2020', 2020],
  ])('«%s» empieza en %i y llega a hoy', (text, from) => {
    expect(released(text)).toEqual({ from, to: NOW });
  });

  it.each([
    'rock después de 2020',
    'rock después del 2020',
    'rock posterior a 2020',
    'rock posteriores al año 2020',
    'rock post 2020',
    'rock after 2020',
  ])('«%s» empieza el año siguiente', (text) => {
    expect(released(text)).toEqual({ from: 2021, to: NOW });
  });

  it('«después de» el año en curso no inventa un período vacío ni cae al año suelto', () => {
    expect(released('rock después de 2026')).toBeUndefined();
    expect(released('rock a partir de 2030')).toBeUndefined();
  });

  it.each([
    ['rock antes de 2000', 1999],
    ['rock antes del año 2000', 1999],
    ['rock before 2000', 1999],
    ['rock pre 2000', 1999],
    ['rock pre-2000', 1999],
    ['rock hasta 2000', 2000],
    ['rock hasta el 2000', 2000],
  ])('«%s» termina en %i', (text, to) => {
    expect(released(text)).toEqual({ from: 1900, to });
  });

  it.each([
    ['rock de los últimos 5 años', { from: 2022, to: NOW }],
    ['rock en los últimos tres años', { from: 2024, to: NOW }],
    ['rock last 10 years', { from: 2017, to: NOW }],
    ['rock de los últimos años', { from: 2022, to: NOW }],
    ['rock chileno recientes', { from: 2022, to: NOW }],
    ['rock chileno reciente', { from: 2022, to: NOW }],
  ])('«%s» es un período reciente', (text, period) => {
    expect(released(text)).toEqual(period);
  });

  it('no rompe décadas, desde, rangos ni años sueltos', () => {
    expect(released('rock años 2000')).toBeUndefined();
    expect(released('rock de la década de los 90')).toBeUndefined();
    expect(released('rock 1990s')).toBeUndefined();
    expect(released('rock desde 2020')).toEqual({ from: 2020, to: NOW });
    expect(released('rock 2015-2020')).toEqual({ from: 2015, to: 2020 });
    expect(released('rock de 2015 a 2020')).toEqual({ from: 2015, to: 2020 });
    expect(released('rock 2020')).toEqual({ from: 2020, to: 2020 });
    expect(released('rock este año')).toEqual({ from: NOW, to: NOW });
  });

  it('con «formadas» el período abierto es de formación', () => {
    const intent = searchIntent('bandas formadas antes de 2000', NOW);
    expect(intent.formed).toEqual({ from: 1900, to: 1999 });
    expect(intent.released).toBeUndefined();
  });
});

describe('interpret: «rock emergente chileno del año 2020 en adelante»', () => {
  it('el período abierto llega al intérprete', () => {
    const r = interpret('rock emergente chileno del año 2020 en adelante');
    expect(r.countries).toEqual(['CL']);
    expect(r.intent?.released).toEqual({ from: 2020, to: new Date().getFullYear() });
    expect(r.intent?.emerging).toBe(true);
  });
});
