import { describe, expect, it } from 'vitest';
import { effortLabel, modelLabel, parseAgyModels, readableDetail, rejectedModel, tierArgs } from '@shared/aiModels';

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

  it('cada nivel se traduce a la opción de cada herramienta, y nada más', () => {
    expect(tierArgs('claude', 'best')).toEqual(['--model', 'opus']);
    expect(tierArgs('claude', 'fast')).toEqual(['--model', 'haiku']);
    expect(tierArgs('chatgpt', 'best')).toEqual(['-c', 'model_reasoning_effort=high']);
    // Automático o cualquier otro texto: sin argumentos.
    expect(tierArgs('claude', '')).toEqual([]);
    expect(tierArgs('claude', '--dangerously-skip-permissions')).toEqual([]);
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

  it('nombra el modelo y su esfuerzo por separado', () => {
    expect(modelLabel('gemini-3.1-pro-high')).toBe('Gemini 3.1 Pro');
    expect(effortLabel('gemini-3.1-pro-high')).toBe('a fondo');
    expect(modelLabel('claude-sonnet-5-5-low')).toBe('Claude Sonnet 5.5');
    expect(effortLabel('claude-sonnet-5-5-low')).toBe('rápido');
    expect(effortLabel('gemini-4-argon')).toBeUndefined();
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
