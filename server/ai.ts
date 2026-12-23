import { DEFAULT_GATEWAY_MODEL, GATEWAY_MODELS } from '../src/shared/types';
import { SYSTEM_PROMPT, buildPrompt, cacheableAnswer, jobKey, schemaFor, type AiChoice, type AiJob, type AiResult } from '../src/shared/aiTasks';
import { cached, cacheKey } from './cache';

/**
 * IA de la versión web: la AI Gateway de Vercel, autenticada con el token OIDC que Vercel
 * entrega a cada función de tu proyecto. Sin claves que copiar; el uso cuenta en tu cuenta de
 * Vercel (que incluye crédito mensual gratis). Si prefieres, `AI_GATEWAY_API_KEY` también sirve.
 */

const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

export interface AiContext {
  /** Token OIDC de la petición (cabecera `x-vercel-oidc-token`). */
  oidcToken?: string;
}

export function gatewayToken(ctx: AiContext): string | undefined {
  return process.env.AI_GATEWAY_API_KEY || ctx.oidcToken || process.env.VERCEL_OIDC_TOKEN || undefined;
}

export function aiAvailable(ctx: AiContext): boolean {
  return Boolean(gatewayToken(ctx));
}

export function pickModel(model: unknown): string {
  return GATEWAY_MODELS.some((m) => m.id === model) ? (model as string) : DEFAULT_GATEWAY_MODEL;
}

/** Por qué la IA rechazó: falta tarjeta, el modelo no está en el plan gratis, token, cuota o reglas. */
export type GatewayRefusal = 'billing' | 'model' | 'auth' | 'quota' | 'other';

export class AiError extends Error {
  constructor(
    message: string,
    readonly code: 'UNSUPPORTED' | 'UPSTREAM' | 'NETWORK',
    readonly refusal?: GatewayRefusal,
  ) {
    super(message);
  }
}

/** Quien pidió esta respuesta se fue: no es un fallo de la IA. */
export class ClientAbort extends Error {
  constructor() {
    super('Petición cancelada.');
  }
}

/**
 * `cached` une pedidos idénticos en curso: si quien la estaba generando canceló, el que seguía
 * esperando la vuelve a pedir en vez de recibir una cancelación que no es suya.
 */
export async function sharedAnswer<T>(signal: AbortSignal | undefined, get: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      if (signal?.aborted) throw new ClientAbort();
      const answer = get();
      if (!signal) return await answer;
      // Dejar de esperar una operación compartida sin cancelar a quien la está generando.
      return await new Promise<T>((resolve, reject) => {
        const abort = () => reject(new ClientAbort());
        signal.addEventListener('abort', abort, { once: true });
        void answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
        if (signal.aborted) abort();
      });
    } catch (error) {
      if (signal?.aborted || !(error instanceof ClientAbort)) throw error;
    }
  }
}

/** Las respuestas de proveedor pueden contener detalles de nuestra petición. */
export function redactCredential(text: string, credential: string): string {
  return credential ? text.split(credential).join('[credencial oculta]') : text;
}

interface GatewayAnswer {
  text: string;
  truncated?: boolean;
  usage?: { input: number; output: number; cached?: number };
}

