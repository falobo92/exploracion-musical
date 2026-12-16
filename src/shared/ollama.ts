import type { AiPlan, AiPlanRequest, AiProviderStatus } from './types';
import { PLAN_SCHEMA, buildPlanPrompt, parsePlan, type PlanPromptContext } from './aiPlan';

/**
 * IA local opcional: si tienes Ollama abierto (https://ollama.com), la app lo detecta sola.
 * No hay claves ni variables de entorno.
 */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const BASE = 'http://127.0.0.1:11434';

export async function ollamaModels(fetchFn: FetchLike): Promise<string[] | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetchFn(`${BASE}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return (data.models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

export async function ollamaStatus(fetchFn: FetchLike): Promise<AiProviderStatus> {
  const models = await ollamaModels(fetchFn);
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

export async function ollamaPlan(fetchFn: FetchLike, req: AiPlanRequest, ctx: PlanPromptContext = {}, wanted?: string): Promise<AiPlan> {
  const models = await ollamaModels(fetchFn);
  const model = wanted && models?.includes(wanted) ? wanted : models?.[0];
  if (!model) throw new Error('Ollama no está abierto o no tiene modelos.');
  const res = await fetchFn(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: PLAN_SCHEMA,
      options: { temperature: 0.8 },
      messages: [{ role: 'user', content: buildPlanPrompt(req, ctx) }],
    }),
  });
  if (!res.ok) throw new Error(`Ollama respondió ${res.status}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return { ...parsePlan(data.message?.content ?? ''), model };
}
