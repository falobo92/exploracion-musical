import { describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import type { CratePast } from '@shared/crates';
import { isCollection, isRemaster } from '@shared/text';
import type { Track } from '@shared/types';
import { ageOf, alreadyOut, buildPast, pastOf } from '@/lib/past';
import { releaseFits } from '@/lib/relevance';

const song = (title: string, more: Partial<Track> = {}): Track => ({ id: title, videoId: title, title, artist: 'X', kind: 'song', ...more });
const disc = (year: number, ...titles: string[]): CratePast => ({ year, countryCode: 'CL', titles });
const now = { from: 2024, to: 2026 };
const fresh = { from: 2019, to: 2026 };

describe('Reediciones y recopilatorios', () => {
  it.each(['La Historia del Rock Chileno', 'Grandes Éxitos', 'Lo Mejor de Los Jaivas', 'Antología', 'Alturas (Remasterizado 2024)', 'Upa! (2025 Remaster)', '50th Anniversary', 'Best of 1980-1990'])('«%s» junta o reedita', (album) => {
    expect(isCollection(album)).toBe(true);
    expect(releaseFits(song('Tema', { year: '2024', album }), now)).toBe(false);
  });
  it.each(['Historia de un Amor', 'Deseo, Carne y Voluntad', 'Historias Sin Moraleja', 'Huevito Rey, Vol. 1', 'Nova', 'Exitosos'])('«%s» es un disco cualquiera', (album) => {
    expect(isCollection(album)).toBe(false);
    expect(releaseFits(song('Tema', { year: '2024', album }), now)).toBe(true);
  });
  it('una canción puede llamarse «Anniversary» o «Collection»', () => {
    expect([isRemaster('Our Anniversary'), releaseFits(song('Collection', { year: '2025' }), now)]).toEqual([false, true]);
  });
});

describe('Lo que ya existía', () => {
  const arena = buildPast([disc(1977, 'Pronto Viviremos Un Mundo Mejor/ El Vuelo Del Caballo')]);
  it('reconoce la canción antigua aunque su disco sea de 2024', () => {
    expect(alreadyOut(arena, song('Pronto Viviremos un Mundo Mucho Mejor'), now)).toBe(true);
    expect(alreadyOut(arena, song('El Vuelo del Caballo (Remasterizado)'), now)).toBe(true);
    expect(alreadyOut(arena, song('Otra Canción'), now)).toBe(false);
  });
  it('una grabación nueva de una canción vieja sí es nueva', () => {
    expect(alreadyOut(arena, song('El Vuelo del Caballo (En Vivo)'), now)).toBe(false);
  });
  it('es antigua si lo prueba una canción o una carrera sin cortes', () => {
    expect(ageOf(arena, [song('El Vuelo del Caballo')], fresh, 'CL')).toBe('old');
    expect(ageOf(buildPast([disc(2003, 'A'), disc(2012, 'B'), disc(2025, 'C')]), [], fresh, 'CL')).toBe('old');
  });
  it('si solo coincide el nombre, no lo afirma', () => {
    expect(ageOf(arena, [song('Nada que ver')], fresh, 'CL')).toBe('doubt');
    expect(ageOf(buildPast([disc(1992, 'Y El Séptimo Día'), disc(2023, 'Ahora O Nunca')]), [song('Fracaso')], fresh, 'CL')).toBeUndefined();
    expect(ageOf(arena, [song('Nada que ver')], fresh, 'AR')).toBeUndefined();
    expect(ageOf(undefined, [], fresh)).toBeUndefined();
  });
  it('pregunta una sola vez por cada artista', async () => {
    const past = vi.fn(async (names: string[]) => Object.fromEntries(names.map((n) => [n, n === 'A' ? [disc(1990, 'T')] : []])));
    const bridge = { crates: { past } } as unknown as AtlasBridge;
    expect([...(await pastOf(bridge, ['A', 'B'])).keys()]).toEqual(['A']);
    await pastOf(bridge, ['A', 'B']);
    expect(past).toHaveBeenCalledTimes(1);
    expect((await pastOf({} as AtlasBridge, ['A'])).size).toBe(0);
  });
});
