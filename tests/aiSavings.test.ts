import { describe, expect, it } from 'vitest';
import { PicksReader, buildPicksPrompt, cacheableAnswer, jobKey, sanitizeJob, schemaFor } from '@shared/aiTasks';
import { isInfoRequest } from '@/lib/ficheRequest';

describe('ficha: una sola llamada por canción y solo si se pide', () => {
  const base = { artist: 'Los Jaivas', title: 'Mira Niñita' };

  it('la clave no cambia cuando llegan el país, el año o el álbum', () => {
    const late = { ...base, artist: 'los jaivas', year: '1975', place: 'Chile', city: 'Viña del Mar', album: 'X', style: 'folk' };
    expect(jobKey({ task: 'info', input: late })).toBe(jobKey({ task: 'info', input: base }));
    expect(jobKey({ task: 'info', input: { ...base, title: 'Otra' } })).not.toBe(jobKey({ task: 'info', input: base }));
    const ask = (question: string, year?: string) => jobKey({ task: 'ask', input: { ...base, year, question } });
    expect(ask('¿Quién la compuso?', '1975')).toBe(ask('¿Quién la compuso?'));
    expect(ask('¿Quién la compuso?')).not.toBe(ask('¿Tiene versiones?'));
  });

  it('abrir la ficha o elegir otra pista es pedirla; que cambie la canción no', () => {
    const track = {};
    const closed = { panel: null, infoTrack: null };
    const open = { panel: 'info' as const, infoTrack: null };
    expect(isInfoRequest(open, closed)).toBe(true);
    expect(isInfoRequest(open, { panel: 'now', infoTrack: null })).toBe(true);
    expect(isInfoRequest({ panel: 'info', infoTrack: track }, open)).toBe(true);
    // Avisos, cambios de vista… con la ficha abierta.
    expect(isInfoRequest(open, open)).toBe(false);
    expect(isInfoRequest(closed, open)).toBe(false);
  });

  it('no guarda respuestas cortadas', () => {
    const full = '{"song":"a","album":"","artist":"b","facts":["c"],"similar":[]}';
    expect(cacheableAnswer('info', { text: full })).toBe(true);
    expect(cacheableAnswer('info', { text: full.slice(0, -3) })).toBe(false);
    expect(cacheableAnswer('info', { text: '{"song":"a","similar":[{"artist":"x"}' })).toBe(false);
    expect(cacheableAnswer('info', { text: full, truncated: true })).toBe(false);
    expect(cacheableAnswer('ask', { text: 'Una respuesta' })).toBe(true);
    expect(cacheableAnswer('ask', { text: 'Una resp', truncated: true })).toBe(false);
  });
});

describe('«Para mí»: petición reducida', () => {
  const job = sanitizeJob({ task: 'picks', input: { text: 'artistas que me gustan: The 1975', popularity: 'any', count: 15, lean: true } })!;

  it('pide solo la lista, con poco margen y las reglas de exactitud', () => {
    if (job.task !== 'picks') throw new Error();
    const prompt = buildPicksPrompt(job.input);
    expect(Object.keys(schemaFor(job)!.properties as object)).toEqual(['picks']);
    expect(prompt).toContain('hasta 18 canciones');
    expect(prompt).toContain('Si solo la sospechas, no la pongas');
    expect(prompt).not.toMatch(/description|queries|interpretation|Primera publicación/);
    expect(prompt.length).toBeLessThan(buildPicksPrompt({ ...job.input, lean: false }).length * 0.65);
  });

  it('el lector entiende la lista sola y ninguna petición lleva ya «tags»', () => {
    const reader = new PicksReader();
    reader.push('{"picks":[{"artist":"A","title":"B","year":"1999"}]}');
    expect(reader.picks).toHaveLength(1);
    expect(buildPicksPrompt({ text: 'cumbia', popularity: 'any', count: 10 })).not.toContain('tags');
  });
});