async function callGateway(
  token: string,
  model: string,
  prompt: string,
  effort: string | undefined,
  options: { temperature: number; jsonMode: boolean; onDelta?: (delta: string) => void; signal?: AbortSignal },
): Promise<GatewayAnswer> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: 4000,
    temperature: options.temperature,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
  };
  if (effort) body.reasoning_effort = effort;
  if (options.jsonMode) body.response_format = { type: 'json_object' };
  if (options.onDelta) body.stream = true;
  let res: Response;
  try {
    res = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: options.signal ? AbortSignal.any([AbortSignal.timeout(55_000), options.signal]) : AbortSignal.timeout(55_000),
    });
  } catch (error) {
    throw new AiError('No se pudo hablar con la IA de Vercel. Intenta de nuevo.', 'NETWORK');
  }
  if (!res.ok) {
    const text = await res.text();
    const detail = gatewayMessage(redactCredential(text, token));
    if (res.status === 401 || res.status === 403) throw refusalError(res.status, detail);
    if (res.status === 402) throw new AiError('Se acabó el crédito de la AI Gateway de Vercel este mes.', 'UPSTREAM', 'billing');
    const error = new AiError(`IA de Vercel (${res.status}): ${detail}`, 'UPSTREAM');
    (error as AiError & { status?: number }).status = res.status;
    throw error;
  }
  if (options.onDelta && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let text = '';
    let usage: GatewayAnswer['usage'];
    let finish: string | undefined;
    let completed = false;
    const takeLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const raw = trimmed.slice(5).trim();
      if (!raw) return;
      if (raw === '[DONE]') {
        completed = true;
        return;
      }
      try {
        const chunk = JSON.parse(raw) as {
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string }; finish_reason?: string | null }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
        };
        if (chunk.usage) {
          usage = { input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0, cached: chunk.usage.prompt_tokens_details?.cached_tokens };
        }
        finish = chunk.choices?.[0]?.finish_reason ?? finish;
        const delta = chunk.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          text += delta;
          options.onDelta!(delta);
        }
      } catch {
        // trozo SSE incompleto: se ignora
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) takeLine(l);
    }
    buf += decoder.decode();
    if (buf.trim()) takeLine(buf);
    return { text, usage, truncated: (!completed && !finish) || cutShort(finish) };
  }
  const text = await res.text();
  const data = JSON.parse(text) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> }; finish_reason?: string | null }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  };
  const content = data.choices?.[0]?.message?.content;
  return {
    truncated: cutShort(data.choices?.[0]?.finish_reason),
    text: typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join(''),
    usage: data.usage
      ? { input: data.usage.prompt_tokens ?? 0, output: data.usage.completion_tokens ?? 0, cached: data.usage.prompt_tokens_details?.cached_tokens }
      : undefined,
  };
}

const cutShort = (finish: string | null | undefined) => finish === 'length' || finish === 'content_filter' || undefined;

/** ¿El rechazo es por una opción que el modelo no admite? Solo entonces se repite sin ella (no ante cuota ni 5xx). */
function rejectsOptions(error: unknown): boolean {
  if (!(error instanceof AiError)) return false;
  const status = (error as AiError & { status?: number }).status;
  return (status === 400 || status === 422) && /reasoning|effort|response_format|json|unsupported|not supported|unknown (?:parameter|field)|unrecognized/i.test(error.message);
}

/** El mensaje de error de la AI Gateway (JSON estilo OpenAI o texto). */
export function gatewayMessage(text: string): string {
  try {
    const data = JSON.parse(text) as { error?: { message?: string; type?: string; code?: string } | string; message?: string };
    const err = data.error;
    const parts = typeof err === 'string' ? [err] : [err?.message, err?.code ?? err?.type];
    const message = parts.filter(Boolean).join(' · ') || data.message || text;
    return message.replace(/\s+/g, ' ').trim().slice(0, 240);
  } catch {
    return text.replace(/\s+/g, ' ').trim().slice(0, 240);
  }
}

export function refusalError(status: number, detail: string): AiError {
  const d = detail.toLowerCase();
  if (/credit card|payment method|customer_verification|billing|tarjeta/.test(d)) {
    return new AiError(
      'La IA de Vercel pide una tarjeta registrada en tu equipo (Settings → Billing). Sin tarjeta: pega una clave gratis de Gemini en Ajustes → Inteligencia artificial.',
      'UNSUPPORTED',
      'billing',
    );
  }
  if (/free tier|not have access to this model|restricted|model/.test(d) && status === 403) {
    return new AiError(`Este modelo no está disponible con el crédito gratis de Vercel (${detail}).`, 'UNSUPPORTED', 'model');
  }
  if (status === 401) return new AiError(`La IA de Vercel no aceptó el acceso del proyecto (${detail || 'sin detalle'}).`, 'UNSUPPORTED', 'auth');
  return new AiError(`La IA de Vercel rechazó la petición (${detail || `error ${status}`}).`, 'UNSUPPORTED', 'other');
}

