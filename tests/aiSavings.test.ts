import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PicksReader, buildPicksPrompt, cacheableAnswer, jobKey, sanitizeJob, schemaFor, type PicksInput } from '@shared/aiTasks';
import type { AiProviderStatus } from '@shared/types';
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

const { bridge, captureEmit, emitDelta } = vi.hoisted(() => {
  let listener: ((event: { id: string; text: string }) => void) | undefined;
  return {
    bridge: {
      ai: {
        run: vi.fn(),
        cancel: vi.fn(async () => undefined),
        onDelta: vi.fn((l: (event: { id: string; text: string }) => void) => { listener = l; return () => undefined; }),
      },
    },
    captureEmit: (l: (event: { id: string; text: string }) => void) => { listener = l; },
    emitDelta: (event: { id: string; text: string }) => listener?.(event),
  };
});
vi.mock('@/platform/device', () => ({ device: 'desktop' }));
vi.mock('@/platform/bridge', () => ({ bridge, errorMessage: String, isDesktop: true, hasAccounts: true, isLoginError: () => false }));

const { activeAi, runAi } = await import('@/lib/ai');
const { useAccounts } = await import('@/stores/accounts');
const { useSettings } = await import('@/stores/settings');
const { useAiUsage } = await import('@/stores/aiUsage');
const { clearQuota, isQuotaFailure, noteQuotaFailure, quotaBlockedUntil } = await import('@/lib/aiQuota');

