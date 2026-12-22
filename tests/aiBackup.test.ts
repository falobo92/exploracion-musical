import { beforeEach, describe, expect, it, vi } from 'vitest';
import { thinkFilter } from '@shared/aiApi';
import { chooseAi, lockedOn } from '@shared/aiDevices';
import type { AiProviderStatus } from '@shared/types';

const { bridge } = vi.hoisted(() => ({
  bridge: { ai: { run: vi.fn(), status: vi.fn(), cancel: vi.fn(async () => undefined), onDelta: vi.fn(() => () => undefined) } },
}));
vi.mock('@/platform/device', () => ({ device: 'desktop' }));
vi.mock('@/platform/bridge', () => ({ bridge, errorMessage: String, isDesktop: true, hasAccounts: true, isLoginError: () => false }));

const { aiChain, runAi } = await import('@/lib/ai');
const { benchProvider, BENCH_REQUESTS } = await import('@/lib/aiBench');
const { useAccounts } = await import('@/stores/accounts');
const { useSettings } = await import('@/stores/settings');

const provider = (id: AiProviderStatus['id'], signedIn = true): AiProviderStatus => ({ id, label: id, installed: true, signedIn });
const providers = [provider('geminiKey'), provider('groq'), provider('openrouter', false), provider('deepseek'), provider('claude')];
const job = { task: 'ask' as const, input: { artist: 'a', title: 't', question: '¿quién?' } };
const tried = () => bridge.ai.run.mock.calls.map((call) => call[1]);

beforeEach(() => {
  bridge.ai.run.mockReset();
  bridge.ai.status.mockReset();
  useAccounts.setState({ ai: { providers } });
  useSettings.setState({ aiProvider: 'geminiKey', aiBackup: true });
});

it('una comprobación de cuentas anterior no deshace el estado actualizado de la clave', async () => {
  let completeOld!: (status: { providers: AiProviderStatus[] }) => void;
  bridge.ai.status
    .mockImplementationOnce(() => new Promise((resolve) => { completeOld = resolve; }))
    .mockResolvedValueOnce({ providers: [provider('groq')] });
  const earlier = useAccounts.getState().refreshAi();
  await useAccounts.getState().refreshAi();
  completeOld({ providers: [provider('groq', false)] });
  await earlier;
  expect(useAccounts.getState().ai.providers).toEqual([provider('groq')]);
});

describe('respaldo con claves gratuitas', () => {
  it('solo entran las gratuitas conectadas: nunca una de pago ni una CLI', () => {
    expect(aiChain(providers[0]).map((p) => p.id)).toEqual(['geminiKey', 'groq']);
    expect(aiChain(providers[3]).map((p) => p.id)).toEqual(['deepseek', 'geminiKey', 'groq']);
    expect(aiChain(providers[4]).map((p) => p.id)).toEqual(['claude', 'geminiKey', 'groq']);
    // Un modelo local se eligió para que nada salga del equipo.
    expect(aiChain(provider('ollama')).map((p) => p.id)).toEqual(['ollama']);
    useSettings.setState({ aiBackup: false });
    expect(aiChain(providers[0]).map((p) => p.id)).toEqual(['geminiKey']);
  });

  it('si la elegida falla antes de escribir, responde la siguiente', async () => {
    bridge.ai.run.mockRejectedValueOnce(new Error('sin cupo')).mockResolvedValueOnce({ text: 'Respuesta', model: 'm', ms: 5 });
    const result = await runAi(job);
    expect(result.provider.id).toBe('groq');
    expect(tried()).toEqual(['geminiKey', 'groq']);
  });

  it('prueba el respaldo si la respuesta es ilegible y todavía no se mostró ningún texto', async () => {
    const picks = { task: 'picks' as const, input: { text: 'chicha', popularity: 'any' as const, count: 10 } };
    bridge.ai.run
      .mockResolvedValueOnce({ text: 'Respuesta ilegible', ms: 10 })
      .mockResolvedValueOnce({ text: '{"picks":[{"artist":"Los Mirlos","title":"Sonido amazónico"}]}', ms: 5 });
    expect((await runAi(picks)).provider.id).toBe('groq');
    expect(tried()).toEqual(['geminiKey', 'groq']);
  });

  it('no mezcla el texto ya mostrado con otra respuesta', async () => {
    const picks = { task: 'picks' as const, input: { text: 'chicha', popularity: 'any' as const, count: 10 } };
    const onText = vi.fn();
    bridge.ai.run.mockResolvedValueOnce({ text: 'Respuesta ilegible', ms: 10 });
    await expect(runAi(picks, { onText })).rejects.toThrow(/formato/);
    expect(onText).toHaveBeenCalledWith('Respuesta ilegible');
    expect(tried()).toEqual(['geminiKey']);
  });

  it('investigar escenas en la web no cae en una IA con clave: no sabe hacerlo', async () => {
    useSettings.setState({ aiProvider: 'claude' });
    bridge.ai.run.mockRejectedValueOnce(new Error('sin sesión'));
    await expect(runAi({ task: 'scene', input: { genre: 'cueca', country: 'CL' } })).rejects.toThrow('sin sesión');
    expect(tried()).toEqual(['claude']);
  });

  it('si fallan todas, se ve el último error', async () => {
    bridge.ai.run.mockRejectedValueOnce(new Error('uno')).mockRejectedValueOnce(new Error('dos'));
    await expect(runAi(job)).rejects.toThrow('dos');
  });
});

