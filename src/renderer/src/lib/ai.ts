import { AI_PROMPT_VERSION, jobKey, type AiJob } from '@shared/aiTasks';
import { modelLabel, resolveChoice } from '@shared/aiModels';
import { reportsLimits } from '@shared/aiUsage';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import { bridge, errorMessage, isLoginError } from '@/platform/bridge';
import { pickAi, useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useAiUsage } from '@/stores/aiUsage';
import { cacheDelete, cacheGet, cacheSet } from './cache';

/**
 * Todas las llamadas a la IA pasan por aquí: elige la IA y el modelo de Ajustes, recibe el texto
 * mientras se escribe, guarda en caché lo que no cambia (notas y fichas) y anota el uso.
 */

export interface AiRun extends AiRunResult {
  provider: AiProviderStatus;
  /** Vino de la caché (no gastó nada). */
  cached?: boolean;
  /** Cuándo se generó (si vino de la caché). */
  at?: number;
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Texto completo recibido hasta ahora (se llama con cada parte nueva). */
  onText?: (text: string) => void;
  /** Guardar la respuesta (ms). Sin valor, no se guarda. */
  cacheMs?: number;
  /** Ignorar la caché (y reemplazarla). */
  fresh?: boolean;
}

/** La IA que se usará ahora (la elegida en Ajustes si está lista; si no, la primera conectada). */
export function activeAi(): AiProviderStatus | null {
  return pickAi(useAccounts.getState().ai, useSettings.getState().aiProvider);
}

/** «Escrito por Sonnet con tu cuenta». */
export function authorLine(provider: AiProviderStatus, model?: string): string {
  const name = modelLabel(model);
  if (provider.id === 'gateway') return `Escrito por ${name ?? 'la IA'} de tu cuenta de Vercel`;
  if (provider.id === 'geminiKey') return `Escrito por ${name ?? 'Gemini'} con tu clave de Google`;
  if (provider.id === 'ollama') return `Escrito por ${name ?? model ?? 'Ollama'} en tu equipo`;
  return `Escrito por ${name ?? provider.label} con tu cuenta`;
}

export class NoAiError extends Error {
  constructor() {
    super('No hay ninguna IA conectada. Conéctala en Ajustes → Inteligencia artificial.');
  }
}

/* Un solo oyente para todas las respuestas en curso. */
const listeners = new Map<string, (text: string) => void>();
let subscribed = false;
function listen(id: string, onChunk: (text: string) => void): () => void {
  if (!subscribed) {
    subscribed = true;
    bridge.ai.onDelta(({ id: streamId, text }) => listeners.get(streamId)?.(text));
  }
  listeners.set(id, onChunk);
  return () => listeners.delete(id);
}

/** Elegir canciones: primera palabra (IA que escribe por partes), silencio entre partes, respuesta entera y tope. */
const PICKS_FIRST_MS = 45_000;
const PICKS_IDLE_MS = 20_000;
const PICKS_WHOLE_MS = 60_000;
const PICKS_MAX_MS = 90_000;

let counter = 0;
const newStreamId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function cacheKeyFor(job: AiJob, provider: AiProviderStatus): string {
  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  return JSON.stringify(['ai.run', AI_PROMPT_VERSION, provider.id, choice.model, choice.effort, jobKey(job)]);
}

/** Lo guardado para esa tarea con la IA activa, sin llamarla (o null). */
export async function cachedAi(job: AiJob): Promise<AiRun | null> {
  const provider = activeAi();
  if (!provider) return null;
  const hit = await cacheGet<AiRunResult>(cacheKeyFor(job, provider));
  return hit ? { ...hit.v, provider, cached: true, at: hit.at } : null;
}

export async function forgetAi(job: AiJob): Promise<void> {
  const provider = activeAi();
  if (provider) await cacheDelete(cacheKeyFor(job, provider));
}

export async function runAi(job: AiJob, options: RunOptions = {}): Promise<AiRun> {
  options.signal?.throwIfAborted();
  const provider = activeAi();
  if (!provider) throw new NoAiError();
  const key = options.cacheMs ? cacheKeyFor(job, provider) : '';
  if (key && !options.fresh) {
    const hit = await cacheGet<AiRunResult>(key);
    if (hit) {
      options.onText?.(hit.v.text);
      return { ...hit.v, provider, cached: true, at: hit.at };
    }
  }

  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  options.signal?.throwIfAborted();
  const id = newStreamId();
  let text = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Para elegir canciones: un plazo que se renueva mientras la IA sigue escribiendo. */
  const watch = (ms: number) => {
    if (job.task !== 'picks' || Date.now() + ms > deadline) return;
    clearTimeout(timer);
    timer = setTimeout(() => cancel(new Error(`${provider.label} tardó demasiado. Continué con los catálogos musicales.`)), ms);
  };
  const stop = listen(id, (chunk) => {
    text += chunk;
    watch(PICKS_IDLE_MS);
    if (!options.signal?.aborted) options.onText?.(text);
  });
  let interrupt: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const cancel = (reason: Error) => {
    interrupt(reason);
    void bridge.ai.cancel(id).catch(() => undefined);
  };
  const onAbort = () => cancel(new DOMException('cancelado', 'AbortError'));
  // Claude y Ollama escriben token a token; las demás responden de una vez al final.
  const streams = provider.id === 'claude' || provider.id === 'ollama';
  const deadline = Date.now() + PICKS_MAX_MS;
  if (job.task === 'picks') {
    timer = setTimeout(() => cancel(new Error(`${provider.label} tardó demasiado. Continué con los catálogos musicales.`)), streams ? PICKS_FIRST_MS : PICKS_WHOLE_MS);
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const started = Date.now();
  try {
    const result = await Promise.race([bridge.ai.run(job, provider.id, choice, id), interrupted]);
    if (!result.text.trim()) throw new Error(`${provider.label} terminó sin devolver texto.`);
    if (result.text !== text && !options.signal?.aborted) options.onText?.(result.text);
    record(provider, job, result, true);
    if (key && result.text.trim()) void cacheSet(key, { ...result, limits: undefined }, options.cacheMs!);
    return { ...result, provider };
  } catch (error) {
    if (!options.signal?.aborted) {
      record(provider, job, { text: '', ms: Date.now() - started }, false);
      // Sesión caducada: se vuelve a mirar el estado de la IA para que Ajustes lo muestre.
      if (isLoginError(error) && provider.id !== 'gateway' && provider.id !== 'geminiKey') void useAccounts.getState().refreshAi();
    }
    throw error;
  } finally {
    clearTimeout(timer);
    stop();
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function record(provider: AiProviderStatus, job: AiJob, result: AiRunResult, ok: boolean): void {
  const usage = useAiUsage.getState();
  usage.record({
    at: Date.now(),
    provider: provider.id,
    model: result.model,
    task: job.task,
    input: result.usage?.input ?? 0,
    output: result.usage?.output ?? 0,
    cached: result.usage?.cached,
    costUsd: result.usage?.costUsd,
    ms: result.ms,
    ok,
  });
  if (result.limits) usage.setLimits(result.limits);
}

/** Pide a la herramienta sus límites actuales (Claude Code y Codex). */
export async function refreshLimits(): Promise<void> {
  const providers = useAccounts.getState().ai.providers.filter((p) => p.installed && p.signedIn !== false && reportsLimits(p.id));
  await Promise.all(
    providers.map(async (p) => {
      const limits = await bridge.ai.limits(p.id).catch(() => null);
      if (limits) useAiUsage.getState().setLimits(limits);
    }),
  );
}

export { errorMessage };
