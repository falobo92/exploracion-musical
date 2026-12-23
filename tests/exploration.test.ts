import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { runExploration } from '@/lib/exploreRun';
import { runAi } from '@/lib/ai';
import { useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useAiUsage } from '@/stores/aiUsage';
import { cacheClear } from '@/lib/cache';
import { bridge } from '@/platform/bridge';

/** El oyente de fragmentos que registra lib/ai (una sola vez por módulo). */
const delta = vi.hoisted(() => ({ emit: (_: { id: string; text: string }) => {} }));

vi.mock('@/platform/device', () => ({ device: 'desktop' }));
vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    ai: { onDelta: vi.fn((cb: (d: { id: string; text: string }) => void) => { delta.emit = cb; }), cancel: vi.fn(async () => {}), run: vi.fn() },
    knowledge: { summary: vi.fn(async () => null) },
    ytm: {
      search: vi.fn(async (q: string) => q === 'Candelabro Angel' ?
        [{ artist: 'Candelabro', title: 'Angel', year: '2025', id: 'yt:1', videoId: '1', kind: 'song' }] : []),
      searchPlaylists: async () => [],
    },
    musicbrainz: {
      artists: async () => [],
      identify: async () => ({ candelabro: [{ name: 'Candelabro', type: 'Group', countryCode: 'CL', begin: '2021', tags: ['rock'], score: 100 }] }),
    },
  },
  errorMessage: (err: Error) => err.message,
  isLoginError: () => false,
}));

const criteria = { ...EMPTY_CRITERIA, text: 'bandas chilenas de rock emergente entre 2024 y 2026', popularity: 'any' as const };
beforeEach(async () => {
  vi.clearAllMocks();
  // Las respuestas de la IA se guardan: cada prueba repite el mismo pedido y necesita empezar de cero.
  await cacheClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useAccounts.setState({ ai: { providers: [{ id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] } });
  useSettings.setState({ aiProvider: 'chatgpt', aiChoices: { chatgpt: { model: 'retirado', effort: 'low' } } });
  useAiUsage.getState().clear();
});

/** Cambia la IA activa (Claude hace streaming; Codex entrega todo de una vez). */
function useProvider(id: 'claude' | 'chatgpt') {
  useAccounts.setState({ ai: { providers: [{ id, label: id === 'claude' ? 'Claude' : 'ChatGPT', installed: true, signedIn: true, models: ['modelo'] }] } });
  useSettings.setState({ aiProvider: id, aiChoices: { [id]: { model: '', effort: 'low' } } });
}
const streamId = () => vi.mocked(bridge.ai.run).mock.calls.at(-1)![3] as string;
const lastUsage = () => useAiUsage.getState().entries.at(-1);
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('hace una sola llamada con el modelo disponible y basa la nota en las canciones aceptadas', async () => {
  const text = [
    { t: 'meta', title: 'Rock de Chile', interpretation: 'Años 2020', countries: ['AR'] },
    { t: 'pick', artist: 'Candelabro', title: 'Angel', year: '2025', country: 'CL' },
    { t: 'pick', artist: 'Veterano', title: 'Antigua', year: '1976', country: 'CL' },
    { t: 'note', story: 'La escena independiente de Santiago.' },
  ].map((o) => JSON.stringify(o)).join('\n');
  vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text, model: 'modelo', ms: 10 });
  const { tracks, note } = await runExploration(criteria);
  expect(bridge.ai.run).toHaveBeenCalledTimes(1);
  expect(bridge.ai.run).toHaveBeenCalledWith(expect.objectContaining({ task: 'picks' }), 'chatgpt', { model: '', effort: 'low' }, expect.any(String));
  expect(tracks).toHaveLength(1);
  expect(note.story).toBe('La escena independiente de Santiago.');
  expect(note.countries).toEqual(['CL']);
  expect(note.interpretation).toContain('2024–2026');
  expect(note.storyStatus).toBe('done');
});

it('un modelo atascado se cancela sin esperar el cierre del proceso', async () => {
  vi.useFakeTimers();
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  // ChatGPT (Codex) responde de una vez: solo cuenta el total (2 min con 20 canciones).
  await vi.advanceTimersByTimeAsync(119_000);
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_001);
  const { tracks, note } = await result;
  expect(bridge.ai.cancel).toHaveBeenCalledTimes(1);
  expect(note.aiProblem).toContain('tardó demasiado');
  expect(note.storyStatus).toBe('none');
  expect(tracks).toEqual([]);
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'total', provider: 'chatgpt' });
});

