import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { buildPicksPrompt, cleanNote, JsonObjectStream, parseInfo, parsePicks, parseSuggestion, PicksReader, randomAngle, sanitizeJob, type PicksMeta } from '@shared/aiTasks';
import { claudeLimits, claudeUsage, codexLimitsFromLog, codexUsage } from '@shared/aiUsage';
import { extractSpDc } from '@shared/spotifyCookie';
import { dailySeries, startOfDay, totals, type UsageEntry } from '@/stores/aiUsage';
import { migrateSettings } from '@/stores/settings';
import { aiFits } from '@/lib/discovery';

describe('IA en vivo: lectura de canciones', () => {
  it('avisa de los datos y de cada canción en cuanto se cierra su línea', () => {
    const metas: PicksMeta[] = [];
    const picks: string[] = [];
    const reader = new PicksReader(
      (meta) => metas.push(meta),
      (pick) => picks.push(`${pick.artist} — ${pick.title}`),
    );
    const text =
      '{"t":"meta","title":"Punk escocés","interpretation":"Punk de Escocia","queries":["scottish punk 1978"],"countries":["gb","xx1"]}\n' +
      '{"t":"pick","artist":"The Rezillos","title":"Top of the Pops","country":"GB","year":"1978","why":"Edimburgo"}\n' +
      '{"t":"pick","artist":"The Skids","title":"Into the Valley"}\n';
    // Llega en trozos cortados en cualquier sitio.
    for (let i = 0; i < text.length; i += 7) reader.push(text.slice(i, i + 7));
    expect(metas).toHaveLength(1);
    expect(metas[0].title).toBe('Punk escocés');
    expect(metas[0].countries).toEqual(['GB']);
    expect(picks).toEqual(['The Rezillos — Top of the Pops', 'The Skids — Into the Valley']);
    expect(reader.picks[0]).toMatchObject({ countryCode: 'GB', year: '1978', why: 'Edimburgo' });
  });

  it('ignora repetidas, entiende el formato antiguo y no se rompe con texto alrededor', () => {
    const plan = parsePicks(
      'Aquí va:\n```json\n{"title":"Rap japonés","queries":["japanese hip hop 90s"],"picks":[{"artist":"Scha Dara Parr","title":"Kon\'ya wa Boogie Back"},{"artist":"scha dara parr","title":"KON\'YA WA BOOGIE BACK"}]}\n```',
      'modelo',
    );
    expect(plan.title).toBe('Rap japonés');
    expect(plan.picks).toHaveLength(1);
    expect(plan.model).toBe('modelo');
  });

  it('falla si no hay canciones ni búsquedas', () => {
    expect(() => parsePicks('No sé qué responder.')).toThrow();
  });

  it('JsonObjectStream: llaves dentro de cadenas no lo confunden', () => {
    const stream = new JsonObjectStream();
    expect(stream.push('{"a":"}{","b":{"c":1}')).toEqual([]);
    expect(stream.push('}{"d":2}')).toEqual([{ a: '}{', b: { c: 1 } }, { d: 2 }]);
  });
});

describe('IA: textos', () => {
  it('limpia la nota', () => {
    expect(cleanNote('```markdown\n# Título\nUna **nota** breve.\n\n\n\nFin.\n```')).toBe('Una nota breve.\n\nFin.');
  });

  it('divide la ficha en secciones', () => {
    const sections = parseInfo('Intro suelta.\n## La canción\nGrabada en **1979**.\n## Si te gusta — algo más\n- Suicide — Ghost Rider\n');
    expect(sections.map((s) => s.title)).toEqual(['', 'La canción', 'Si te gusta']);
    expect(sections[1].body).toBe('Grabada en 1979.');
  });

  it('lee las sugerencias «Artista — Canción»', () => {
    expect(parseSuggestion('- Suicide — «Ghost Rider» (1977)')).toEqual({ artist: 'Suicide', title: 'Ghost Rider' });
    expect(parseSuggestion('una frase sin guion')).toBeNull();
  });

  it('el ángulo cambia la petición y respeta lo que hay que evitar', () => {
    const angle = randomAngle(() => 0);
    const prompt = buildPicksPrompt({ text: 'canciones conocidas sin saberlo', popularity: 'any', count: 12, angle, avoidArtists: ['Queen'] });
    expect(prompt).toContain(angle);
    expect(prompt).toContain('Queen');
  });

  it('sanitizeJob rechaza tareas desconocidas', () => {
    expect(sanitizeJob({ task: 'borrar-todo', input: {} })).toBeNull();
    expect(sanitizeJob({ task: 'info', input: { artist: 'Suicide', title: 'Frankie Teardrop' } })).toMatchObject({ task: 'info' });
  });
});

