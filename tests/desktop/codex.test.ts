import { describe, expect, it } from 'vitest';
import { readableDetail } from '@shared/aiModels';

describe('salida de Codex', () => {
  it('omite los eventos internos de la captura y lee solo la respuesta', async () => {
    const { CodexOutput } = await import('../../src/main/codexOutput');
    const chunks: string[] = [];
    const reader = new CodexOutput((s) => chunks.push(s));
    const events = [
      { type: 'thread.started', thread_id: 'privado' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'reasoning', text: 'texto interno' } },
      { type: 'response.reasoning_text.delta', delta: 'privado' },
      { type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: 'en curso' } },
    ];
    events.forEach((e) => reader.accept(e));
    expect(reader.text).toBe('');
    expect(readableDetail(events.map((e) => JSON.stringify(e)).join('\n'))).toBe('');
    reader.accept({ type: 'item.updated', item: { type: 'agent_message', id: '1', text: 'Parte' } });
    reader.accept({ type: 'item.completed', item: { type: 'agent_message', id: '1', text: 'Parte uno.' } });
    reader.accept({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', id: '2', content: [{ type: 'output_text', text: 'Parte dos.' }] } });
    expect(reader.text).toBe('Parte uno.\nParte dos.');
    expect(chunks.join('')).toBe(reader.text);
  });
});
