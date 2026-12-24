import { describe, expect, it } from 'vitest';
import { describeConditions, isCheckable, readConditions } from '@shared/conditions';
import { buildLeadsPrompt, buildPicksPrompt, sanitizeJob } from '@shared/aiTasks';
import { interpret } from '@/lib/interpret';
import { canonicalQuery, searchKey } from '@/lib/searchQuery';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { avoids, isSingleTrack } from '@/lib/quality';

const without = (text: string) => interpret(text).conditions?.without.map((s) => s.id + (s.electric ? '*' : '')) ?? [];

describe('condiciones de sonido, duración y tempo', () => {
  it('entiende lo que no debe sonar, en español y en inglés', () => {
    expect(without('rock sin guitarras')).toEqual(['guitar']);
    expect(without('guitarless rock')).toEqual(['guitar']);
    expect(without('rock with no guitars')).toEqual(['guitar']);
    expect(without('jazz sin batería ni bajo')).toEqual(expect.arrayContaining(['drums', 'bass']));
    expect(without('rock instrumental')).toEqual(['voice']);
  });

  it('«guitarra eléctrica» no habla de música electrónica', () => {
    const r = interpret('rock sin guitarra eléctrica');
    expect(r.genres).toEqual(['rock']);
    expect(without('rock sin guitarra eléctrica')).toEqual(['guitar*']);
    expect(interpret('rock sin guitarras eléctricas pero con piano')).toMatchObject({ open: [], instruments: ['piano'], conditions: { with: [{ id: 'keyboard' }] } });
  });

  it('la duración y el tempo no son el tema de la búsqueda', () => {
    expect(interpret('rock progresivo de más de 10 minutos')).toMatchObject({ open: [], conditions: { length: { min: 600 } } });
    expect(interpret('canciones tristes de menos de 3 minutos').conditions?.length).toEqual({ max: 180 });
    expect(interpret('techno rápido a 150 bpm')).toMatchObject({ genres: ['techno'], conditions: { bpm: { min: 144, max: 156 } } });
    expect(readConditions('piezas de entre 5 y 8 minutos').conditions?.length).toEqual({ min: 300, max: 480 });
  });

  it('«con» y «sin» en la misma frase, y las duraciones en inglés', () => {
    expect(interpret('rock con guitarra y sin batería').conditions).toMatchObject({ with: [{ id: 'guitar' }], without: [{ id: 'drums' }] });
    expect(interpret('rock con piano, sin guitarras').conditions).toMatchObject({ with: [{ id: 'keyboard' }], without: [{ id: 'guitar' }] });
    expect(interpret('rock shorter than 3 minutes').conditions?.length).toEqual({ max: 180 });
    expect(interpret('rock longer than 10 minutes').conditions?.length).toEqual({ min: 600 });
    // Pedir «con» algo ya lo busca el camino de siempre: no hay nada que descartar.
    expect(isCheckable(interpret('rock con violín').conditions)).toBe(false);
  });

  it('un ánimo negado no se convierte en lo pedido', () => {
    const r = interpret('música tranquila pero no triste');
    expect(r.mood).toBe('calma');
    expect(r.chips).not.toContain('Melancolía');
    expect(r.conditions?.notMood).toEqual(['triste']);
  });

  it('no inventa condiciones en nombres ni títulos', () => {
    for (const text of ['Sin Bandera', 'Sin guitarra', 'hip hop con instrumentos en vivo', 'Julieta Venegas lento']) expect(isCheckable(interpret(text).conditions), text).toBe(false);
  });

  it('cada condición es otra búsqueda guardada', () => {
    const key = (text: string) => searchKey(canonicalQuery({ ...EMPTY_CRITERIA, text }, interpret(text)));
    expect(key('rock de más de 10 minutos')).not.toBe(key('rock'));
    expect(key('rock sin guitarra eléctrica')).not.toBe(key('rock sin guitarras'));
  });

  it('una pieza larga vale si se pidió larga', () => {
    const t = { id: 'x', artist: 'Yes', title: 'Close to the Edge', durationSec: 1122 };
    expect(isSingleTrack(t)).toBe(false);
    expect(isSingleTrack(t, { length: { min: 600 } })).toBe(true);
  });
});