function useGemini() {
  useAccounts.setState({ ai: { providers: [{ id: 'gemini', label: 'Gemini', installed: true, signedIn: true, models: ['gemini-helium-xhigh'] }] } });
  useSettings.setState({ aiProvider: 'gemini', aiChoices: { gemini: { model: 'gemini-helium', effort: 'xhigh' } } });
}

const iran = { task: 'picks' as const, input: { text: 'Música de Irán', country: 'IR', popularity: 'hidden' as const, count: 50, catalogCompletion: true } };

it('Gemini puede entregar todo al final y registra la latencia real', async () => {
  vi.useFakeTimers();
  useGemini();
  const text = '{"picks":[{"artist":"Keivan Saket","title":"Flight of Imagination"}]}';
  vi.mocked(bridge.ai.run).mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 120_000));
    return { text, model: 'gemini-helium-xhigh', ms: 120_000 };
  });
  const onText = vi.fn();
  const run = runAi(iran, { onText });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(await run).toMatchObject({ text });
  expect(onText).toHaveBeenCalledExactlyOnceWith(text);
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  expect(lastUsage()).toMatchObject({ ok: true, firstMs: 120_000 });
});

it('Gemini respeta el tope total incluso si envía texto al principio y después queda en silencio', async () => {
  vi.useFakeTimers();
  useGemini();
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const failure = expect(runAi(iran)).rejects.toMatchObject({ kind: 'total' });
  await vi.advanceTimersByTimeAsync(0);
  delta.emit({ id: streamId(), text: '{"description":' });
  await vi.advanceTimersByTimeAsync(144_999);
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await failure;
  expect(bridge.ai.cancel).toHaveBeenCalledExactlyOnceWith(streamId());
});

it('sin ningún fragmento a tiempo se corta por «primer fragmento» y se anota', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  await vi.advanceTimersByTimeAsync(39_000);
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_001);
  const { note } = await result;
  expect(note.aiProblem).toContain('no empezó a responder a tiempo');
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'first', provider: 'claude' });
});

it('un flujo que sigue escribiendo no se corta antes del total; el silencio sí', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  await vi.advanceTimersByTimeAsync(1);
  const id = streamId();
  // Un fragmento cada 15 s durante 60 s: pasa de largo el plazo del primer fragmento (40 s).
  for (let t = 0; t < 60_000; t += 15_000) {
    await vi.advanceTimersByTimeAsync(15_000);
    delta.emit({ id, text: ' ' });
  }
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  // Silencio: se corta a los 22 s, antes del total (100 s).
  await vi.advanceTimersByTimeAsync(22_001);
  const { note } = await result;
  expect(bridge.ai.cancel).toHaveBeenCalledTimes(1);
  expect(note.aiProblem).toContain('dejó de responder');
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'idle' });
  expect(lastUsage()!.firstMs).toBeGreaterThan(0);
});

it('un flujo activo llega hasta el total y entonces se corta', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  await vi.advanceTimersByTimeAsync(1);
  const id = streamId();
  // Total de Claude con 20 canciones: 100 s. Un fragmento cada 10 s lo mantiene vivo.
  for (let t = 0; t < 85_000; t += 10_000) {
    delta.emit({ id, text: ' ' });
    await vi.advanceTimersByTimeAsync(10_000);
  }
  expect(bridge.ai.cancel).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10_001);
  const { note } = await result;
  expect(note.aiProblem).toContain('tardó demasiado');
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'total' });
});

it('una lista vacía se avisa sin culpar a la conexión, y no cuenta como éxito', async () => {
  vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text: '{"picks":[],"queries":[]}', model: 'modelo', ms: 10 });
  const { note } = await runExploration(criteria);
  expect(note.aiProblem).toContain('no recordó canciones seguras');
  expect(note.aiEmpty).toBe(true);
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'empty', model: undefined });
});

