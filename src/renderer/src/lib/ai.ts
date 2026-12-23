import { AI_PROMPT_VERSION, PicksReader, SceneReader, cacheableAnswer, jobKey, type AiJob, type AiResult } from '@shared/aiTasks';
import { modelLabel, resolveChoice } from '@shared/aiModels';
import { picksBudget, reportsLimits, sceneBudget, type AiFailureKind } from '@shared/aiUsage';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import { COMPAT_PROVIDERS, isCompatId } from '@shared/aiApi';
import { isCli } from '@shared/aiDevices';
import { bridge, errorMessage, isLoginError } from '@/platform/bridge';
import { pickAi, useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useAiUsage } from '@/stores/aiUsage';
import { cacheGet, cacheSet } from './cache';

/**
 * Todas las llamadas a la IA pasan por aquí: elige la IA y el modelo de Ajustes, recibe el texto
 * mientras se escribe, guarda en caché lo que no cambia (notas y fichas) y anota el uso.
 */

export interface AiRun extends AiResult {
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
  if (isCompatId(provider.id)) return `Escrito por ${model ?? provider.label} con tu clave de ${provider.label}`;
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

/** Un fallo con su tipo (para el monitor de uso y para el mensaje que ve la persona). */
export class AiRunError extends Error {
  constructor(readonly kind: AiFailureKind, message: string) {
    super(message);
  }
}

/** Qué tipo de fallo fue (lo que no es nuestro es un error del proveedor). */
export function failureKind(error: unknown): AiFailureKind {
  return error instanceof AiRunError ? error.kind : 'error';
}

/**
 * Una selección sin canciones válidas no es un éxito aunque el texto no esté en blanco:
 * `{"picks":[]}` es respuesta vacía; prosa o un JSON que no se entiende, formato inválido.
 */
export function picksProblem(text: string): AiFailureKind | null {
  if (!text.trim()) return 'empty';
  const reader = new PicksReader();
  reader.push(text);
  if (reader.picks.length) return null;
  return reader.meta || reader.description ? 'empty' : 'invalid';
}

export function sceneProblem(text: string): AiFailureKind | null {
  if (!text.trim()) return 'empty';
  const reader = new SceneReader();
  reader.push(text);
  return reader.artists.length ? null : 'invalid';
}

const SCENE_CLIS = new Set(['claude', 'chatgpt', 'gemini']);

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
  const hit = await cacheGet<AiResult>(cacheKeyFor(job, provider));
  return hit ? { ...hit.v, provider, cached: true, at: hit.at } : null;
}

/** Las IA que entran solas como respaldo: con clave y con uso gratis, para que no cueste dinero. */
const BACKUPS = ['geminiKey', 'groq', 'openrouter'] as const;

/** La IA elegida y, con el respaldo activado, las gratuitas que tengas conectadas. Un modelo local no sale de tu equipo. */
export function aiChain(first: AiProviderStatus): AiProviderStatus[] {
  if (first.id === 'ollama' || !useSettings.getState().aiBackup) return [first];
  const { providers } = useAccounts.getState().ai;
  const backups = BACKUPS.filter((id) => id !== first.id && (!isCompatId(id) || COMPAT_PROVIDERS[id].free))
    .map((id) => providers.find((p) => p.id === id && p.installed && p.signedIn === true && !p.error))
    .filter((p): p is AiProviderStatus => Boolean(p));
  return [first, ...backups];
}

export async function runAi(job: AiJob, options: RunOptions = {}): Promise<AiRun> {
  options.signal?.throwIfAborted();
  const first = activeAi();
  if (!first) throw new NoAiError();
  // Investigar escenas en la web solo lo hacen las herramientas con cuenta: no hay respaldo con clave.
  const chain = job.task === 'scene' ? [first] : aiChain(first);
  for (let i = 0; ; i++) {
    let written = false;
    try {
      return await runWith(chain[i], job, {
        ...options,
        onText: (text) => {
          written ||= Boolean(options.onText && text.trim());
          options.onText?.(text);
        },
      });
    } catch (error) {
      // Con texto ya en pantalla no se mezclan dos respuestas; cancelar es cancelar.
      if (written || options.signal?.aborted || i + 1 >= chain.length) throw error;
    }
  }
}

