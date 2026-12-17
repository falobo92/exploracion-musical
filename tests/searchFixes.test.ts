import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { JsonObjectStream } from '@shared/aiTasks';
import { bestRecording, sameArtist, titleKey } from '@shared/trackMatch';
import { tokens } from '@shared/text';
import { interpret } from '@/lib/interpret';
import { relevance, releaseFits } from '@/lib/relevance';
import { EMPTY_CRITERIA, scopeCriteria } from '@/lib/discovery';
import { countryForCity } from '@shared/cityCountry';

describe('interpretación: nombres, regiones y negaciones', () => {
  it('un nombre propio no es un país', () => {
    for (const name of ['Mauricio Redolés', 'India Martínez', 'Georgia on my mind', 'Montserrat Caballé', 'Mexican Institute of Sound']) {
      const r = interpret(name);
      expect(r.places, name).toEqual([]);
      expect(r.free, name).toBe(true);
      expect(r.queries[0], name).toBe(name);
    }
  });

  it('un gentilicio detrás de otra palabra sí es un lugar', () => {
    expect(interpret('muscia chilena').places).toEqual(['CL']);
    expect(interpret('Los Prisioneros chilenos').places).toEqual(['CL']);
  });

  it('una región no trae las escenas de todo su país', () => {
    const r = interpret('punk escocés');
    expect(r.region).toBe(true);
    // Fuera del mundo hispano, primero en inglés.
    expect(r.queries[0]).toBe('scottish punk');
    expect(r.queries).toContain('punk escoces');
    expect(r.queries.join(' ')).not.toMatch(/Reino Unido|United Kingdom/);
  });

  it('subgéneros que antes se perdían', () => {
    expect(interpret('k-pop').tags).toEqual(['k-pop']);
    expect(interpret('drum and bass').instruments).toEqual([]);
    expect(interpret('drum and bass').tags).toContain('drum and bass');
    expect(interpret('city pop japonés').tags).toEqual(['city pop']);
    expect(interpret('post-punk ruso').tags).toEqual(['post-punk']);
  });

  it('«no quiero reggaetón» excluye, no busca', () => {
    const r = interpret('no quiero reggaeton');
    expect(r.avoid).toContain('reggaeton');
    expect(r.tags).not.toContain('reggaeton');
  });

  it('lo que no se reconoce se busca tal cual primero', () => {
    expect(interpret('rock de Medellín').queries[0]).toBe('rock de Medellín');
    expect(interpret('cumbia de Lima').queries).not.toContain('cumbia');
  });

  it('«sin guitarras» busca lo que suena en su lugar', () => {
    const q = interpret('rock sin guitarras').queries;
    expect(q.some((x) => /guitar/.test(x))).toBe(false);
    expect(q).toContain('rock synth');
  });

  it('un año suelto no se busca a secas', () => {
    expect(interpret('música de 2025').queries).not.toContain('2025');
  });

  it('el país marcado en el mapa no filtra un nombre escrito', () => {
    const c = { ...EMPTY_CRITERIA, text: 'Mauricio Redolés', countryCode: 'CL', decade: '1980' };
    expect(scopeCriteria(c, interpret(c.text))).toMatchObject({ countryCode: '', decade: '' });
    const scene = { ...EMPTY_CRITERIA, text: 'rock', countryCode: 'CL' };
    expect(scopeCriteria(scene, interpret(scene.text))).toBe(scene);
  });
});

