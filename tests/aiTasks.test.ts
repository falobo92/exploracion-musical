import { describe, expect, it, vi } from 'vitest';
import type { Track } from '@shared/types';
import {
  AI_PROMPT_VERSION,
  buildInfoPrompt,
  buildPicksPrompt,
  cleanNote,
  JsonObjectStream,
  parsePicks,
  parseTrackInfo,
  picksSchema,
  PicksReader,
  picksToAsk,
  randomAngle,
  sanitizeJob,
  type PicksMeta,
} from '@shared/aiTasks';
import { claudeLimits, claudeUsage, codexLimitsFromLog, codexUsage, picksBudget, RUN_TIMEOUT_MS, TOTAL_CAP_MS } from '@shared/aiUsage';
import { extractSpDc } from '@shared/spotifyCookie';
import { dailySeries, failuresByKind, startOfDay, totals, type UsageEntry } from '@/stores/aiUsage';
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


  it('lee las sugerencias «Artista — Canción»', () => {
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
    // «Según el sistema» era lo de fábrica: ahora lo es el oscuro. El claro elegido a mano se respeta.
    expect(migrateSettings({ theme: 'system' }).theme).toBe('dark');
    expect(migrateSettings({ theme: 'light' }).theme).toBe('light');
  });
});

describe('popularidad de lo que propone la IA', () => {
  const track = (views?: number) => ({ id: 'k', title: 't', artist: 'a', views }) as unknown as Track;
  it('sin vistas falta evidencia; «conocidas» pide un mínimo', () => {
    expect(aiFits(track(), 'hidden')).toBe(false);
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

it('una sola regla sobre qué entra, sin contradecirse, y «interpretation» sin explicaciones', () => {
  const prompt = buildPicksPrompt({ text: 'post-punk chileno', country: 'CL', placeName: 'Chile', popularity: 'any', count: 20 });
  expect(prompt.match(/entra solo si recuerdas/g)).toHaveLength(1);
  expect(prompt).toContain('ocho seguras valen más que veinte dudosas');
  expect(prompt).not.toMatch(/No devuelvas|PROHIBIDO|vacío si/);
  expect(prompt).toContain('no comentes tu lista');
  expect(AI_PROMPT_VERSION).toBeGreaterThanOrEqual(11);
});

describe('esquema JSON fijo en streaming y ficha estructurada', () => {
  it('PicksReader emite meta y cada pick incrementalmente antes de cerrarse el objeto raíz', () => {
    const events: string[] = [];
    const reader = new PicksReader(
      (meta) => events.push(`meta:${meta.title}:${meta.countries.join(',')}:${(meta.regions ?? []).join(',')}`),
      (pick, idx) => events.push(`pick:${idx}:${pick.artist}:${pick.city ?? ''}:${pick.genre ?? ''}`),
    );
    const head =
      '{"title":"Post-punk de Valparaíso","interpretation":"Escena porteña oscura","location":{"countries":["CL"],"regions":["Valparaíso"]},"queries":["post punk valparaiso"],"tags":["post-punk"],"avoid":[],"picks":[';
    const p1 = '{"artist":"Fiskales Ad-Hok","title":"Río Abajo","album":"Fiesta","year":"1998","debut":"","country":"CL","city":"Santiago de Chile","genre":"punk rock","why":"Guitarras crudas y bajo porteño"}';
    const p2 = '{"artist":"Diavol Strâin","title":"Demencia","album":"Elegía","year":"2018","debut":"","country":"CL","city":"Valparaíso","genre":"darkwave","why":"Sintetizadores fríos de cerros"}';
    const tail = '],"description":{"summary":"Resumen claro.","sound":"Sonido oscuro.","context":"Contexto porteño."}}';

    reader.push(head);
    expect(events).toEqual(['meta:Post-punk de Valparaíso:CL:Valparaíso']);

    // Troceado dentro del primer pick: no se emite hasta cerrar su `}`.
    reader.push(p1.slice(0, 40));
    expect(events).toHaveLength(1);
    reader.push(p1.slice(40) + ',');
    expect(events).toHaveLength(2);
    expect(events[1]).toBe('pick:0:Fiskales Ad-Hok:Santiago de Chile:punk rock');

    // Segundo pick antes de que llegue description ni el cierre raíz `}`.
    reader.push(p2);
    expect(events).toHaveLength(3);
    expect(events[2]).toBe('pick:1:Diavol Strâin:Valparaíso:darkwave');
    expect(reader.story).toBe('');

    reader.push(tail);
    const plan = reader.plan('gemini-4');
    expect(plan.regions).toEqual(['Valparaíso']);
    expect(plan.picks[0]).toMatchObject({ album: 'Fiesta', city: 'Santiago de Chile', genre: 'punk rock' });
    expect(plan.description).toEqual({ summary: 'Resumen claro.', sound: 'Sonido oscuro.', context: 'Contexto porteño.' });
    expect(plan.story).toBe('Resumen claro.\n\nSonido oscuro.\n\nContexto porteño.');
  });

  it('PicksReader conserva meta y picks ya cerrados si el JSON se trunca', () => {
    const reader = new PicksReader();
    reader.push(
      '{"title":"Cumbia peruana","interpretation":"Chicha","location":{"countries":["PE"],"regions":["Lima"]},"queries":["chicha peru"],"tags":["chicha"],"avoid":[],"picks":[{"artist":"Los Mirlos","title":"La Danza de los Mirlos","album":"","year":"1975","debut":"","country":"PE","city":"Moyobamba","genre":"cumbia amazónica","why":"Guitarra eléctrica selvática"},{"artist":"Juaneco"',
    );
    const plan = reader.plan();
    expect(plan.title).toBe('Cumbia peruana');
    expect(plan.countries).toEqual(['PE']);
    expect(plan.picks).toHaveLength(1);
    expect(plan.picks[0].city).toBe('Moyobamba');
  });

  it('parseTrackInfo lee JSON completo, envuelto en markdown, parcial y devuelve null para markdown plano', () => {
    const prompt = buildInfoPrompt({ artist: 'Los Jaivas', title: 'Alturas de Machu Picchu', city: 'Viña del Mar', style: 'folk rock' });
    expect(prompt).toContain('Viña del Mar');
    expect(prompt).toContain('"era"');
    expect(buildInfoPrompt({ artist: 'Los Jaivas', title: 'La Conquistada', discs: ['El Volantín (1971)'] })).toContain('El Volantín (1971)');

    const full = parseTrackInfo(
      '```json\n{"song":"Suite andina progresiva.","era":"Muchos músicos chilenos grababan en el exilio.","artist":"Banda nacida en Viña del Mar.","known":"bien","facts":[{"fact":"Grabada en París en 1981","certainty":"alta"},{"fact":"Sonó en una serie","certainty":"media"},"Sin seguridad declarada"]}\n```',
    );
    expect(full).toEqual({
      known: 'bien',
      song: 'Suite andina progresiva.',
      artist: 'Banda nacida en Viña del Mar.',
      era: 'Muchos músicos chilenos grababan en el exilio.',
      facts: [
        { text: 'Grabada en París en 1981', sure: true },
        { text: 'Sonó en una serie', sure: false },
        { text: 'Sin seguridad declarada', sure: false },
      ],
    });

    const partial = parseTrackInfo('{"song":"Texto parcial.","era":"Contexto","artist":"Banda"');
    expect(partial).toMatchObject({ song: 'Texto parcial.', era: 'Contexto', artist: 'Banda' });
    expect(parseTrackInfo('## La canción\nTexto en markdown sin JSON')).toBeNull();
  });
});

describe('IA fiable: descripción primero, topes y prompt', () => {
  const desc = '{"description":{"summary":"Resumen claro.","sound":"Sonido oscuro.","context":"Contexto porteño."},';
  const rest = '"title":"Post-punk","interpretation":"x","location":{"countries":["CL"],"regions":[]},"queries":[],"tags":[],"avoid":[],"picks":[';
  const pick = (n: number) => `{"artist":"Banda ${n}","title":"Tema ${n}","album":"","year":"1990","debut":"","country":"CL","city":"","genre":"","why":""}`;

  it('la plantilla y el esquema ponen la descripción primero', () => {
    const prompt = buildPicksPrompt({ text: 'rock chileno', popularity: 'any', count: 12 });
    expect(prompt).toContain('{"description":{"summary"');
    expect(prompt.indexOf('"description"')).toBeLessThan(prompt.indexOf('"picks":[{'));
    expect(Object.keys(picksSchema({ text: 'rock chileno', popularity: 'any', count: 12 }).properties as object)[0]).toBe('description');
  });

  it('PicksReader emite la descripción al cerrarse su objeto, antes que las canciones', () => {
    const events: string[] = [];
    const reader = new PicksReader(
      () => events.push('meta'),
      (p) => events.push(`pick:${p.artist}`),
      (_, story) => events.push(`desc:${story.split('\n\n').length}`),
    );
    // Troceado en cualquier sitio: la descripción solo sale entera y una vez.
    const text = desc + rest + pick(1) + ',' + pick(2) + ']}';
    for (let i = 0; i < text.length; i += 9) reader.push(text.slice(i, i + 9));
    expect(events).toEqual(['desc:3', 'meta', 'pick:Banda 1', 'pick:Banda 2']);
    expect(reader.story).toBe('Resumen claro.\n\nSonido oscuro.\n\nContexto porteño.');
  });

  it('si el texto se corta a media descripción conserva los párrafos ya cerrados', () => {
    const reader = new PicksReader();
    reader.push('{"description":{"summary":"Resumen \\"claro\\".","sound":"Sonido a medi');
    expect(reader.story).toBe('');
    expect(reader.partialStory()).toBe('Resumen "claro".');
    const none = new PicksReader();
    none.push('{"description":{"summary":"sin cerrar');
    expect(none.partialStory()).toBe('');
  });

  it('entiende también la descripción al final (orden antiguo) sin emitirla dos veces', () => {
    const onDescription = vi.fn();
    const reader = new PicksReader(undefined, undefined, onDescription);
    reader.push('{' + rest + pick(1) + '],"description":{"summary":"Final.","sound":"","context":""}}');
    expect(onDescription).toHaveBeenCalledTimes(1);
    expect(reader.story).toBe('Final.');
  });

  it('no descarta el objeto raíz ante un salto de línea literal en title o interpretation', () => {
    const reader = new PicksReader();
    reader.push(
      '{"title":"Post-punk\\nde Chile","interpretation":"Línea uno\nLínea dos","location":{"countries":["CL"],"regions":["Valparaíso"]},"queries":["post punk chile"],"avoid":[],"picks":[{"artist":"Diavol Strâin","title":"Demencia","year":"2018"}]}'.replace(
        'Post-punk\\nde Chile',
        'Post-punk\nde Chile',
      ),
    );
    expect(reader.picks).toHaveLength(1);
    expect(reader.picks[0].artist).toBe('Diavol Strâin');
    expect(reader.meta?.title).toBe('Post-punk\nde Chile');
    expect(reader.meta?.interpretation).toBe('Línea uno\nLínea dos');
  });

  it('fusiona metadatos emitidos después de "picks" al cerrar el objeto raíz', () => {
    const metas: PicksMeta[] = [];
    const reader = new PicksReader((m) => metas.push(m));
    const json =
      '{"picks":[{"artist":"Los Mirlos","title":"Sonido amazónico"}],' +
      '"title":"Cumbia amazónica",' +
      '"interpretation":"Guitarras psicodélicas de la selva",' +
      '"location":{"countries":["PE"],"regions":["Loreto"]},' +
      '"queries":["cumbia amazonica 70s"],' +
      '"avoid":["remix"]}';
    reader.push(json);
    expect(reader.picks).toHaveLength(1);
    expect(reader.meta).toEqual({
      title: 'Cumbia amazónica',
      interpretation: 'Guitarras psicodélicas de la selva',
      countries: ['PE'],
      regions: ['Loreto'],
      queries: ['cumbia amazonica 70s'],
      avoid: ['remix'],
    });
    expect(metas.at(-1)).toEqual(reader.meta);
  });

  it('tope de canciones: la IA propone hasta 30, el lector admite 50 y el trabajo hasta 50', () => {
    expect(picksToAsk(20)).toBe(23);
    expect(picksToAsk(50)).toBe(30);
    expect(picksToAsk(1)).toBe(6);
    const reader = new PicksReader();
    reader.push(desc + rest + Array.from({ length: 60 }, (_, i) => pick(i)).join(',') + ']}');
    expect(reader.picks).toHaveLength(50);
    expect(sanitizeJob({ task: 'picks', input: { text: 'x', popularity: 'any', count: 50 } })).toMatchObject({ input: { count: 50 } });
    expect(sanitizeJob({ task: 'picks', input: { text: 'x', popularity: 'any', count: 500 } })).toMatchObject({ input: { count: 50 } });
    expect(sanitizeJob({ task: 'picks', input: { text: 'x', popularity: 'any', count: 2 } })).toMatchObject({ input: { count: 5 } });
  });

  it('«formadas en los 80» usa la década como año de formación y no como publicación', () => {
    const formed = buildPicksPrompt({ text: 'bandas chilenas formadas en los 80', decade: '1980', popularity: 'any', count: 12 });
    expect(formed).toContain('Proyectos que empezaron en 1980–1989');
    expect(formed).not.toContain('Primera publicación');
    const released = buildPicksPrompt({ text: 'bandas chilenas de los 80', decade: '1980', popularity: 'any', count: 12 });
    expect(released).toContain('Primera publicación en 1980–1989');
    expect(released).not.toContain('Proyectos que empezaron');
    // Con años escritos manda lo escrito.
    const written = buildPicksPrompt({ text: 'bandas formadas entre 1984 y 1988', popularity: 'any', count: 12 });
    expect(written).toContain('Proyectos que empezaron en 1984–1988');
    expect(written).not.toContain('Primera publicación');
  });
});

describe('plazos de la IA por proveedor', () => {
  it('las CLI tienen más margen que las API y el total crece con la cantidad', () => {
    const claude = picksBudget('claude', 20);
    const api = picksBudget('gateway', 20);
    expect(claude.firstMs!).toBeGreaterThan(api.firstMs!);
    expect(claude.idleMs!).toBeGreaterThan(api.idleMs!);
    expect(claude.totalMs).toBeGreaterThan(api.totalMs);
    expect(picksBudget('claude', 50).totalMs).toBeGreaterThan(picksBudget('claude', 10).totalMs);
    expect(picksBudget('claude', 50).totalMs).toBeLessThanOrEqual(145_000);
  });

  it('Codex no entrega por partes: solo cuenta el total', () => {
    expect(picksBudget('chatgpt', 20)).toMatchObject({ firstMs: null, idleMs: null });
    expect(picksBudget('chatgpt', 20).totalMs).toBeGreaterThanOrEqual(100_000);
  });

  it('en las CLI, con cualquier esfuerzo y cantidad, el total no pasa del margen bajo RUN_TIMEOUT', () => {
    for (const provider of ['claude', 'gemini', 'chatgpt'] as const) {
      for (const effort of ['low', 'high', 'xhigh', 'max']) {
        for (const count of [20, 34, 50]) {
          const { totalMs, firstMs } = picksBudget(provider, count, effort);
          expect(totalMs).toBeLessThanOrEqual(TOTAL_CAP_MS);
          expect(totalMs).toBeLessThan(RUN_TIMEOUT_MS);
          // El primer fragmento nunca vence después del total.
          if (firstMs) expect(firstMs).toBeLessThan(totalMs);
        }
      }
    }
    expect(picksBudget('chatgpt', 50, 'max').totalMs).toBe(TOTAL_CAP_MS);
  });

  it('Ollama (local) conserva su tope propio de 240 s, con el esfuerzo dentro', () => {
    expect(picksBudget('ollama', 20).totalMs).toBe(160_000);
    expect(picksBudget('ollama', 50, 'max').totalMs).toBe(240_000);
    for (const effort of ['high', 'xhigh', 'max']) expect(picksBudget('ollama', 50, effort).totalMs).toBeLessThanOrEqual(240_000);
  });

  it('un razonamiento alto da más tiempo al primer texto', () => {
    expect(picksBudget('claude', 20, 'high').firstMs!).toBeGreaterThan(picksBudget('claude', 20, 'low').firstMs!);
  });
});

describe('monitor de uso: motivos de fallo', () => {
  it('cuenta los fallos por motivo (los antiguos sin motivo son «error»)', () => {
    const base = { at: 1, provider: 'claude' as const, task: 'picks' as const, input: 0, output: 0, ms: 1 };
    const entries: UsageEntry[] = [
      { ...base, ok: true },
      { ...base, ok: false, failure: 'first' },
      { ...base, ok: false, failure: 'first' },
      { ...base, ok: false, failure: 'empty' },
      { ...base, ok: false },
    ];
    expect(failuresByKind(entries)).toEqual({ first: 2, empty: 1, error: 1 });
  });
});
