import type { AiProviderStatus, AiRunResult } from './types';
import type { AiChoice } from './aiTasks';

/**
 * IA local opcional: si tienes Ollama abierto (https://ollama.com), la app lo detecta sola.
 * No hay claves ni variables de entorno.
 */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text?(): Promise<string>; body?: ReadableStream<Uint8Array> | null }>;

const BASE = 'http://127.0.0.1:11434';

let cachedTags: { at: number; models: string[] } | null = null;

export async function ollamaModels(fetchFn: FetchLike, fresh = false): Promise<string[] | null> {
  if (!fresh && cachedTags && Date.now() - cachedTags.at < 30_000) return cachedTags.models;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetchFn(`${BASE}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const models = (data.models ?? []).map((m) => m.name);
    cachedTags = { at: Date.now(), models };
    return models;
  } catch {
    return null;
  }
}

export async function ollamaStatus(fetchFn: FetchLike): Promise<AiProviderStatus> {
  const models = await ollamaModels(fetchFn, true);
  return {
    id: 'ollama',
    label: 'Ollama',
    installed: models !== null,
    signedIn: models === null ? false : models.length > 0,
    account: models?.[0],
    models: models ?? undefined,
    install: 'https://ollama.com/download',
    error: models && models.length === 0 ? 'Ollama no tiene modelos descargados (prueba: ollama pull llama3.2).' : undefined,
  };
}

/** `think` de Ollama para cada nivel: sin razonar, razonar, o el nivel exacto en gpt-oss. */
export function ollamaThink(effort: string | undefined, model: string): boolean | 'low' | 'medium' | 'high' | undefined {
  if (!effort) return undefined;
  if (effort === 'off') return false;
  if (effort === 'on') return true;
  if (effort === 'low' || effort === 'medium' || effort === 'high') return /gpt-oss/i.test(model) ? effort : true;
  return undefined;
}

/**
 * Pide un texto a Ollama, por partes (`onDelta`) mientras lo escribe. Si el modelo no admite
 * razonamiento, se repite sin pedirlo.
 */
export async function ollamaRun(
  fetchFn: FetchLike,
  input: { system: string; prompt: string; choice?: AiChoice; schema?: Record<string, unknown>; temperature?: number; signal?: AbortSignal },
  onDelta?: (text: string) => void,
): Promise<AiRunResult & { truncated?: boolean }> {
  const started = Date.now();
  const models = await ollamaModels(fetchFn);
  const wanted = input.choice?.model;
  const model = wanted && models?.includes(wanted) ? wanted : models?.[0];
  if (!model) throw new Error('Ollama no está abierto o no tiene modelos.');
  const call = async (think: boolean | string | undefined, withSchema: boolean) => {
    const body: Record<string, unknown> = {
      model,
      stream: true,
      options: { temperature: input.temperature ?? 0.55 },
      messages: [
        { role: 'system', content: input.system },
        { role: 'user', content: input.prompt },
      ],
    };
    if (think !== undefined) body.think = think;
    if (withSchema && input.schema) body.format = input.schema;
    return fetchFn(`${BASE}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: input.signal });
  };
  const think = ollamaThink(input.choice?.effort, model);
  let withSchema = Boolean(input.schema);
  let res = await call(think, withSchema);
  if (!res.ok && withSchema) {
    withSchema = false;
    res = await call(think, false);
  }
  if (!res.ok && think !== undefined) res = await call(undefined, withSchema);
  if (!res.ok) throw new Error(`Ollama respondió ${res.status}`);

  let text = '';
  let usage: AiRunResult['usage'];
  let truncated: true | undefined;
  const take = (line: string) => {
    if (!line.trim()) return;
    try {
      const data = JSON.parse(line) as { message?: { content?: string }; done?: boolean; done_reason?: string; prompt_eval_count?: number; eval_count?: number };
      const piece = data.message?.content ?? '';
      if (piece) {
        text += piece;
        onDelta?.(piece);
      }
      // Se acabó el espacio del modelo: la respuesta quedó a medias y no debe guardarse.
      if (data.done_reason === 'length') truncated = true;
      if (data.done) usage = { input: data.prompt_eval_count ?? 0, output: data.eval_count ?? 0 };
    } catch {
      // línea incompleta o rara: se ignora
    }
  };
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach(take);
    }
    take(buffer);
  } else {
    const raw = res.text ? await res.text() : JSON.stringify(await res.json());
    raw.split('\n').forEach(take);
  }
  return { text, model, usage, ...(truncated ? { truncated } : {}), ms: Date.now() - started };
}