describe('relevancia: décadas blandas', () => {
  const undated: Track = { id: 'x', artist: 'A', title: 'B' };

  it('con una década, una pista sin año depende de su artista', () => {
    const rules = relevance('rock de los 80', '', interpret('rock de los 80'));
    expect(rules.undatedOk).toBe(true);
    expect(releaseFits(undated, rules.released, rules.undatedOk)).toBe(true);
    expect(rules.activeIn({ name: 'A', tags: [], score: 100, type: 'Group', begin: '1979' })).toBe(true);
    expect(rules.activeIn({ name: 'A', tags: [], score: 100, type: 'Group', begin: '1995' })).toBe(false);
    // Una persona nacida en 1960 empieza a grabar hacia 1975.
    expect(rules.activeIn({ name: 'A', tags: [], score: 100, type: 'Person', begin: '1960' })).toBe(true);
    expect(rules.activeIn({ name: 'A', tags: [], score: 100, type: 'Group' })).toBe(false);
  });

  it('con años escritos, sin año no entra', () => {
    const text = 'rock entre 2024 y 2026';
    const rules = relevance(text, '', interpret(text));
    expect(rules.undatedOk).toBe(false);
    expect(releaseFits(undated, rules.released, rules.undatedOk)).toBe(false);
  });

  it('«formadas en los 80» es fecha de formación, no de lanzamiento', () => {
    const text = 'bandas formadas en los 80';
    const rules = relevance(text, '', interpret(text));
    expect(rules.released).toBeUndefined();
    expect(rules.formed).toEqual({ from: 1980, to: 1989 });
  });
});

describe('coincidencias de artista y título', () => {
  it('el mismo artista escrito de otra forma', () => {
    expect(sameArtist('The Beatles', 'Beatles')).toBe(true);
    expect(sameArtist('Los Bunkers', 'LosBunkers')).toBe(true);
    expect(sameArtist('J Balvin', 'Bad Bunny & J Balvin')).toBe(true);
    expect(sameArtist('Bad Bunny & J Balvin', 'Bad Bunny, J Balvin')).toBe(true);
    expect(sameArtist('Chino y Nacho', 'Chino')).toBe(false);
    expect(sameArtist('Wara', 'Luzmila Carpio')).toBe(false);
  });

  it('el invitado entre paréntesis no es parte del título', () => {
    expect(titleKey('Tu falta de querer (con Mon Laferte)')).toBe('tu falta de querer');
    expect(titleKey('Canción [with X]')).toBe('cancion');
  });

  it('versiones acústicas y remasterizadas cuentan como la misma canción', () => {
    const found = [{ id: '1', artist: 'Los Tres', title: 'Déjate caer (Versión Acústica)', kind: 'song' } as Track];
    expect(bestRecording(found, 'Los Tres', 'Déjate caer')).toMatchObject({ id: '1' });
    const remaster = [{ id: '2', artist: 'Soda Stereo', title: 'Persiana americana - 2007 Remaster', kind: 'song' } as Track];
    expect(bestRecording(remaster, 'Soda Stereo', 'Persiana americana')).toMatchObject({ id: '2' });
  });

  it('las palabras en otros alfabetos cuentan', () => {
    expect(tokens('Сплин - Выхода нет')).toEqual(['сплин', 'выхода', 'нет']);
  });
});

describe('lector de la IA', () => {
  it('una comilla sin escapar rompe solo esa línea', () => {
    const stream = new JsonObjectStream();
    const out = stream.push('{"artist":"A","title":"12" version}\n{"artist":"B","title":"Bien"}\n');
    expect(out).toEqual([{ artist: 'B', title: 'Bien' }]);
  });

  it('una llave en el texto no abre un objeto', () => {
    const stream = new JsonObjectStream();
    expect(stream.push('Aquí va la selección { en formato JSON:\n{"artist":"C","title":"D"}')).toEqual([{ artist: 'C', title: 'D' }]);
  });
});

describe('diccionario rápido de ciudades a país', () => {
  it('resuelve ciudades inequívocas y deja ambiguas sin adivinar', () => {
    expect(countryForCity('Valparaíso')).toBe('CL');
    expect(countryForCity('Santiago de Chile')).toBe('CL');
    expect(countryForCity('Buenos Aires')).toBe('AR');
    expect(countryForCity('Tokio')).toBe('JP');
    expect(countryForCity('Glasgow')).toBe('GB');
    expect(countryForCity('New York')).toBe('US');
    for (const ambiguous of ['Santiago', 'Córdoba', 'Valencia', 'San José', 'La Paz', 'Cambridge', 'Portland']) {
      expect(countryForCity(ambiguous), ambiguous).toBeUndefined();
    }
  });
});