describe('comparar modelos', () => {
  const song = { id: 'yt:1', source: 'ytm', title: 'Sonido amazónico', artist: 'Los Mirlos' };
  const text = '{"picks":[{"artist":"Los Mirlos","title":"Sonido amazónico"},{"artist":"Los Inventados","title":"Nunca existió"}]}';

  it('cuenta cuántas canciones propuestas existen', async () => {
    const result = await benchProvider({
      ask: async () => ({ text, model: 'modelo', ms: 2000 }),
      search: async () => [song as never],
    });
    expect(result).toMatchObject({ answered: BENCH_REQUESTS.length, proposed: 2 * BENCH_REQUESTS.length, found: BENCH_REQUESTS.length, ms: 2000 });
  });

  it('sin cupo deja de insistir', async () => {
    const ask = vi.fn(async () => Promise.reject(new Error('Se acabó el cupo de Groq por ahora.')));
    const result = await benchProvider({ ask, search: async () => [] });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ answered: 0, error: 'Se acabó el cupo de Groq por ahora.' });
  });
});

describe('razonamiento de los modelos abiertos', () => {
  it('quita <think> aunque llegue partido', () => {
    const filter = thinkFilter();
    const out = ['<thi', 'nk>no {esto}</th', 'ink>{"a":', '1} <', 'b'].map((p) => filter.push(p)).join('') + filter.end();
    expect(out).toBe('{"a":1} <b');
  });
});

describe('qué IA conviene en cada aparato', () => {
  const all = [...providers, provider('ollama'), provider('gateway')];
  const pick = (device: 'desktop' | 'web' | 'phone', preferred = '', list = all) => chooseAi(list, preferred, device)?.id ?? null;

  it('automática: tus cuentas en el computador, tus claves gratis en lo demás', () => {
    expect(pick('desktop')).toBe('claude');
    expect(pick('web')).toBe('geminiKey');
    expect(pick('phone')).toBe('geminiKey');
    expect(pick('phone', 'none')).toBeNull();
  });

  it('lo que el aparato no puede usar está bloqueado, aunque lo hubieras elegido', () => {
    expect(pick('phone', 'claude')).toBe('geminiKey');
    expect(pick('phone', 'ollama', [provider('ollama')])).toBeNull();
    expect(pick('desktop', 'gateway', [provider('gateway')])).toBeNull();
    expect(lockedOn('phone', 'claude')).toMatch(/computador/);
    expect(lockedOn('desktop', 'claude')).toBeNull();
  });

  it('la que cobra no entra sola, pero se respeta si la eliges; la que falla cede el paso', () => {
    expect(pick('desktop', '', [provider('deepseek')])).toBeNull();
    expect(pick('desktop', 'deepseek')).toBe('deepseek');
    expect(pick('web', '', [{ ...provider('geminiKey'), error: 'clave rechazada' }, provider('groq')])).toBe('groq');
  });
});
