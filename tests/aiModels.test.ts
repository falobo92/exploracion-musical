import { describe, expect, it } from 'vitest';
import { modelLabel, tierArgs } from '@shared/aiModels';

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
    expect(tierArgs('gemini', 'balanced')).toEqual(['-m', 'flash']);
    expect(tierArgs('gemini', 'fast')).toEqual(['-m', 'flash-lite']);
    // Automático o cualquier otro texto: sin argumentos.
    expect(tierArgs('claude', '')).toEqual([]);
    expect(tierArgs('claude', '--dangerously-skip-permissions')).toEqual([]);
  });
});