/** Si el modelo elegido no está en el plan gratis, se prueban los demás antes de rendirse. */
async function withModelFallback<T>(first: string, run: (model: string) => Promise<T>): Promise<T> {
  const order = [first, ...GATEWAY_MODELS.map((m) => m.id).filter((id) => id !== first)];
  let lastError: unknown;
  for (const model of order) {
    try {
      return await run(model);
    } catch (error) {
      lastError = error;
      if (!(error instanceof AiError && error.refusal === 'model')) throw error;
    }
  }
  throw lastError;
}

async function runGateway(job: AiJob, choice: AiChoice | undefined, ctx: AiContext, fresh = false, onDelta?: (delta: string) => void, signal?: AbortSignal): Promise<AiResult> {
  const token = gatewayToken(ctx);
  if (!token) throw new AiError('La IA de Vercel solo está disponible cuando la app corre en Vercel.', 'UNSUPPORTED');
  const model = pickModel(choice?.model);
  const prompt = buildPrompt(job);
  const jsonMode = Boolean(schemaFor(job));
  const temperature = job.task === 'info' || job.task === 'places' || job.task === 'leads' || job.task === 'doubts' ? 0.35 : job.task === 'picks' ? 0.5 : 0.65;
  let sent = false;
  const run = (): Promise<AiResult> => {
    const timeout = AbortSignal.timeout(52_000);
    const runSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    return withModelFallback(model, async (current) => {
      runSignal.throwIfAborted();
      const started = Date.now();
      let emitted = false;
      const forward = onDelta
        ? (d: string) => {
            emitted = sent = true;
            onDelta(d);
          }
        : undefined;
      let answer: GatewayAnswer;
      try {
        answer = await callGateway(token, current, prompt, choice?.effort, { temperature, jsonMode, onDelta: forward, signal: runSignal });
      } catch (error) {
        // Algunos modelos no aceptan el nivel de razonamiento o `response_format`: se reintenta sin ellos.
        if (runSignal.aborted || emitted || (!choice?.effort && !jsonMode) || !rejectsOptions(error)) throw error;
        answer = await callGateway(token, current, prompt, undefined, { temperature, jsonMode: false, onDelta: forward, signal: runSignal });
      }
      if (!answer.text.trim()) throw new AiError('La IA de Vercel no devolvió texto.', 'UPSTREAM');
      return { text: answer.text, model: current, usage: answer.usage, truncated: answer.truncated, ms: Date.now() - started } satisfies AiResult;
    });
  };
  const guarded = () =>
    run().catch((error: unknown) => {
      throw signal?.aborted ? new ClientAbort() : error;
    });
  // Las canciones cambian a propósito en cada pedido; fichas y respuestas enteras se guardan.
  if (job.task === 'picks') return guarded();
  return sharedAnswer(signal, () =>
    cached(cacheKey('run', model, choice?.effort ?? '', jobKey(job)), 30 * 24 * 3600, guarded, { fresh, keep: (res) => cacheableAnswer(job.task, res) }),
  ).then((res) => {
    // Lo guardado llega de una vez; lo recién escrito ya salió por partes.
    if (onDelta && !sent && res.text) onDelta(res.text);
    return res;
  });
}

/** Una tarea (canciones, ficha o pregunta) con la AI Gateway. */
export function aiRun(job: AiJob, choice: AiChoice | undefined, ctx: AiContext, fresh = false, signal?: AbortSignal): Promise<AiResult> {
  return runGateway(job, choice, ctx, fresh, undefined, signal);
}

/** Igual que `aiRun`, emitiendo cada fragmento en vivo por `onDelta`. */
export function aiStream(job: AiJob, choice: AiChoice | undefined, ctx: AiContext, onDelta: (delta: string) => void, fresh = false, signal?: AbortSignal): Promise<AiResult> {
  return runGateway(job, choice, ctx, fresh, onDelta, signal);
}