describe('cupo: no se paga dos veces lo mismo', () => {
  // Modelos nuevos en cada prueba: el cupo agotado se recuerda por modelo.
  const provider = (id: AiProviderStatus['id']): AiProviderStatus => ({ id, label: id, installed: true, signedIn: true, models: [`modelo-${n}`, `otro-${n}`] });
  const songs = { text: '{"picks":[{"artist":"Los Mirlos","title":"Sonido amazónico"}]}', ms: 5 };
  const nothing = { text: '{"picks":[]}', ms: 5 };
  const quota = new Error('[UPSTREAM] Se acabó el cupo de Groq por ahora. Vuelve a intentar en un rato.');
  // Cada prueba pide algo distinto: la caché vive en el módulo.
  let n = 0;
  const picks = (more: Partial<PicksInput> = {}, text = `chicha ${n}`) => ({ task: 'picks' as const, input: { text, popularity: 'any' as const, count: 10, ...more } });
  const calls = () => bridge.ai.run.mock.calls.length;
  const tried = () => bridge.ai.run.mock.calls.map((call) => call[1]);
  const only = (model: string) => useSettings.setState({ aiProvider: 'groq', aiBackup: false, aiChoices: { groq: { model } } });
  const backup = () => {
    const choice = { model: `modelo-${n}` };
    useSettings.setState({ aiProvider: 'geminiKey', aiBackup: true, aiChoices: { geminiKey: choice, groq: choice, openrouter: choice } });
  };
  /** Una respuesta que se entrega cuando la prueba quiera. */
  const pending = () => {
    let done!: (value: unknown) => void;
    bridge.ai.run.mockImplementationOnce(() => new Promise((resolve) => { done = resolve; }));
    return (value: unknown = songs) => done(value);
  };
  const started = () => vi.waitFor(() => expect(bridge.ai.run).toHaveBeenCalled());

  beforeEach(() => {
    n++;
    bridge.ai.run.mockReset().mockResolvedValue(songs);
    bridge.ai.cancel.mockClear();
    useAccounts.setState({ ai: { providers: [provider('groq'), provider('geminiKey'), provider('openrouter')] } });
    useAiUsage.getState().clear();
    // Limpia bloqueos globales (`provider:*`) de pruebas previas con reloj simulado.
    for (const id of ['groq', 'geminiKey', 'openrouter'] as const) clearQuota(id, `modelo-${n}`);
    only(`modelo-${n}`);
  });
  afterEach(() => vi.useRealTimers());

  it('repetir no llama, tampoco si cambian mayúsculas, tildes, espacios, evitados o enfoque', async () => {
    await runAi(picks({ avoidArtists: ['A'] }, `Chicha  Peruána ${n}`));
    const onText = vi.fn();
    const again = await runAi(picks({ avoidArtists: ['B'], angle: 'caras B' }, `chicha peruana ${n}`), { onText });
    expect(again.cached).toBe(true);
    expect(onText).toHaveBeenCalledExactlyOnceWith(songs.text);
    expect(calls()).toBe(1);
  });

  it('`fresh` llama y reemplaza lo guardado', async () => {
    await runAi(picks());
    const newer = { text: '{"picks":[{"artist":"Juaneco","title":"Vacilando"}]}', ms: 5 };
    bridge.ai.run.mockResolvedValueOnce(newer);
    await runAi(picks(), { fresh: true });
    expect((await runAi(picks())).text).toBe(newer.text);
    expect(calls()).toBe(2);
  });

  it('al azar, otra selección y «Para mí» no se guardan', async () => {
    for (const more of [{ variant: 1 }, { surprise: true }, { lean: true }]) {
      await runAi(picks(more));
      await runAi(picks(more));
    }
    expect(calls()).toBe(6);
  });

  it('pistas, citas y países se guardan cada uno su plazo; la prosa no', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const jobs = [
      [{ task: 'leads', input: { text: `cine ${n}`, count: 10 } }, 14],
      [{ task: 'doubts', input: { text: `cine ${n}`, items: [] } }, 30],
      [{ task: 'places', input: { artists: [{ name: `A${n}`, songs: [] }] } }, 60],
    ] as const;
    bridge.ai.run.mockResolvedValue({ text: '{"no":[]}', ms: 5 });
    for (const [job, days] of jobs) {
      vi.setSystemTime(0);
      const before = calls();
      await runAi(job as never);
      vi.setSystemTime(days * 86_400_000 - 1);
      await runAi(job as never);
      expect(calls()).toBe(before + 1);
      vi.setSystemTime(days * 86_400_000 + 1);
      await runAi(job as never);
      expect(calls()).toBe(before + 2);
    }
    bridge.ai.run.mockResolvedValue({ text: 'Claro, te ayudo.', ms: 5 });
    const prose = { task: 'leads' as const, input: { text: `prosa ${n}`, count: 10 } };
    const before = calls();
    await runAi(prose);
    await runAi(prose);
    expect(calls()).toBe(before + 2);
  });

  it('dos pedidos a la vez llaman una sola vez y el que llega tarde recibe lo ya escrito', async () => {
    bridge.ai.onDelta.mockImplementation((listener: (event: { id: string; text: string }) => void) => { captureEmit(listener); return () => undefined; });
    const finish = pending();
    const [one, two] = [vi.fn(), vi.fn()];
    const first = runAi(picks({ avoidArtists: ['A'] }), { onText: one });
    await started();
    // El oyente de fragmentos se registra una sola vez por módulo, en la primera llamada.
    emitDelta({ id: bridge.ai.run.mock.calls[0][3], text: '{"picks":[' });
    const second = runAi(picks({ avoidArtists: ['B'] }), { onText: two });
    finish();
    expect((await first).text).toBe((await second).text);
    expect(calls()).toBe(1);
    expect(two.mock.calls.at(-1)).toEqual([songs.text]);
    expect(one.mock.calls.at(-1)).toEqual([songs.text]);
  });

  it('cancelar uno no corta al otro; cancelar todos sí, sin guardar ni marcar cupo', async () => {
    const finish = pending();
    const gone = new AbortController();
    const first = runAi(picks(), { signal: gone.signal });
    const second = runAi(picks());
    await started();
    gone.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.ai.cancel).not.toHaveBeenCalled();
    finish();
    await expect(second).resolves.toMatchObject({ text: songs.text });

    n++;
    useAccounts.setState({ ai: { providers: [provider('groq')] } });
    only(`modelo-${n}`);
    bridge.ai.run.mockReset();
    const late = pending();
    const [a, b] = [new AbortController(), new AbortController()];
    const both = [runAi(picks(), { signal: a.signal }), runAi(picks(), { signal: b.signal })];
    await started();
    a.abort();
    b.abort();
    for (const run of both) await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(bridge.ai.cancel).toHaveBeenCalledTimes(1);
    late();
    bridge.ai.run.mockResolvedValue(songs);
    expect((await runAi(picks())).cached).toBeUndefined();
    expect(calls()).toBe(2);
  });

  it('sin cupo no vuelve a llamar; la espera se dobla y un éxito la borra', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    const ask = (question: string) => runAi({ task: 'ask', input: { artist: 'a', title: 't', question } });
    bridge.ai.run.mockRejectedValue(quota);
    await expect(ask('uno')).rejects.toBe(quota);
    await expect(ask('dos')).rejects.toMatchObject({ name: 'Error', kind: 'error', message: expect.stringContaining('sin cupo') });
    expect(calls()).toBe(1);
    vi.setSystemTime(2 * 60_000 + 1);
    await expect(ask('tres')).rejects.toBe(quota);
    vi.setSystemTime(5 * 60_000);
    await expect(ask('cuatro')).rejects.toThrow(/sin cupo/);
    expect(calls()).toBe(2);
    // Otro modelo tiene su propio cupo.
    only(`otro-${n}`);
    await expect(ask('cinco')).rejects.toBe(quota);
    only(`modelo-${n}`);
    vi.setSystemTime(40 * 60_000);
    bridge.ai.run.mockResolvedValue({ text: 'Respuesta', ms: 5 });
    await ask('seis');
    bridge.ai.run.mockRejectedValueOnce(quota);
    await expect(ask('siete')).rejects.toBe(quota);
    vi.setSystemTime(42 * 60_000 + 1);
    await expect(ask('ocho')).resolves.toMatchObject({ text: 'Respuesta' });
  });

  it('respeta la hora de reinicio informada y salta al respaldo sin llamar al agotado', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    backup();
    useAiUsage.getState().setLimits({ provider: 'geminiKey', at: 0, windows: [{ id: 'five_hour', label: '', usedPct: 100, resetsAt: 5 * 3600_000 }] });
    bridge.ai.run.mockRejectedValueOnce(quota);
    expect((await runAi(picks())).provider.id).toBe('groq');
    vi.setSystemTime(4 * 3600_000);
    expect((await runAi(picks({ variant: 1 }))).provider.id).toBe('groq');
    expect(tried()).toEqual(['geminiKey', 'groq', 'groq']);
  });

  it('el aviso de cupo sobrevive a recargar y tolera que no haya dónde guardar', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: () => undefined });
    vi.resetModules();
    const before = await import('@/lib/aiQuota');
    before.noteQuotaFailure('groq', 'm');
    vi.resetModules();
    expect((await import('@/lib/aiQuota')).quotaBlockedUntil('groq', 'm')).toBeGreaterThan(Date.now());
    vi.stubGlobal('localStorage', undefined);
    vi.resetModules();
    const bare = await import('@/lib/aiQuota');
    bare.noteQuotaFailure('groq', 'm');
    expect(bare.quotaBlockedUntil('groq', 'm')).toBeGreaterThan(Date.now());
    vi.unstubAllGlobals();
  });

  it('solo afirma cuándo vuelve el cupo si lo dijo el proveedor', async () => {
    const { quotaMessage } = await import('@/lib/aiQuota');
    expect(quotaMessage('Gemini', Date.now(), true)).toContain('Vuelve a estar disponible');
    expect(quotaMessage('Gemini', Date.now(), false)).toMatch(/No dijo hasta cuándo; volveré a probar/);
  });

  it('«no recuerdo canciones» no gasta el respaldo y se recuerda un día', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    backup();
    bridge.ai.run.mockResolvedValue(nothing);
    await expect(runAi(picks())).rejects.toMatchObject({ kind: 'empty' });
    const onText = vi.fn();
    await expect(runAi(picks(), { onText })).rejects.toThrow(/no recordó/);
    expect(onText).toHaveBeenCalledExactlyOnceWith(nothing.text);
    expect(tried()).toEqual(['geminiKey']);
    vi.setSystemTime(86_400_000 + 1);
    await expect(runAi(picks())).rejects.toThrow(/no recordó/);
    expect(calls()).toBe(2);
  });

  it('lo ilegible o en blanco pasa al respaldo una sola vez', async () => {
    backup();
    bridge.ai.run.mockResolvedValueOnce({ text: ' ', ms: 1 }).mockResolvedValueOnce({ text: 'ilegible', ms: 1 });
    await expect(runAi(picks())).rejects.toThrow(/formato/);
    expect(tried()).toEqual(['geminiKey', 'groq']);
  });

  it('sin onText, si el primer intento ya emitió texto y se corta por red o espera, no cae al respaldo', async () => {
    backup();
    bridge.ai.run.mockImplementationOnce(async (_job, _provider, _choice, streamId) => {
      emitDelta({ id: streamId, text: 'texto parcial emitido' });
      throw new Error('Tiempo agotado.');
    }).mockResolvedValueOnce(songs);
    await expect(runAi(picks())).rejects.toThrow(/Tiempo agotado/);
    expect(tried()).toEqual(['geminiKey']);
  });

  it('en Automático (model vacío) separa la caché cuando cambia el modelo por defecto del proveedor', async () => {
    useAccounts.setState({ ai: { providers: [{ id: 'groq', label: 'groq', installed: true, signedIn: true, models: [`auto-a-${n}`] }] } });
    useSettings.setState({ aiProvider: 'groq', aiBackup: false, aiChoices: { groq: { model: '' } } });
    const first = { text: '{"picks":[{"artist":"Los Mirlos","title":"A"}]}', ms: 5 };
    const second = { text: '{"picks":[{"artist":"Juaneco","title":"B"}]}', ms: 5 };
    bridge.ai.run.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    expect((await runAi(picks())).text).toBe(first.text);
    useAccounts.setState({ ai: { providers: [{ id: 'groq', label: 'groq', installed: true, signedIn: true, models: [`auto-b-${n}`] }] } });
    expect((await runAi(picks())).text).toBe(second.text);
    expect(calls()).toBe(2);
  });

  it('activeAi no devuelve una CLI bloqueada por cuota', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const claude: AiProviderStatus = { id: 'claude', label: 'Claude', installed: true, signedIn: true };
    const chatgpt: AiProviderStatus = { id: 'chatgpt', label: 'ChatGPT', installed: true, signedIn: true, models: ['gpt-5'] };
    useAccounts.setState({ ai: { providers: [claude, chatgpt] } });
    useSettings.setState({ aiProvider: 'claude', aiChoices: { claude: { model: 'sonnet', effort: 'low' } } });
    try {
      clearQuota('claude', 'sonnet');
      expect(activeAi()?.id).toBe('claude');
      noteQuotaFailure('claude', 'sonnet');
      expect(activeAi()?.id).toBe('chatgpt');

      // Si no queda otra IA conectada, devuelve null.
      useAccounts.setState({ ai: { providers: [claude] } });
      expect(activeAi()).toBeNull();
    } finally {
      clearQuota('claude', 'sonnet');
    }
  });

  it('reconoce "Too Many Requests" y bloquea provider:* cuando se agota una ventana global', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    expect(isQuotaFailure(new Error('[UPSTREAM] HTTP 500: Too Many Requests'))).toBe(true);

    try {
      clearQuota('claude', 'sonnet');
      // Ventana global `five_hour` agotada → bloquea todos los modelos del proveedor.
      useAiUsage.getState().setLimits({
        provider: 'claude',
        at: 1_000_000,
        windows: [{ id: 'five_hour', label: 'Sesión', usedPct: 100, resetsAt: 1_000_000 + 3600_000 }],
      });
      noteQuotaFailure('claude', 'sonnet');
      expect(quotaBlockedUntil('claude', 'haiku')).toBe(1_000_000 + 3600_000);
      expect(quotaBlockedUntil('claude', 'opus')).toBe(1_000_000 + 3600_000);

      // Si solo se agota una ventana específica de modelo, no bloquea otros modelos.
      clearQuota('claude', 'opus');
      useAiUsage.getState().setLimits({
        provider: 'claude',
        at: 1_000_000,
        windows: [{ id: 'seven_day_opus', label: 'Opus', usedPct: 100, resetsAt: 1_000_000 + 7200_000 }],
      });
      noteQuotaFailure('claude', 'opus');
      expect(quotaBlockedUntil('claude', 'opus')).toBe(1_000_000 + 7200_000);
      expect(quotaBlockedUntil('claude', 'sonnet')).toBeNull();
    } finally {
      clearQuota('claude', 'opus');
      clearQuota('claude', 'sonnet');
    }
  });
});