describe('monitor de uso de la IA', () => {
  it('Claude: ventanas de 5 horas y semana en porcentaje', () => {
    const limits = claudeLimits({
      unifiedWindows: { seven_day: { utilization: 0.31, resetsAt: 1_900_000_000 }, five_hour: { utilization: 54, resetsAt: 1_800_000_000 } },
    });
    expect(limits?.windows.map((w) => [w.label, w.usedPct])).toEqual([
      ['Sesión de 5 horas', 54],
      ['Semana', 31],
    ]);
    expect(limits?.windows[0].resetsAt).toBe(1_800_000_000_000);
  });

  it('Claude y Codex: tokens de cada llamada', () => {
    expect(claudeUsage({ usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 }, total_cost_usd: 0.01 })).toEqual({
      input: 100,
      output: 5,
      cached: 90,
      costUsd: 0.01,
    });
    expect(codexUsage({ input_tokens: 40, output_tokens: 8, reasoning_output_tokens: 2 })).toEqual({ input: 40, output: 10, cached: undefined });
  });

  it('Codex: el último límite del registro', () => {
    const log = [
      '{"timestamp":"2026-12-01T10:00:00Z","payload":{"rate_limits":{"primary":{"used_percent":10,"window_minutes":300}}}}',
      '{"timestamp":"2026-12-01T11:00:00Z","payload":{"rate_limits":{"primary":{"used_percent":20,"window_minutes":300},"secondary":{"used_percent":7.5,"window_minutes":10080}}}}',
      '{"payload":{"type":"otra cosa"}}',
    ].join('\n');
    const limits = codexLimitsFromLog(log);
    expect(limits?.windows.map((w) => [w.label, w.usedPct])).toEqual([
      ['Sesión de 5 horas', 20],
      ['Semana', 7.5],
    ]);
  });

  it('totales y serie diaria', () => {
    const now = new Date(2026, 11, 16, 15).getTime();
    const today = startOfDay(now);
    const entry = (at: number, input: number, output: number, ok = true): UsageEntry => ({ at, provider: 'claude', task: 'picks', input, output, ms: 1000, ok });
    const entries = [entry(today + 3600_000, 100, 20), entry(today - 86_400_000 + 60_000, 50, 10, false), entry(today - 30 * 86_400_000, 999, 999)];
    const t = totals(entries.slice(0, 2));
    expect(t).toMatchObject({ calls: 2, failed: 1, tokens: 180, ms: 2000 });
    const series = dailySeries(entries, 7, now);
    expect(series).toHaveLength(7);
    expect(series[6]).toMatchObject({ day: today, tokens: 120, calls: 1 });
    expect(series[5]).toMatchObject({ tokens: 60, calls: 1 });
    expect(series.reduce((sum, d) => sum + d.tokens, 0)).toBe(180);
  });
});

describe('ajustes: migración a modelo + razonamiento', () => {
  it('convierte los niveles y modelos antiguos', () => {
    const s = migrateSettings({ volume: 40, aiTiers: { claude: 'fast', chatgpt: 'best' }, agyModel: 'gemini-3-pro-high', ollamaModel: 'qwen3:8b' });
    expect(s.volume).toBe(40);
    expect(s.aiChoices?.claude).toEqual({ model: 'haiku', effort: 'low' });
    expect(s.aiChoices?.chatgpt).toEqual({ effort: 'high' });
    expect(s.aiChoices?.gemini).toEqual({ model: 'gemini-3-pro', effort: 'high' });
    expect(s.aiChoices?.ollama?.model).toBe('qwen3:8b');
  });

  it('respeta lo ya elegido y tolera ajustes vacíos', () => {
    expect(migrateSettings({ aiTiers: { claude: 'best' }, aiChoices: { claude: { model: 'sonnet', effort: 'high' } } }).aiChoices?.claude).toEqual({ model: 'sonnet', effort: 'high' });
    expect(migrateSettings(undefined)).toMatchObject({ volume: 80, muted: false, aiProvider: '' });
  });
});

describe('popularidad de lo que propone la IA', () => {
  const track = (views?: number) => ({ id: 'k', title: 't', artist: 'a', views }) as unknown as Track;
  it('sin vistas se acepta; «conocidas» pide un mínimo', () => {
    expect(aiFits(track(), 'hidden')).toBe(true);
    expect(aiFits(track(50_000_000), 'any')).toBe(true);
    expect(aiFits(track(5_000), 'known')).toBe(false);
    expect(aiFits(track(5_000_000), 'known')).toBe(true);
    expect(aiFits(track(500_000_000), 'hidden')).toBe(false);
  });
});

describe('Spotify: cookie sp_dc pegada en cualquier formato', () => {
  const value = `AQ${'b7_X-'.repeat(30)}z`;
  it('el valor solo, con «sp_dc=», en la cabecera Cookie o como fila de la tabla', () => {
    expect(extractSpDc(value)).toBe(value);
    expect(extractSpDc(`  sp_dc=${value};  `)).toBe(value);
    expect(extractSpDc(`sp_t=abc; sp_dc=${value}; sp_key=123`)).toBe(value);
    expect(extractSpDc(`sp_dc\t${value}\t.spotify.com\t/\t2027-12-01T00:00:00.000Z\t300\t✓\t✓`)).toBe(value);
  });

  it('JSON de una extensión de cookies', () => {
    expect(extractSpDc(JSON.stringify([{ name: 'sp_t', value: 'x' }, { name: 'sp_dc', value }]))).toBe(value);
  });

  it('nada útil → null', () => {
    expect(extractSpDc('')).toBeNull();
    expect(extractSpDc('hola qué tal')).toBeNull();
  });
});

it('pide los dos intervalos correctos y admite una nota y menos canciones que el objetivo', () => {
  const prompt = buildPicksPrompt({ text: 'bandas chilenas de rock emergente entre 2024 y 2026', country: 'CL', placeName: 'Chile', popularity: 'any', count: 20 });
  expect(prompt).toContain('2024–2026');
  expect(prompt).toContain('2019–2026');
  expect(prompt).toContain('Solo bandas');
  expect(prompt).not.toContain('exactamente 24');
  const result = parsePicks([
    '{"t":"meta","title":"Una nueva escena"}',
    '{"t":"pick","artist":"Candelabro","title":"Angel","country":"CL","year":2025,"debut":2021}',
    '{"t":"note","story":"**Santiago** en 2025."}',
  ].join('\n'));
  expect(result.story).toBe('Santiago en 2025.');
  expect(result.picks).toMatchObject([{ artist: 'Candelabro', year: '2025', debut: '2021' }]);
});
