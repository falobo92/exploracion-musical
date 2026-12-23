import { describe, expect, it } from 'vitest';
import { NOTED, sceneNote } from '@/data/sceneNotes';
import { SCENES } from '@/data/scenes';
import { factsOf, flagOf, ownName, sceneAt } from '@/lib/placeFacts';

const noon = new Date('2026-06-15T18:42:00Z');

describe('los datos de un lugar', () => {
  it('dice la hora de la capital y las lenguas', () => {
    expect(factsOf('FI', noon)).toBe('En Helsinki son las 21:42. Se habla finés y sueco.');
    expect(factsOf('JP', new Date('2026-06-15T16:05:00Z'))).toContain('es la 1:05');
    expect(factsOf('XX', noon)).toBe('');
  });

  it('con muchas lenguas nombra dos y no se calla la más hablada', () => {
    expect(factsOf('BO', noon)).toContain('Se habla español, aimara y 2 lenguas más.');
  });

  it('el nombre propio solo si es otro', () => {
    expect(ownName('FI')).toBe('Suomi');
    expect(ownName('PE')).toBeUndefined();
  });

  it('una escena de una ciudad lleva su ciudad', () => {
    expect(sceneAt('Salsa caleña', 'Colombia')).toBe('Cali, Colombia');
    expect(sceneAt('Vallenato', 'Colombia')).toBe('Colombia');
  });

  it('todo país con escenas tiene bandera y datos', () => {
    const missing = Object.keys(SCENES).filter((code) => code !== 'AQ' && (!flagOf(code) || !factsOf(code, noon)));
    expect(missing).toEqual([]);
  });

  it('cada curiosidad es de una escena que existe, cabe en tres líneas y dice de dónde sale', () => {
    const wrong = NOTED.filter((key) => {
      const [code, scene] = key.split('|');
      const note = sceneNote(code, scene)!;
      return !SCENES[code]?.some((s) => s.label === scene) || note.line.length > 115 || /[.\u{1F1E6}-\u{1FAFF}]$/u.test(note.line) || !URL.canParse(note.url);
    });
    expect(wrong).toEqual([]);
  });
});
