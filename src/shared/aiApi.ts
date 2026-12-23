/**
 * IA con clave propia en servicios que hablan el formato de OpenAI (Groq, OpenRouter, Mistral,
 * DeepSeek). Solo usa `fetch`: vale igual en el servidor web, en el escritorio o en una app de
 * teléfono. Gemini tiene su propia API (server/gemini.ts).
 */
import { SYSTEM_PROMPT, buildPrompt, type AiChoice, type AiJob, type AiResult } from './aiTasks';
import type { AiProviderStatus, CompatAiId } from './types';

export interface CompatSpec {
  id: CompatAiId;
  label: string;
  base: string;
  /** Dónde se crea la clave. */
  keyUrl: string;
  /** Variable de entorno alternativa en el servidor. */
  env: string;
  /** Tiene uso gratis: puede entrar solo como respaldo sin costarte nada. */
  free: boolean;
  /** Qué es, qué cuesta y qué pasa con lo que envías. */
  note: string;
  /** Modelos recomendados, del mejor al de reserva. */
  prefer: string[];
  /** Ruta que rechaza una clave mala. */
  check: string;
}

export const COMPAT_PROVIDERS: Record<CompatAiId, CompatSpec> = {
  groq: {
    id: 'groq',
    label: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    env: 'GROQ_API_KEY',
    free: true,
    note: 'Modelos abiertos muy rápidos, con un cupo gratis diario.',
    prefer: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
    check: '/models',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    env: 'OPENROUTER_API_KEY',
    free: true,
    note: 'Muchos modelos con una sola clave. Aquí solo se usan los gratuitos; algunos proveedores pueden guardar o entrenar con lo que envías.',
    prefer: ['z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    check: '/key',
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    base: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    env: 'MISTRAL_API_KEY',
    free: false,
    note: 'Modelos europeos. Cuenta con que se paga por uso (alrededor de 1,5 USD por mil búsquedas).',
    prefer: ['mistral-5-flash', 'mistral-small-latest', 'mistral-large-latest'],
    check: '/models',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    base: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    env: 'DEEPSEEK_API_KEY',
    free: false,
    note: 'Se paga por uso (entre 1,3 y 2,6 USD por mil búsquedas, según la hora).',
    prefer: ['deepseek-flash', 'deepseek-v4-pro'],
    check: '/models',
  },
};

export const COMPAT_IDS = Object.keys(COMPAT_PROVIDERS) as CompatAiId[];
export const isCompatId = (id: unknown): id is CompatAiId => typeof id === 'string' && Object.hasOwn(COMPAT_PROVIDERS, id);

export type AiApiErrorKind = 'badkey' | 'billing' | 'quota' | 'gone' | 'busy' | 'invalid' | 'network' | 'other';

export class AiApiError extends Error {
  constructor(readonly kind: AiApiErrorKind, message: string) {
    super(message);
  }
}

export type ApiFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;

const hide = (text: string, key: string) => (key ? text.split(key).join('[credencial oculta]') : text);

function errorFor(spec: CompatSpec, status: number, body: string): AiApiError {
  let detail = body;
  try {
    const data = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    detail = (typeof data.error === 'string' ? data.error : data.error?.message) ?? data.message ?? body;
  } catch {
    // texto suelto
  }
  detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 200);
  const name = spec.label;
  if (status === 401 || status === 403) return new AiApiError('badkey', `${name} no aceptó tu clave (${detail || status}).`);
  if (status === 402) return new AiApiError('billing', `${name} pide saldo para seguir (${detail || status}).`);
  if (status === 429) return new AiApiError('quota', `Se acabó el cupo de ${name} por ahora. Vuelve a intentar en un rato.`);
  if (status === 404) return new AiApiError('gone', `Ese modelo de ${name} ya no está disponible (${detail}).`);
  if (status === 413) return new AiApiError('quota', `La petición supera el cupo por minuto de ${name}.`);
  if (status === 400 || status === 422) return new AiApiError('invalid', `${name} rechazó la petición (${detail}).`);
  if (status >= 500) return new AiApiError('busy', `${name} está saturado en este momento.`);
  return new AiApiError('other', `${name} respondió ${status}: ${detail}`);
}