async function runWith(provider: AiProviderStatus, job: AiJob, options: RunOptions): Promise<AiRun> {
  if (job.task === 'scene' && !SCENE_CLIS.has(provider.id)) {
    throw new AiRunError('error', `${provider.label} no admite investigación web de escenas.`);
  }
  const key = options.cacheMs ? cacheKeyFor(job, provider) : '';
  if (key && !options.fresh) {
    const hit = await cacheGet<AiResult>(key);
    if (hit) {
      options.onText?.(hit.v.text);
      return { ...hit.v, provider, cached: true, at: hit.at };
    }
  }

  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  options.signal?.throwIfAborted();
  const id = newStreamId();
  let text = '';
  const started = Date.now();
  let firstMs: number | undefined;
  /** Para elegir canciones: tres plazos independientes. Para escena web: solo el plazo total absoluto (300 s). */
  const budget =
    job.task === 'picks' || job.task === 'leads'
      ? picksBudget(provider.id, job.input.count, choice.effort)
      : job.task === 'scene'
        ? sceneBudget()
        : null;
  let firstTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  const slowEffort = choice.effort && ['high', 'xhigh', 'max'].includes(choice.effort);
  const giveUp = (kind: AiFailureKind, what: string) =>
    cancel(
      new AiRunError(
        kind,
        `${provider.label} ${what}${slowEffort ? ' (el razonamiento está en nivel alto)' : ''}. Continué con los catálogos musicales.`,
      ),
    );
  const stop = listen(id, (chunk) => {
    text += chunk;
    firstMs ??= Date.now() - started;
    // Mientras llega texto solo corre el plazo de silencio: nunca se corta un flujo activo antes del total.
    clearTimeout(firstTimer);
    if (budget?.idleMs) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => giveUp('idle', 'dejó de responder'), budget.idleMs);
    }
    if (!options.signal?.aborted) options.onText?.(text);
  });
  let interrupt: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const cancel = (reason: Error) => {
    interrupt(reason);
    void bridge.ai.cancel(id).catch(() => undefined);
  };
  const onAbort = () => cancel(new DOMException('cancelado', 'AbortError'));
  if (budget) {
    if (budget.firstMs) firstTimer = setTimeout(() => giveUp('first', 'no empezó a responder a tiempo'), budget.firstMs);
    totalTimer = setTimeout(() => giveUp('total', 'tardó demasiado'), budget.totalMs);
  }
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const result: AiResult = await Promise.race([bridge.ai.run(job, provider.id, choice, id), interrupted]);
    // Una respuesta entregada de una vez también tiene tiempo al primer texto.
    if (result.text.trim()) firstMs ??= Date.now() - started;
    const problem =
      job.task === 'picks'
        ? picksProblem(result.text)
        : job.task === 'scene'
          ? sceneProblem(result.text)
          : result.text.trim()
            ? null
            : 'empty';
    if (problem) {
      if (result.text !== text && !options.signal?.aborted) options.onText?.(result.text);
      throw new AiRunError(problem, problem === 'invalid'
        ? `${provider.label} respondió en un formato que no pude leer.`
        : result.text.trim()
          ? `${provider.label} no recordó canciones seguras para esto, así que busqué en YouTube Music y en los catálogos.`
          : `${provider.label} terminó sin devolver texto.`);
    }
    if (result.text !== text && !options.signal?.aborted) options.onText?.(result.text);
    record(provider, job, result, true, { firstMs });
    if (key && cacheableAnswer(job.task, result)) void cacheSet(key, { ...result, limits: undefined }, options.cacheMs!);
    return { ...result, provider };
  } catch (error) {
    if (!options.signal?.aborted) {
      record(provider, job, { text: '', model: choice.model || undefined, ms: Date.now() - started }, false, { firstMs, failure: failureKind(error) });
      // Sesión caducada: se vuelve a mirar el estado de la IA para que Ajustes lo muestre.
      if (isLoginError(error) && isCli(provider.id)) void useAccounts.getState().refreshAi();
    }
    throw error;
  } finally {
    clearTimeout(firstTimer);
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
    stop();
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function record(provider: AiProviderStatus, job: AiJob, result: AiRunResult, ok: boolean, extra: { firstMs?: number; failure?: AiFailureKind } = {}): void {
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
    firstMs: extra.firstMs,
    failure: ok ? undefined : extra.failure ?? 'error',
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
