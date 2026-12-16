/** La salida JSONL de Codex contiene también eventos internos. Solo se lee texto del asistente. */
export class CodexOutput {
  text = '';
  private currentId = '';
  private previous = '';

  constructor(private readonly onDelta: (chunk: string) => void) {}

  accept(event: Record<string, unknown>) {
    const type = event.type;
    if (type === 'response.output_text.delta' || type === 'agent_message.delta') {
      if (typeof event.delta === 'string') this.append(event.delta);
      return;
    }
    if (type !== 'item.completed' && type !== 'item.updated' && type !== 'response.output_item.done') return;
    const item = event.item as Record<string, unknown> | undefined;
    if (!item || item.phase === 'commentary') return;
    const message = item.type === 'message' && item.role === 'assistant';
    if (!message && item.type !== 'agent_message') return;
    const content = Array.isArray(item.content) ? item.content : [];
    const full = typeof item.text === 'string' ? item.text : content
      .filter((c) => c?.type === 'output_text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('');
    if (!full) return;
    const id = typeof item.id === 'string' ? item.id : '';
    if (this.currentId && id && this.currentId !== id) this.previous = this.text + '\n';
    this.currentId = id;
    const next = this.previous + full;
    if (next.startsWith(this.text)) this.append(next.slice(this.text.length));
    else this.text = next; // El resultado final sustituye un avance reescrito.
  }

  private append(chunk: string) {
    if (!chunk) return;
    this.text += chunk;
    this.onDelta(chunk);
  }
}
