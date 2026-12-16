import type { AiRunResult } from '../src/shared/types';
import { DEFAULT_GATEWAY_MODEL, GATEWAY_MODELS } from '../src/shared/types';
import { SYSTEM_PROMPT, buildPrompt, jobKey, type AiChoice, type AiJob } from '../src/shared/aiTasks';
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

interface GatewayAnswer {
  text: string;
  usage?: { input: number; output: number; cached?: number };
}

async function callGateway(token: string, model: string, prompt: string, effort: string | undefined): Promise<GatewayAnswer> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: 4000,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
  };
  if (effort) body.reasoning_effort = effort;
  let res: Response;
  try {
    res = await fetch(GATEWAY_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(55_000),
    });
  } catch (error) {
    throw new AiError(`No se pudo hablar con la IA de Vercel (${error instanceof Error ? error.message : String(error)}).`, 'NETWORK');
  }
  const text = await res.text();
  if (!res.ok) {
    const detail = gatewayMessage(text);
    if (res.status === 401 || res.status === 403) throw refusalError(res.status, detail);
    if (res.status === 402) throw new AiError('Se acabó el crédito de la AI Gateway de Vercel este mes.', 'UPSTREAM', 'billing');
    const error = new AiError(`IA de Vercel (${res.status}): ${detail}`, 'UPSTREAM');
    (error as AiError & { status?: number }).status = res.status;
    throw error;
  }
  const data = JSON.parse(text) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  };
  const content = data.choices?.[0]?.message?.content;
  return {
    text: typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join(''),
    usage: data.usage
      ? { input: data.usage.prompt_tokens ?? 0, output: data.usage.completion_tokens ?? 0, cached: data.usage.prompt_tokens_details?.cached_tokens }
      : undefined,
  };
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

/** Una tarea (canciones, nota, ficha o pregunta) con la AI Gateway de tu cuenta de Vercel. */
export async function aiRun(job: AiJob, choice: AiChoice | undefined, ctx: AiContext, fresh = false): Promise<AiRunResult> {
  const token = gatewayToken(ctx);
  if (!token) throw new AiError('La IA de Vercel solo está disponible cuando la app corre en Vercel.', 'UNSUPPORTED');
  const model = pickModel(choice?.model);
  const prompt = buildPrompt(job);
  const run = () =>
    withModelFallback(model, async (current) => {
      const started = Date.now();
      let answer: GatewayAnswer;
      try {
        answer = await callGateway(token, current, prompt, choice?.effort);
      } catch (error) {
        // Algunos modelos no aceptan el nivel de razonamiento: se reintenta sin él.
        if (!choice?.effort || !(error instanceof AiError) || error.code !== 'UPSTREAM') throw error;
        answer = await callGateway(token, current, prompt, undefined);
      }
      if (!answer.text.trim()) throw new AiError('La IA de Vercel no devolvió texto.', 'UPSTREAM');
      return { text: answer.text, model: current, usage: answer.usage, ms: Date.now() - started } satisfies AiRunResult;
    });
  // Las canciones cambian a propósito en cada pedido; notas y fichas se guardan.
  if (job.task === 'picks') return run();
  return cached(cacheKey('run', model, choice?.effort ?? '', jobKey(job)), 30 * 24 * 3600, run, { fresh });
}