async function call(
  fetchFn: ApiFetch,
  spec: CompatSpec,
  key: string,
  path: string,
  init: { body?: unknown; signal?: AbortSignal; timeoutMs: number },
): Promise<Response> {
  const timeout = AbortSignal.timeout(init.timeoutMs);
  let res: Response;
  try {
    res = await fetchFn(`${spec.base}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${key}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
  } catch {
    throw new AiApiError('network', `No se pudo hablar con ${spec.label}. Intenta de nuevo.`);
  }
  if (!res.ok) throw errorFor(spec, res.status, hide(await res.text().catch(() => ''), key));
  return res;
}

/* ───────────── Modelos ───────────── */

/** Lo que no escribe texto para una búsqueda: voz, imagen, clasificadores… */
const NOT_TEXT = /whisper|tts|transcri|voice|audio|speech|image|embed|rerank|guard|moderat|decid|toolcall|raven|span-|ocr/i;

interface RawModel {
  id?: string;
  active?: boolean;
  capabilities?: { completion_chat?: boolean };
}

/** Los modelos que tu clave puede usar, con los recomendados primero. Falla si la clave no sirve. */
export async function compatModels(fetchFn: ApiFetch, spec: CompatSpec, key: string, signal?: AbortSignal): Promise<string[]> {
  if (spec.check !== '/models') await call(fetchFn, spec, key, spec.check, { signal, timeoutMs: 10_000 });
  const res = await call(fetchFn, spec, key, '/models', { signal, timeoutMs: 12_000 });
  const data = (await res.json().catch(() => ({}))) as { data?: RawModel[] };
  let ids = (data.data ?? [])
    .filter((m) => m.id && m.active !== false && m.capabilities?.completion_chat !== false && !NOT_TEXT.test(m.id))
    .map((m) => m.id as string);
  // En OpenRouter nunca se usa un modelo de pago: sin lista de gratuitos valen los recomendados.
  if (spec.id === 'openrouter') {
    ids = ids.filter((id) => id.endsWith(':free'));
    if (!ids.length) ids = [...spec.prefer];
  }
  const rank = (id: string) => (spec.prefer.includes(id) ? spec.prefer.indexOf(id) : spec.prefer.length);
  return [...new Set(ids)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 14);
}

/** El modelo pedido (o el primero) y dos de reserva por si se le acaba el cupo. */
export function compatChain(spec: CompatSpec, models: string[], wanted: unknown): string[] {
  const first = typeof wanted === 'string' && models.includes(wanted) ? wanted : models[0];
  if (!first) return [];
  return [first, ...spec.prefer.filter((m) => m !== first && models.includes(m)).slice(0, 2)];
}

/* ───────────── Pedir un texto ───────────── */

/** Quita el razonamiento que algunos modelos abiertos escriben entre <think> y </think>. */
export function thinkFilter(): { push(piece: string): string; end(): string } {
  let buffer = '';
  let thinking = false;
  /** Cuánto del final podría ser el comienzo de una etiqueta que aún no llega entera. */
  const tail = (text: string, tag: string) => {
    for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (tag.startsWith(text.slice(-n))) return n;
    return 0;
  };
  return {
    push(piece) {
      buffer += piece;
      let out = '';
      for (;;) {
        const tag = thinking ? '</think>' : '<think>';
        const at = buffer.indexOf(tag);
        if (at < 0) break;
        if (!thinking) out += buffer.slice(0, at);
        buffer = buffer.slice(at + tag.length);
        thinking = !thinking;
      }
      const keep = tail(buffer, thinking ? '</think>' : '<think>');
      if (!thinking) out += buffer.slice(0, buffer.length - keep);
      buffer = buffer.slice(buffer.length - keep);
      return out;
    },
    end() {
      const rest = thinking ? '' : buffer;
      buffer = '';
      return rest;
    },
  };
}

interface Chunk {
  choices?: Array<{ delta?: { content?: string | null }; message?: { content?: string | null }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  error?: { message?: string; code?: number };
}

export interface CompatOptions {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  timeoutMs?: number;
}

function requestBody(spec: CompatSpec, model: string, job: AiJob, choice: AiChoice | undefined, stream: boolean, extras: boolean) {
  const effort = choice?.effort || (spec.id === 'groq' && /gpt-oss/.test(model) ? 'low' : '');
  return {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildPrompt(job) },
    ],
    temperature: job.task === 'picks' ? 0.45 : job.task === 'info' || job.task === 'places' || job.task === 'leads' || job.task === 'doubts' ? 0.35 : 0.65,
    max_tokens: 4000,
    ...(stream ? { stream: true } : {}),
    // Lo que no todos admiten: si lo rechazan, se repite sin ello.
    ...(extras && (job.task === 'picks' || job.task === 'info' || job.task === 'places') ? { response_format: { type: 'json_object' } } : {}),
    ...(extras && effort ? { reasoning_effort: effort } : {}),
    ...(extras && stream && spec.id !== 'mistral' ? { stream_options: { include_usage: true } } : {}),
  };
}

/** Una tarea con un modelo concreto, por partes si se pide `onDelta`. */
export async function compatRun(
  fetchFn: ApiFetch,
  spec: CompatSpec,
  key: string,
  model: string,
  job: AiJob,
  choice: AiChoice | undefined,
  options: CompatOptions = {},
): Promise<AiResult> {
  const started = Date.now();
  const deadline = started + (options.timeoutMs ?? 52_000);
  const stream = Boolean(options.onDelta);
  const send = (extras: boolean) =>
    call(fetchFn, spec, key, '/chat/completions', {
      body: requestBody(spec, model, job, choice, stream, extras),
      signal: options.signal,
      timeoutMs: Math.max(1000, deadline - Date.now()),
    });
  let res: Response;
  try {
    res = await send(true);
  } catch (error) {
    if (!(error instanceof AiApiError && error.kind === 'invalid')) throw error;
    res = await send(false);
  }

  let text = '';
  let usage: Chunk['usage'];
  let finish: string | undefined;
  let done = false;
  const filter = thinkFilter();
  const add = (piece: string) => {
    if (!piece) return;
    text += piece;
    options.onDelta?.(piece);
  };
  const take = (chunk: Chunk) => {
    if (chunk.error) throw new AiApiError(chunk.error.code === 429 ? 'quota' : 'busy', `${spec.label} cortó la respuesta (${hide(chunk.error.message ?? 'sin detalle', key).slice(0, 160)}).`);
    usage = chunk.usage ?? usage;
    finish = chunk.choices?.[0]?.finish_reason ?? finish;
    add(filter.push(chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? ''));
  };

  if (stream && res.body && !res.headers.get('content-type')?.includes('application/json')) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const line = (raw: string) => {
      const value = raw.trim();
      if (!value.startsWith('data:')) return;
      const data = value.slice(5).trim();
      if (data === '[DONE]') {
        done = true;
        return;
      }
      let chunk: Chunk;
      try {
        chunk = JSON.parse(data) as Chunk;
      } catch {
        return;
      }
      take(chunk);
    };
    try {
      while (!done) {
        const part = await reader.read();
        if (part.done) break;
        buffer += decoder.decode(part.value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const raw of lines) {
          line(raw);
          if (done) break;
        }
      }
      if (!done) line(buffer + decoder.decode());
    } finally {
      // El proveedor puede dejar abierta la conexión tras [DONE] o un error.
      void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } else {
    take((await res.json()) as Chunk);
    done = true;
  }
  add(filter.end());
  if (!text.trim()) throw new AiApiError('other', `${spec.label} no devolvió texto (${finish ?? 'sin motivo'}).`);
  const truncated = finish === 'length' || finish === 'content_filter' || (!done && !finish);
  return {
    text,
    model,
    ms: Date.now() - started,
    ...(truncated ? { truncated: true } : {}),
    usage: usage
      ? { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0, cached: usage.prompt_tokens_details?.cached_tokens }
      : undefined,
  };
}

/* ───────────── Las IA con clave, iguales en la web y en el escritorio ───────────── */

export type KeyProviderId = 'geminiKey' | CompatAiId;
export const KEY_IDS: KeyProviderId[] = ['geminiKey', ...COMPAT_IDS];
export const isKeyId = (id: unknown): id is KeyProviderId => id === 'geminiKey' || isCompatId(id as string);

/** Lo que se cuenta de una clave guardada: nunca la clave. */
export interface KeyStatus {
  configured: boolean;
  /** De dónde sale: pegada en Ajustes o variable del proyecto en Vercel. */
  source: 'settings' | 'env' | null;
  /** Últimos 4 caracteres, para reconocerla. */
  hint?: string;
  savedAt?: number;
  /** Modelos que la clave puede usar, el recomendado primero. */
  models: Array<{ id: string; label: string; hint?: string }>;
  canSave: boolean;
  error?: string;
}

export const keyProvider = (id: KeyProviderId, status: KeyStatus | undefined): AiProviderStatus => ({
  id,
  label: id === 'geminiKey' ? 'Gemini con clave' : COMPAT_PROVIDERS[id].label,
  installed: true,
  signedIn: Boolean(status?.configured),
  account: status?.configured && status.hint ? `clave …${status.hint}` : undefined,
  models: status?.models.map((m) => m.id),
  error: status?.error,
});