it('si la IA no entrega canciones, su explicación no se muestra como interpretación', async () => {
  const text = JSON.stringify({
    title: 'Voces bajo la lluvia',
    interpretation: 'No incluyo selección de canciones porque no tengo verificados suficientes títulos.',
    picks: [],
  });
  vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text, model: 'modelo', ms: 10 });
  const { note } = await runExploration({ ...EMPTY_CRITERIA, text: 'post-punk chileno', popularity: 'any' as const });
  expect(note.aiProblem).toContain('no recordó canciones seguras');
  expect(note.title).not.toBe('Voces bajo la lluvia');
  expect(note.interpretation).not.toContain('No incluyo');
});

it('un texto que no es la selección es «formato inválido»', async () => {
  vi.mocked(bridge.ai.run).mockResolvedValueOnce({ text: 'Claro, aquí tienes unas canciones muy buenas.', model: 'modelo', ms: 10 });
  const { note } = await runExploration(criteria);
  expect(note.aiProblem).toContain('formato');
  expect(lastUsage()).toMatchObject({ ok: false, failure: 'invalid' });
});

it('una respuesta buena anota el modelo y el tiempo al primer fragmento', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  const text = JSON.stringify({ picks: [{ artist: 'Candelabro', title: 'Angel', year: '2025', country: 'CL' }], title: 'Rock', interpretation: '' });
  vi.mocked(bridge.ai.run).mockImplementationOnce(async () => {
    await new Promise((r) => setTimeout(r, 3_000));
    delta.emit({ id: streamId(), text });
    return { text, model: 'claude-sonnet-5-5', ms: 3_500 };
  });
  const run = runExploration(criteria);
  await vi.advanceTimersByTimeAsync(5_000);
  await run;
  expect(lastUsage()).toMatchObject({ ok: true, model: 'claude-sonnet-5-5', firstMs: 3_000 });
});

it('la descripción sale en cuanto se cierra, antes de las canciones', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  const stories: string[] = [];
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria, { onNote: (n) => n.story && stories.push(n.story) });
  await vi.advanceTimersByTimeAsync(1);
  delta.emit({ id: streamId(), text: '{"description":{"summary":"Escena de Santiago.","sound":"Guitarras.","context":"Años 2020."},"title":"Ro' });
  expect(stories.at(-1)).toBe('Escena de Santiago.\n\nGuitarras.\n\nAños 2020.');
  // El flujo se corta: la descripción ya escrita se conserva junto al aviso.
  await vi.advanceTimersByTimeAsync(22_001);
  const { note } = await result;
  expect(note.aiProblem).toContain('dejó de responder');
  expect(note.story).toContain('Escena de Santiago.');
  expect(note.source).toMatchObject({ kind: 'ai' });
});

it('si el texto se corta a mitad de un párrafo se guardan los párrafos ya cerrados', async () => {
  vi.useFakeTimers();
  useProvider('claude');
  vi.mocked(bridge.ai.run).mockImplementationOnce(() => new Promise(() => {}));
  const result = runExploration(criteria);
  await vi.advanceTimersByTimeAsync(1);
  delta.emit({ id: streamId(), text: '{"description":{"summary":"Primer párrafo.","sound":"Segundo a med' });
  await vi.advanceTimersByTimeAsync(22_001);
  const { note } = await result;
  expect(note.story).toContain('Primer párrafo.');
  expect(note.story).not.toContain('Segundo');
});

it('si la IA falla en una búsqueda general, la nota cae a Wikipedia y se conserva el aviso', async () => {
  vi.mocked(bridge.knowledge.summary).mockResolvedValue({ title: 'Rock chileno', extract: 'El rock chileno nació en los años sesenta.', url: 'https://es.wikipedia.org/wiki/Rock_chileno' } as never);
  vi.mocked(bridge.ai.run).mockRejectedValueOnce(new Error('ChatGPT no pudo responder'));
  const { note } = await runExploration({ ...EMPTY_CRITERIA, text: 'rock chileno', popularity: 'any' as const });
  expect(note.aiProblem).toContain('no pudo responder');
  expect(note.story).toContain('El rock chileno nació');
  expect(note.source).toMatchObject({ kind: 'wikipedia' });
  expect(note.storyStatus).toBe('done');
});

