import { AI_PROMPT_VERSION, JsonObjectStream, PicksReader, SceneReader, cacheableAnswer, jobKey, type AiJob, type AiResult, type AiTaskId } from '@shared/aiTasks';
import { modelLabel, resolveChoice } from '@shared/aiModels';
import { picksBudget, reportsLimits, sceneBudget, type AiFailureKind } from '@shared/aiUsage';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import { COMPAT_PROVIDERS, isCompatId } from '@shared/aiApi';
import { isCli } from '@shared/aiDevices';
import { normalize } from '@shared/text';
import { bridge, errorMessage, isLoginError } from '@/platform/bridge';
import { pickAi, useAccounts } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useAiUsage } from '@/stores/aiUsage';
import { cacheGet, cacheSet } from './cache';
import { clearQuota, isQuotaFailure, noteQuotaFailure, quotaBlockedUntil, quotaMessage, quotaResetKnown } from './aiQuota';

/**
 * Todas las llamadas a la IA pasan por aquí: elige la IA y el modelo de Ajustes, recibe el texto
 * mientras se escribe, anota el uso y cuida el cupo: guarda lo que se puede repetir, une pedidos
 * idénticos y no insiste donde ya no queda.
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
  /** Guardar la respuesta (ms). Sin valor, lo que corresponda a la tarea. */
  cacheMs?: number;
  /** Ignorar la caché (y reemplazarla). */
  fresh?: boolean;
}

const isCliQuotaBlocked = (provider: AiProviderStatus): boolean => {
  if (!isCli(provider.id)) return false;
  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  return Boolean(quotaBlockedUntil(provider.id, choice.model));
};

