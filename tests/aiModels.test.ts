import { describe, expect, it } from 'vitest';
import { agyModelId, cliArgs, effortChoices, modelChoices, modelLabel, parseAgyModels, readableDetail, rejectedModel, resolveChoice, splitAgyModel } from '@shared/aiModels';

describe('modelos de IA', () => {
  it('nombra los modelos de forma legible', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(modelLabel('claude-haiku-4-5-20251001')).toBe('Claude Haiku 4.5');
    expect(modelLabel('anthropic/claude-sonnet-5.5')).toBe('Claude Sonnet 5.5');
    expect(modelLabel('gemini-3.1-pro-preview')).toBe('Gemini 3.1 Pro (vista previa)');
    expect(modelLabel('gemini-2.5-flash-lite')).toBe('Gemini 2.5 Flash-Lite');
    expect(modelLabel('models/gemini-3-flash')).toBe('Gemini 3 Flash');
    expect(modelLabel('gpt-5.6-terra')).toBe('GPT-5.6 Terra');
    expect(modelLabel('llama3.2:latest')).toBe('Llama3.2');
    expect(modelLabel(undefined)).toBeUndefined();
  });

  it('modelo y razonamiento se traducen a las opciones de cada herramienta, y nada más', () => {
    expect(cliArgs('claude', { model: 'opus', effort: 'high' })).toEqual(['--model', 'opus', '--effort', 'high']);
    expect(cliArgs('claude', { model: 'claude-sonnet-5-5', effort: '' })).toEqual(['--model', 'claude-sonnet-5-5']);
    expect(cliArgs('chatgpt', { model: 'gpt-5.6-terra', effort: 'low' })).toEqual(['-m', 'gpt-5.6-terra', '-c', 'model_reasoning_effort=low']);
    // Automático o cualquier otro texto: sin argumentos.
    expect(cliArgs('claude', {})).toEqual([]);
    expect(cliArgs('claude', { model: '--dangerously-skip-permissions', effort: 'turbo' })).toEqual([]);
    expect(cliArgs('chatgpt', { model: 'a b; rm', effort: 'max' })).toEqual([]);
  });

  it('todas las IA ofrecen los mismos dos selectores', () => {
    const claude = { id: 'claude' as const };
    expect(modelChoices(claude).map((m) => m.id)).toEqual(['', 'fable', 'opus', 'sonnet', 'haiku']);
    expect(effortChoices(claude, 'sonnet').map((e) => e.id)).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(effortChoices({ id: 'ollama', models: ['gpt-oss:20b'] }, '').map((e) => e.id)).toEqual(['', 'off', 'low', 'medium', 'high']);
    expect(effortChoices({ id: 'ollama', models: ['llama3.2'] }, '').map((e) => e.id)).toEqual(['', 'off', 'on']);
    // Lo recomendado si no se eligió nada; lo que ya no existe vuelve a «Automático».
    expect(resolveChoice(claude, undefined)).toEqual({ model: 'sonnet', effort: 'low' });
    expect(resolveChoice({ id: 'ollama', models: ['llama3.2'] }, { model: 'borrado', effort: 'high' })).toEqual({ model: '', effort: '' });
  });

  it('Antigravity: modelo + nivel → el identificador exacto de tu cuenta', () => {
    const catalog = ['gemini-3.1-pro-high', 'gemini-3.1-pro-low', 'gemini-3-flash'];
    expect(splitAgyModel('gemini-3.1-pro-high')).toEqual({ id: 'gemini-3.1-pro-high', base: 'gemini-3.1-pro', effort: 'high' });
    expect(agyModelId({ model: 'gemini-3.1-pro', effort: 'low' }, catalog)).toBe('gemini-3.1-pro-low');
    expect(agyModelId({ model: 'gemini-3-flash', effort: 'high' }, catalog)).toBe('gemini-3-flash');
    expect(agyModelId({ model: 'gemini-9', effort: '' }, catalog)).toBeUndefined();
    const gemini = { id: 'gemini' as const, models: catalog };
    expect(modelChoices(gemini).map((m) => m.id)).toEqual(['', 'gemini-3.1-pro', 'gemini-3-flash']);
    expect(effortChoices(gemini, 'gemini-3.1-pro').map((e) => e.id)).toEqual(['', 'high', 'low']);
  });
});

describe('Antigravity (Gemini en el escritorio)', () => {
  it('toma los identificadores de `agy models`, sea tabla o JSON', () => {
    const table = `MODEL                      NAME
gemini-3.1-pro-high        Gemini 3.1 Pro (High)
gemini-3.8-flash-medium    Gemini 3.8 Flash (Medium)
claude-sonnet-5-5-low      Claude Sonnet 5.5 (Low)
gemini-3.1-pro-high        (repetido)`;
    expect(parseAgyModels(table)).toEqual(['gemini-3.1-pro-high', 'gemini-3.8-flash-medium', 'claude-sonnet-5-5-low']);
    expect(parseAgyModels('[{"slug":"gemini-4-argon-high"}]')).toEqual(['gemini-4-argon-high']);
    // Solo nombres «bonitos» o un error: nada que elegir.
    expect(parseAgyModels('Gemini 3.1 Pro (High)\nPlease sign in')).toEqual([]);
  });

  it('nombra el modelo sin su nivel de esfuerzo', () => {
    expect(modelLabel('gemini-3.1-pro-high')).toBe('Gemini 3.1 Pro');
    expect(modelLabel('claude-sonnet-5-5-low')).toBe('Claude Sonnet 5.5');
  });
});

describe('errores de las herramientas', () => {
  const codex =
    '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.2-sol\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}';

  it('saca el mensaje útil de un error envuelto en JSON', () => {
    expect(readableDetail(codex)).toBe("The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.");
    expect(readableDetail('  Invalid API key · Please run /login ')).toBe('Invalid API key · Please run /login');
  });

  it('reconoce cuando tu plan de ChatGPT no incluye el modelo', () => {
    expect(rejectedModel(codex)).toBe('gpt-6.2-sol');
    expect(rejectedModel('model_not_found')).toBe('');
    expect(rejectedModel('rate limit reached')).toBeNull();
  });
});

describe('mientras inicias sesión', () => {
  // «Cannot read properties of undefined (reading 'id')»: Ajustes se caía al conectar Gemini, aún sin lista de modelos.
  it.each(['claude', 'chatgpt', 'gemini', 'ollama', 'geminiKey', 'gateway', 'groq', 'openrouter', 'mistral', 'deepseek'] as const)('%s sin modelos conocidos no deja huecos en las listas', (id) => {
    for (const models of [undefined, [], ['modelo-raro-ultra', 'gemini-3.1-pro-none']]) {
      const provider = { id, models };
      for (const model of ['', 'modelo-raro-ultra', 'gemini-3.1-pro']) expect(effortChoices(provider, model).every((e) => e?.label)).toBe(true);
      expect(modelChoices(provider).every((m) => m?.label)).toBe(true);
      expect(() => resolveChoice(provider, { model: 'gemini-3.1-pro', effort: 'none' })).not.toThrow();
    }
  });
});