it('no inicia una petición si ya se canceló', async () => {
  await expect(runAi({ task: 'picks', input: criteria }, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  expect(bridge.ai.run).not.toHaveBeenCalled();
});

it('Irán mantiene el objetivo de 50 canciones al permitir que los catálogos completen las propuestas de Gemini', async () => {
  useGemini();
  vi.mocked(bridge.ai.run).mockRejectedValueOnce(new Error('Gemini no respondió'));
  const { note } = await runExploration({ ...EMPTY_CRITERIA, popularity: 'hidden', countryCode: 'IR', count: 50 });
  expect(vi.mocked(bridge.ai.run).mock.calls[0][0]).toMatchObject({
    task: 'picks', input: { country: 'IR', popularity: 'hidden', count: 50, catalogCompletion: true },
  });
  expect(note.aiProblem).toBe('Gemini no respondió');
});

it('conserva la escena y su ficha de MusicBrainz si la búsqueda complementaria falla', async () => {
  bridge.knowledge.scene = async () => [];
  try {
    vi.spyOn(bridge.musicbrainz, 'artists').mockResolvedValueOnce([
      { id: 'escena', name: 'Candelabro', type: 'Group', countryCode: 'CL', begin: '2021', tags: ['rock'], score: 100 },
    ]);
    vi.mocked(bridge.ytm.search)
      .mockResolvedValueOnce([{ artist: 'Candelabro', title: 'Angel', year: '2025', id: 'yt:1', videoId: '1', kind: 'song' }])
      .mockRejectedValueOnce(new Error('Sin red'));
    vi.mocked(bridge.ai.run).mockRejectedValueOnce(new Error('Sin respuesta'));
    const { tracks, note } = await runExploration({ ...EMPTY_CRITERIA, text: 'rock chileno', popularity: 'any' });
    expect(tracks).toMatchObject([{ artist: 'Candelabro', countryCode: 'CL', aboutSource: 'musicbrainz' }]);
    expect(note.method).toContain('No pude conseguir más canciones');
    expect(note.strictCountries).toEqual(['CL']);
  } finally {
    delete bridge.knowledge.scene;
  }
});

it('explora Tropicália desde los filtros con Wikipedia si MusicBrainz devuelve 503, sin mostrar homónimos de la escena', async () => {
  useSettings.setState({ aiProvider: 'none' });
  bridge.knowledge.scene = vi.fn(async () => [
    { name: 'Os Brazões', title: 'Os Brazões', url: 'https://pt.wikipedia.org/wiki/Os_Braz%C3%B5es', lang: 'pt' as const },
  ]);
  const genuine = { id: 'yt:br1', videoId: 'br1', artist: 'Os Brazões', title: 'Carolina, Carol Bela', kind: 'song' as const, views: 2400 };
  const unrelated = { id: 'yt:br2', videoId: 'br2', artist: 'Jazzy Coffee Shop', title: 'Tropicália Café', kind: 'song' as const, views: 132 };
  try {
    vi.spyOn(bridge.musicbrainz, 'artists').mockRejectedValue(new Error('503'));
    vi.spyOn(bridge.musicbrainz, 'identify').mockRejectedValue(new Error('503'));
    vi.mocked(bridge.ytm.search).mockImplementation(async (q) => q === genuine.artist ? [genuine] : [unrelated]);
    const partials: string[][] = [];
    const { tracks, note } = await runExploration(
      { ...EMPTY_CRITERIA, countryCode: 'BR', scene: 'Tropicália', count: 50 },
      { fresh: true, onPartial: (p) => partials.push(p.map((t) => t.id)) },
    );
    expect(bridge.knowledge.scene).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'BR', genre: 'tropicália' }));
    // El estilo consta y solo falta el país: se ofrece por confirmar, nunca como comprobada.
    expect(tracks).toMatchObject([{ id: genuine.id, countryHint: 'BR', countryUnchecked: true, evidence: { status: 'partial' } }]);
    expect(partials.flat()).not.toContain(genuine.id);
    expect(partials.flat()).not.toContain(unrelated.id);
    expect(note).toMatchObject({ sceneSources: ['Wikipedia'], strictCountries: ['BR'], strictGenres: ['tropicália', 'tropicalismo'] });
    expect(note.method).toContain('Encontré 1 de 50');
    expect(bridge.ai.run).not.toHaveBeenCalled();
  } finally {
    delete bridge.knowledge.scene;
  }
});
