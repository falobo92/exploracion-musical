import type { AiPlan, AiPlanRequest } from '../src/shared/types';
import { DEFAULT_GATEWAY_MODEL, GATEWAY_MODELS } from '../src/shared/types';
import { PLAN_SCHEMA, PLAN_VERSION, buildPlanPrompt, parsePlan } from '../src/shared/aiPlan';
import { cached, cacheKey } from './cache';

/**
 * IA de la versión web: la AI Gateway de Vercel, autenticada con el token OIDC que Vercel
 * entrega a cada función de tu proyecto. Sin claves que copiar; el uso cuenta en tu cuenta de
 * Vercel (que incluye crédito mensual gratis). Si prefieres, `AI_GATEWAY_API_KEY` también sirve.
 */

const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
export const SYSTEM =
  'Eres el curador musical de una app personal de descubrimiento de música del mundo. Respondes solo con el objeto JSON pedido, en español, sin markdown ni texto adicional.';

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

async function callGateway(token: string, model: string, prompt: string, structured: boolean): Promise<string> {
  const body: Record<string, unknown> = {
    model,
    max_tokens: 4000,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: prompt },
    ],
  };
  if (structured) {
    body.response_format = { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: PLAN_SCHEMA } };
  }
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
  const data = JSON.parse(text) as { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }> };
  const content = data.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('');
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

export async function aiPlan(request: AiPlanRequest, modelInput: unknown, ctx: AiContext, fresh = false): Promise<AiPlan> {
  const token = gatewayToken(ctx);
  if (!token) throw new AiError('La IA de Vercel solo está disponible cuando la app corre en Vercel.', 'UNSUPPORTED');
  const model = pickModel(modelInput);
  const prompt = buildPlanPrompt(request);
  const key = cacheKey('plan', PLAN_VERSION, model, request);
  return cached(
    key,
    7 * 24 * 3600,
    () =>
      withModelFallback(model, async (current) => {
        try {
          return { ...parsePlan(await callGateway(token, current, prompt, true)), model: current };
        } catch (error) {
          // Algunos modelos no aceptan el esquema estricto: se reintenta pidiendo el JSON solo con el texto.
          if (error instanceof AiError && error.code !== 'UPSTREAM') throw error;
          return { ...parsePlan(await callGateway(token, current, prompt, false)), model: current };
        }
      }),
    { fresh },
  );
}