/** La IA que se usará ahora (la elegida en Ajustes si está lista y con cupo; si no, la primera conectada). */
export function activeAi(): AiProviderStatus | null {
  const { providers } = useAccounts.getState().ai;
  const available = providers.filter((p) => !isCliQuotaBlocked(p));
  return pickAi({ providers: available }, useSettings.getState().aiProvider);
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

/** La IA contestó que no recuerda canciones seguras: es una respuesta, no un fallo que otra deba reintentar. */
class NoSongsError extends AiRunError {
  constructor(provider: AiProviderStatus) {
    super('empty', `${provider.label} no recordó canciones seguras para esto, así que busqué en YouTube Music y en los catálogos.`);
  }
}

/** `{"picks":[]}` entero: un texto cortado antes de las canciones no cuenta. */
const NO_SONGS_RE = /"picks"\s*:\s*\[\s*\]/;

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

const DAY = 24 * 3600_000;
const DEFAULT_TTL: Partial<Record<AiTaskId, number>> = { picks: 14 * DAY, leads: 14 * DAY, doubts: 30 * DAY, places: 60 * DAY };
const NO_SONGS_TTL = DAY;

function cacheTtl(job: AiJob, explicit?: number): number {
  if (explicit !== undefined) return explicit;
  // Al azar, «otra selección» y «Para mí» se piden para oír algo distinto.
  if (job.task === 'picks' && (job.input.surprise || job.input.variant || job.input.lean)) return 0;
  return DEFAULT_TTL[job.task] ?? 0;
}

/**
 * La tarea tal como cuenta para reconocerla. Los artistas que evitar dependen de cuánto alcanzaron a
 * responder los catálogos (y quien usa las canciones los filtra igual), y el enfoque se sortea: con
 * ellos en la clave, casi ningún pedido repetido coincidiría.
 */
function keyedJob(job: AiJob): AiJob {
  const text = (value: string) => normalize(value).replace(/\s+/g, ' ').trim();
  if (job.task === 'picks') {
    const { avoidArtists, angle, ...input } = job.input;
    return { task: 'picks', input: { ...(input.variant ? job.input : input), text: text(input.text) } };
  }
  if (job.task === 'leads') {
    const { avoidArtists, ...input } = job.input;
    return { task: 'leads', input: { ...input, text: text(input.text) } };
  }
  return job;
}

/** Modelo efectivo que usará «Automático» si la IA ya informó su catálogo. */
function effectiveModelFor(provider: AiProviderStatus, choice: { model: string; effort: string }): string {
  if (choice.model) return choice.model;
  if (provider.id === 'claude') return 'sonnet';
  if (provider.id === 'gemini' && (!choice.effort || choice.effort === 'low') && provider.models?.length) {
    const fast =
      provider.models.find((m) => /^gemini.*carbon.*-low$/i.test(m)) ??
      provider.models.find((m) => /^gemini.*flash.*-low$/i.test(m)) ??
      provider.models.find((m) => /^gemini.*flash$/i.test(m));
    if (fast) return fast;
  }
  return provider.models?.[0] ?? '';
}

function cacheKeyFor(job: AiJob, provider: AiProviderStatus): string {
  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  const model = effectiveModelFor(provider, choice);
  return JSON.stringify(['ai.run', AI_PROMPT_VERSION, provider.id, model, choice.effort, jobKey(keyedJob(job))]);
}

/** Lo que se guarda: la respuesta, o que no hubo canciones. */
type Stored = AiResult & { noSongs?: boolean };

/** Una respuesta en prosa a una tarea que pide JSON no se guarda: repetiría el fallo durante semanas. */
function worthKeeping(task: AiTaskId, result: AiResult): boolean {
  if (!cacheableAnswer(task, result)) return false;
  return (task !== 'leads' && task !== 'doubts' && task !== 'places') || new JsonObjectStream().push(result.text).length > 0;
}

/** Lo guardado para esa tarea con la IA activa, sin llamarla (o null). */
export async function cachedAi(job: AiJob): Promise<AiRun | null> {
  const provider = activeAi();
  if (!provider) return null;
  const hit = await cacheGet<Stored>(cacheKeyFor(job, provider));
  return hit && !hit.v.noSongs ? { ...hit.v, provider, cached: true, at: hit.at } : null;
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

/** Una llamada en curso y quienes la esperan. */
interface Flight {
  controller: AbortController;
  waiting: number;
  listeners: Set<(text: string) => void>;
  /** Texto del intento actual, para quien se suma tarde. */
  text: string;
  /** Alguien ya lo vio en pantalla: no se cambia de IA. */
  written: boolean;
  answer: Promise<AiRun>;
}

const flights = new Map<string, Flight>();

export async function runAi(job: AiJob, options: RunOptions = {}): Promise<AiRun> {
  const { signal, onText, fresh, cacheMs } = options;
  signal?.throwIfAborted();
  const first = activeAi();
  if (!first) throw new NoAiError();
  const key = JSON.stringify([cacheKeyFor(job, first), Boolean(fresh), cacheMs]);
  let flight = flights.get(key);
  const joined = Boolean(flight);
  if (!flight) {
    flight = { controller: new AbortController(), waiting: 0, listeners: new Set(), text: '', written: false } as unknown as Flight;
    flights.set(key, flight);
  }
  const shared = flight;
  shared.waiting++;
  if (onText) {
    shared.listeners.add(onText);
    if (shared.text) {
      shared.written ||= Boolean(shared.text.trim());
      onText(shared.text);
    }
  }
  if (!joined) {
    shared.answer = runChain(first, job, options, shared).finally(() => {
      if (flights.get(key) === shared) flights.delete(key);
    });
  }

  let leave: () => void = () => undefined;
  try {
    if (!signal) return await shared.answer;
    return await new Promise<AiRun>((resolve, reject) => {
      leave = () => {
        if (onText) shared.listeners.delete(onText);
        // Cancelar corta la llamada solo cuando ya nadie la espera.
        if (--shared.waiting === 0) {
          if (flights.get(key) === shared) flights.delete(key);
          shared.controller.abort();
        }
        reject(new DOMException('cancelado', 'AbortError'));
      };
      signal.addEventListener('abort', leave, { once: true });
      shared.answer.then(resolve, reject);
      if (signal.aborted) leave();
    });
  } finally {
    signal?.removeEventListener('abort', leave);
    if (onText) shared.listeners.delete(onText);
  }
}

async function runChain(first: AiProviderStatus, job: AiJob, options: RunOptions, flight: Flight): Promise<AiRun> {
  // Investigar escenas en la web solo lo hacen las herramientas con cuenta: no hay respaldo con clave.
  const chain = job.task === 'scene' ? [first] : aiChain(first);
  const { signal } = flight.controller;
  let unreadable = 0;
  for (let i = 0; ; i++) {
    flight.text = '';
    try {
      return await runWith(chain[i], job, {
        cacheMs: options.cacheMs,
        fresh: options.fresh,
        signal,
        onText: (text) => {
          flight.text = text;
          // Aunque nadie escuche `onText`, una respuesta no vacía ya gastó cuota: no repetir en el respaldo.
          flight.written ||= Boolean(text.trim());
          for (const listener of flight.listeners) listener(text);
        },
      });
    } catch (error) {
      // Una respuesta ilegible o en blanco pasa al respaldo una sola vez si nadie la mostró todavía.
      const kind = failureKind(error);
      if (kind === 'invalid' || kind === 'empty') unreadable++;
      const shown = flight.listeners.size > 0 && flight.written;
      const spentWithoutListeners = flight.listeners.size === 0 && flight.written && kind !== 'invalid' && kind !== 'empty';
      // Con texto ya en pantalla no se mezclan dos respuestas; cancelar es cancelar.
      if (shown || spentWithoutListeners || signal.aborted || error instanceof NoSongsError || unreadable > 1 || i + 1 >= chain.length) throw error;
    }
  }
}

async function runWith(provider: AiProviderStatus, job: AiJob, options: RunOptions): Promise<AiRun> {
  if (job.task === 'scene' && !SCENE_CLIS.has(provider.id)) {
    throw new AiRunError('error', `${provider.label} no admite investigación web de escenas.`);
  }
  const ttl = cacheTtl(job, options.cacheMs);
  const key = ttl ? cacheKeyFor(job, provider) : '';
  if (key && !options.fresh) {
    const hit = await cacheGet<Stored>(key);
    if (hit) {
      options.onText?.(hit.v.text);
      if (hit.v.noSongs) throw new NoSongsError(provider);
      return { ...hit.v, provider, cached: true, at: hit.at };
    }
  }

  const choice = resolveChoice(provider, useSettings.getState().aiChoices[provider.id]);
  options.signal?.throwIfAborted();
  // Lo guardado se sigue sirviendo sin cupo; llamar, no.
  // «Actualizar» es pedirlo a propósito: puede que el cupo ya haya vuelto.
  const blockedUntil = options.fresh ? null : quotaBlockedUntil(provider.id, choice.model);
  if (blockedUntil) throw new AiRunError('error', quotaMessage(provider.label, blockedUntil, quotaResetKnown(provider.id, choice.model)));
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
    clearQuota(provider.id, choice.model);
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
      if (job.task === 'picks' && problem === 'empty' && !result.truncated && NO_SONGS_RE.test(result.text)) {
        if (key) void cacheSet<Stored>(key, { ...result, limits: undefined, noSongs: true }, Math.min(ttl, NO_SONGS_TTL));
        throw new NoSongsError(provider);
      }
      throw new AiRunError(problem, problem === 'invalid'
        ? `${provider.label} respondió en un formato que no pude leer.`
        : result.text.trim()
          ? `${provider.label} no recordó canciones seguras para esto, así que busqué en YouTube Music y en los catálogos.`
          : `${provider.label} terminó sin devolver texto.`);
    }
    if (result.text !== text && !options.signal?.aborted) options.onText?.(result.text);
    record(provider, job, result, true, { firstMs });
    if (key && worthKeeping(job.task, result)) void cacheSet(key, { ...result, limits: undefined }, ttl);
    return { ...result, provider };
  } catch (error) {
    if (!options.signal?.aborted) {
      record(provider, job, { text: '', model: choice.model || undefined, ms: Date.now() - started }, false, { firstMs, failure: failureKind(error) });
      if (isQuotaFailure(error)) noteQuotaFailure(provider.id, choice.model);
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