describe('casos que encontró la revisión independiente', () => {
  it('«no más de» es un máximo y no deja restos en la frase', () => {
    for (const text of ['rock de no más de 3 minutos', 'rock que no duren más de 3 minutos', 'rock que no pasen de 3 minutos', 'rock no longer than 3 minutes']) {
      expect(interpret(text).conditions?.length, text).toEqual({ max: 180 });
      expect(interpret(text).open, text).toEqual([]);
    }
    expect(interpret('rock de no menos de 10 minutos').conditions?.length).toEqual({ min: 600 });
    expect(interpret('techno de no más de 120 bpm').conditions?.bpm).toEqual({ max: 120 });
  });

  it('«en vivo» se comprueba y además se busca', () => {
    expect(interpret('rock en vivo').conditions?.live).toBe(true);
    expect(interpret('rock en vivo').queries).toEqual(expect.arrayContaining(['rock en vivo', 'rock live']));
  });

  it('una palabra excluida no se lleva por delante a otra que empieza igual', () => {
    const t = { id: 'x', artist: 'Saxon', title: 'Crusader' };
    expect(avoids(t, ['sax'])).toBe(false);
    expect(avoids({ ...t, artist: 'X', title: 'Two Saxes' }, ['sax'])).toBe(true);
  });
});

describe('lo que se le pide a la IA', () => {
  const conditions = describeConditions(interpret('rock sin guitarras de más de 5 minutos').conditions);

  it('las condiciones viajan como obligatorias, y solo si las hay', () => {
    expect(conditions).toEqual(['sin guitarras', 'más de 5 minutos']);
    const prompt = buildPicksPrompt({ text: 'rock sin guitarras', popularity: 'any', count: 20, conditions });
    expect(prompt).toContain('Obligatorio en cada grabación: sin guitarras; más de 5 minutos');
    expect(buildPicksPrompt({ text: 'rock', popularity: 'any', count: 20 })).not.toContain('Obligatorio');
    expect(buildLeadsPrompt({ text: 'rock', count: 20, conditions })).toContain('sin guitarras');
  });

  it('se validan al cruzar de proceso', () => {
    const job = sanitizeJob({ task: 'picks', input: { text: 'x', count: 20, popularity: 'any', conditions: ['sin guitarras', 5, 'a'.repeat(500)] } });
    expect(job).toMatchObject({ input: { conditions: ['sin guitarras', 'a'.repeat(80)] } });
  });
});

describe('estilos que no se quieren', () => {
  it('un estilo de varias palabras se quita entero y no deja restos', () => {
    const r = interpret('música brasileña que no sea bossa nova');
    expect(r.open).toEqual([]);
    expect(r.avoid).toContain('bossa nova');
    expect(interpret('música chilena sin cumbia ni reggaetón').avoid).toEqual(expect.arrayContaining(['cumbia', 'reggaeton']));
  });

  it('se descartan por el estilo conocido, no solo si el título lo nombra', () => {
    const t = { id: 'x', artist: 'Chico Trujillo', title: 'Loca', style: 'cumbia chilena' };
    expect(avoids(t, ['cumbia', 'reggaeton'])).toBe(true);
    expect(avoids({ ...t, style: 'folk' }, ['cumbia', 'reggaeton'])).toBe(false);
  });
});

describe('D2: tempo con país o época y exclusión de ambas guitarras', () => {
  it('permite país o época entre el estilo y rápido o lento sin confundir nombres', () => {
    expect(interpret('rock chileno rápido').conditions?.bpm).toEqual({ min: 125 });
    expect(interpret('techno de los 80 rápido').conditions?.bpm).toEqual({ min: 125 });
    expect(interpret('rock de los 70 lento').conditions?.bpm).toEqual({ max: 92 });
    expect(interpret('rock de chile rápido').conditions?.bpm).toEqual({ min: 125 });
    expect(interpret('Julieta Venegas lento').conditions?.bpm).toBeUndefined();
  });

  it('si excluye tanto guitarra eléctrica como acústica, emite exclusión general de guitarra', () => {
    const es = interpret('rock sin guitarra eléctrica ni acústica');
    expect(es.conditions?.without).toEqual([{ id: 'guitar' }]);
    expect(es.open).toEqual([]);
    const en = interpret('rock without electric or acoustic guitar');
    expect(en.conditions?.without).toEqual([{ id: 'guitar' }]);
  });
});
