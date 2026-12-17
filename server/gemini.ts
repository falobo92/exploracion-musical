import { createHash } from 'node:crypto';
import type { AiRunResult } from '../src/shared/types';
import { SYSTEM_PROMPT, buildPrompt, jobKey, schemaFor, type AiChoice, type AiJob } from '../src/shared/aiTasks';
import { AiError } from './ai';
import { cached, cacheKey } from './cache';
import { kv } from './store';

/**
 * Gemini con TU clave gratis de Google AI Studio (versión web).
 *
 * La clave la pegas en Ajustes y se guarda en tu Redis privado (nunca en el repositorio ni en el
 * navegador; la interfaz solo ve sus últimos 4 caracteres). También sirve la variable
 * `GEMINI_API_KEY` del proyecto en Vercel. Los modelos se descubren con tu propia clave, así
 * que cuando Google publica o retira uno no hay que tocar el código.
 */

const API = 'https://generativelanguage.googleapis.com/v1beta';
const STORE_KEY = 'atlas:ai:gemini';
export const GEMINI_KEY_PAGE = 'https://aistudio.google.com/apikey';

interface StoredKey {
  key: string;
  savedAt: number;
}

export interface GeminiModel {
  id: string;
  label: string;
  hint?: string;
}

export interface GeminiStatus {
  configured: boolean;
  /** De dónde sale la clave: guardada en Ajustes o variable de entorno. */
  source: 'settings' | 'env' | null;
  /** Últimos 4 caracteres, para reconocerla. */
  hint?: string;
  savedAt?: number;
  /** Modelos que tu clave puede usar, el recomendado primero. */
  models: GeminiModel[];
  /** Se puede guardar desde Ajustes (hay Redis). */
  canSave: boolean;
  error?: string;
}

/* ───────────── La clave ───────────── */

let keyCache: { at: number; value: StoredKey | null } | null = null;
const KEY_CACHE_MS = 30_000;

async function storedKey(): Promise<StoredKey | null> {
  if (keyCache && Date.now() - keyCache.at < KEY_CACHE_MS) return keyCache.value;
  const store = kv();
  const value = store.persistent ? await store.get<StoredKey>(STORE_KEY).catch(() => null) : null;
  keyCache = { at: Date.now(), value: value?.key ? value : null };
  return keyCache.value;
}

async function activeKey(): Promise<{ key: string; source: 'settings' | 'env'; savedAt?: number } | null> {
  const saved = await storedKey();
  if (saved) return { key: saved.key, source: 'settings', savedAt: saved.savedAt };
  const env = process.env.GEMINI_API_KEY?.trim();
  return env ? { key: env, source: 'env' } : null;
}

const fingerprint = (key: string) => createHash('sha256').update(key).digest('base64url').slice(0, 12);

/** Formato plausible de clave (las de AI Studio empiezan por «AIza», pero no se exige). */
export function looksLikeKey(key: string): boolean {
  return /^[\w.-]{20,200}$/.test(key);
}

/* ───────────── Errores de Google ───────────── */

interface GoogleError {
  status: number;
  message: string;
  reason?: string;
  state?: string;
}

function readError(status: number, text: string): GoogleError {
  try {
    const data = JSON.parse(text) as { error?: { message?: string; status?: string; details?: Array<{ reason?: string }> } };
    const err = data.error ?? {};
    return {
      status,
      message: (err.message ?? text).replace(/\s+/g, ' ').trim().slice(0, 240),
      reason: err.details?.find((d) => d.reason)?.reason,
      state: err.status,
    };
  } catch {
    return { status, message: text.replace(/\s+/g, ' ').trim().slice(0, 240) };
  }
}

/** Qué hacer con cada respuesta de error de Google. */
export function classifyGemini(error: GoogleError): { kind: 'badkey' | 'denied' | 'quota' | 'gone' | 'busy' | 'invalid' | 'other'; message: string } {
  const m = error.message.toLowerCase();
  if (error.reason === 'API_KEY_INVALID' || /api key (not valid|expired|invalid)/.test(m)) {
    return { kind: 'badkey', message: 'Google no acepta la clave de Gemini guardada. Crea una nueva en AI Studio y pégala en Ajustes.' };
  }
  if (error.status === 429 || error.state === 'RESOURCE_EXHAUSTED') {
    return { kind: 'quota', message: 'Se acabó la cuota gratis de Gemini por ahora. Vuelve a intentar en un rato (el límite diario se renueva cada día).' };
  }
  if (error.status === 404) return { kind: 'gone', message: `Ese modelo de Gemini ya no está disponible (${error.message}).` };
  if (error.status === 403) {
    if (/location|region|country/.test(m)) return { kind: 'other', message: `Gemini no está disponible desde la región del servidor (${error.message}).` };
    return { kind: 'denied', message: `Tu clave no tiene acceso a este modelo de Gemini (${error.message}).` };
  }
  if (error.status === 400 && /location|region|country/.test(m)) {
    return { kind: 'other', message: `Gemini no está disponible desde la región del servidor (${error.message}).` };
  }
  if (error.status === 400) return { kind: 'invalid', message: `Gemini rechazó la petición (${error.message}).` };
  if (error.status >= 500) return { kind: 'busy', message: 'Gemini está saturado en este momento. Intenta de nuevo en unos segundos.' };
  return { kind: 'other', message: `Gemini respondió ${error.status}: ${error.message}` };
}

class GeminiCallError extends Error {
  constructor(
    readonly kind: ReturnType<typeof classifyGemini>['kind'],
    message: string,
  ) {
    super(message);
  }
}

async function googleStream(key: string, path: string, init: { body: unknown; timeoutMs?: number }): Promise<ReadableStream<Uint8Array>> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });
  } catch (error) {
    throw new AiError(`No se pudo hablar con Gemini (${error instanceof Error ? error.message : String(error)}).`, 'NETWORK');
  }
  if (!res.ok) {
    const text = await res.text();
    const { kind, message } = classifyGemini(readError(res.status, text));
    throw new GeminiCallError(kind, message);
  }
  if (!res.body) throw new GeminiCallError('other', 'Gemini no entregó flujo de respuesta.');
  return res.body;
}

async function google(key: string, path: string, init: { body?: unknown; timeoutMs?: number } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { 'x-goog-api-key': key, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
    });
  } catch (error) {
    throw new AiError(`No se pudo hablar con Gemini (${error instanceof Error ? error.message : String(error)}).`, 'NETWORK');
  }
  const text = await res.text();
  if (!res.ok) {
    const { kind, message } = classifyGemini(readError(res.status, text));
    throw new GeminiCallError(kind, message);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GeminiCallError('other', 'Gemini devolvió una respuesta ilegible.');
  }
}

/* ───────────── Modelos ───────────── */

interface RawModel {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

/** Modelos de texto útiles, sin variantes de imagen, voz, embeddings ni alias duplicados. */
const NOT_TEXT = /embed|image|imagen|veo|tts|audio|speech|native|live|robotics|computer|aqa|learnlm|gemma|banana|research|-latest$|exp-\d|thinking-exp/i;

const version = (id: string) => Number(id.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
const tier = (id: string) => (/flash-lite|flash-8b/.test(id) ? 1 : /flash/.test(id) ? 0 : /pro/.test(id) ? 2 : 3);
const preview = (id: string) => /preview|exp/.test(id);

function hintFor(id: string): string {
  const parts = [tier(id) === 0 ? 'Rápido y bueno' : tier(id) === 1 ? 'Más ligero, más cuota gratis' : tier(id) === 2 ? 'Más cuidadoso; puede no tener cuota gratis' : 'Otro modelo'];
  if (preview(id)) parts.push('vista previa');
  return parts.join(' · ');
}

export function rankModels(raw: RawModel[]): GeminiModel[] {
  const ids = new Set<string>();
  const models: GeminiModel[] = [];
  for (const m of raw) {
    const id = (m.name ?? '').replace(/^models\//, '');
    if (!id.startsWith('gemini-') || NOT_TEXT.test(id) || ids.has(id)) continue;
    if (!(m.supportedGenerationMethods ?? []).includes('generateContent')) continue;
    ids.add(id);
    models.push({ id, label: (m.displayName || id).replace(/\s*\(.*\)$/, ''), hint: hintFor(id) });
  }
  // Las versiones fijadas («-001») sobran si está el modelo base.
  const visible = models.filter((m) => !(/-\d{3}$/.test(m.id) && ids.has(m.id.replace(/-\d{3}$/, ''))));
  const sorted = visible.sort(
    (a, b) =>
      Number(preview(a.id)) - Number(preview(b.id)) ||
      tier(a.id) - tier(b.id) ||
      version(b.id) - version(a.id) ||
      a.id.length - b.id.length ||
      a.id.localeCompare(b.id),
  );
  // Que siempre quede el mejor de cada familia (Flash, Flash-Lite, Pro) para poder elegirlo.
  const firsts = [0, 1, 2].map((t) => sorted.find((m) => tier(m.id) === t)).filter((m): m is GeminiModel => Boolean(m));
  const rest = sorted.filter((m) => !firsts.includes(m));
  const keep = new Set([...firsts, ...rest].slice(0, 8));
  return sorted.filter((m) => keep.has(m));
}

async function listModels(key: string, fresh = false): Promise<GeminiModel[]> {
  return cached(
    cacheKey('gemini-models', fingerprint(key)),
    6 * 3600,
    async () => {
      const raw: RawModel[] = [];
      let token = '';
      for (let page = 0; page < 4; page++) {
        const data = (await google(key, `/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`)) as { models?: RawModel[]; nextPageToken?: string };
        raw.push(...(data.models ?? []));
        if (!data.nextPageToken) break;
        token = data.nextPageToken;
      }
      return rankModels(raw);
    },
    { fresh, keep: (models) => models.length > 0 },
  );
}

/** El modelo pedido (si tu clave lo tiene) y, detrás, los de respaldo por si se acaba la cuota. */
export function modelChain(models: GeminiModel[], wanted: unknown): string[] {
  const ids = models.map((m) => m.id);
  const first = typeof wanted === 'string' && ids.includes(wanted) ? wanted : ids[0];
  if (!first) return [];
  const backups = ids.filter((id) => id !== first && tier(id) <= 1).slice(0, 2);
  return [first, ...backups];
}

/* ───────────── Estado, guardar y quitar ───────────── */

export async function geminiStatus(): Promise<GeminiStatus> {
  const canSave = kv().persistent;
  const active = await activeKey().catch(() => null);
  if (!active) return { configured: false, source: null, models: [], canSave };
  const base: GeminiStatus = { configured: true, source: active.source, hint: active.key.slice(-4), savedAt: active.savedAt, models: [], canSave };
  try {
    return { ...base, models: await listModels(active.key) };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function saveGeminiKey(input: string): Promise<GeminiStatus> {
  const key = input.trim();
  if (!looksLikeKey(key)) throw new AiError('Eso no parece una clave de Gemini. Cópiala completa desde AI Studio.', 'UNSUPPORTED');
  const store = kv();
  if (!store.persistent) throw new AiError('Para guardar la clave conecta Redis (Upstash) al proyecto en Vercel → Storage.', 'UNSUPPORTED');
  let models: GeminiModel[];
  try {
    models = await listModels(key, true);
  } catch (error) {
    if (error instanceof GeminiCallError) {
      throw new AiError(error.kind === 'badkey' ? 'Google no aceptó esa clave. Revisa que esté completa.' : error.message, 'UNSUPPORTED');
    }
    throw error;
  }
  if (!models.length) throw new AiError('La clave funciona, pero no tiene modelos de texto de Gemini disponibles.', 'UNSUPPORTED');
  const value: StoredKey = { key, savedAt: Date.now() };
  await store.set(STORE_KEY, value);
  keyCache = { at: Date.now(), value };
  return geminiStatus();
}

export async function removeGeminiKey(): Promise<GeminiStatus> {
  const store = kv();
  if (store.persistent) await store.del(STORE_KEY);
  keyCache = { at: Date.now(), value: null };
  return geminiStatus();
}

/* ───────────── Pedir un texto ───────────── */

interface GenerateResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
}

/** Extrae el texto de la respuesta (sin las partes de razonamiento). */
export function responseText(data: GenerateResponse): string {
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('');
  if (!text) {
    const why = data.promptFeedback?.blockReason ?? candidate?.finishReason ?? 'sin texto';
    throw new GeminiCallError('other', `Gemini no devolvió una respuesta (${why}).`);
  }
  return text;
}

const THINKING = new Set(['low', 'high']);

/** Primero con el nivel de razonamiento y esquema JSON pedidos; si el modelo no los acepta, sin ellos. */
function generationConfig(
  model: string,
  level: number,
  effort: string | undefined,
  task: AiJob['task'],
  schema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const temperature = task === 'info' ? 0.35 : task === 'picks' ? 0.5 : 0.65;
  const config: Record<string, unknown> = { maxOutputTokens: 8192, temperature };
  if (schema) {
    config.responseMimeType = 'application/json';
    if (level === 0) config.responseJsonSchema = schema;
  }
  if (level === 0 && effort && THINKING.has(effort)) {
    const ver = version(model);
    if (ver >= 3) config.thinkingConfig = { thinkingLevel: effort };
    else if (ver >= 2.5) config.thinkingConfig = { thinkingBudget: effort === 'high' ? 2048 : 0 };
  }
  return config;
}

async function runWith(
  key: string,
  model: string,
  prompt: string,
  effort: string | undefined,
  task: AiJob['task'],
  schema: Record<string, unknown> | undefined,
  deadline: number,
  onDelta?: (delta: string) => void,
): Promise<AiRunResult> {
  const started = Date.now();
  let lastError: unknown;
  for (let level = 0; level < 2; level++) {
    const timeoutMs = deadline - Date.now();
    if (timeoutMs < 3000) break;
    const body = {
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: generationConfig(model, level, effort, task, schema),
    };
    try {
      if (!onDelta) {
        const data = (await google(key, `/models/${encodeURIComponent(model)}:generateContent`, { timeoutMs, body })) as GenerateResponse;
        const usage = data.usageMetadata;
        return {
          text: responseText(data),
          model,
          ms: Date.now() - started,
          usage: usage
            ? { input: usage.promptTokenCount ?? 0, output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), cached: usage.cachedContentTokenCount }
            : undefined,
        };
      }
      const stream = await googleStream(key, `/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { timeoutMs, body });
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let text = '';
      let usage: GenerateResponse['usageMetadata'];
      let blockReason: string | undefined;
      let finishReason: string | undefined;
      const takeEvent = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === '[DONE]') return;
        try {
          const chunk = JSON.parse(raw) as GenerateResponse;
          if (chunk.usageMetadata) usage = chunk.usageMetadata;
          if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
          const cand = chunk.candidates?.[0];
          if (cand?.finishReason) finishReason = cand.finishReason;
          const delta = (cand?.content?.parts ?? [])
            .filter((p) => !p.thought)
            .map((p) => p.text ?? '')
            .join('');
          if (delta) {
            text += delta;
            onDelta(delta);
          }
        } catch {
          // trozo SSE incompleto o inválido: se ignora
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) takeEvent(l);
      }
      if (buf.trim()) takeEvent(buf);
      if (!text) throw new GeminiCallError('other', `Gemini no devolvió una respuesta (${blockReason ?? finishReason ?? 'sin texto'}).`);
      return {
        text,
        model,
        ms: Date.now() - started,
        usage: usage
          ? { input: usage.promptTokenCount ?? 0, output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), cached: usage.cachedContentTokenCount }
          : undefined,
      };
    } catch (error) {
      lastError = error;
      if (!(error instanceof GeminiCallError && error.kind === 'invalid')) throw error;
    }
  }
  throw lastError ?? new AiError('Gemini tardó demasiado en responder.', 'UPSTREAM');
}

async function runGemini(job: AiJob, choice: AiChoice | undefined, fresh = false, onDelta?: (delta: string) => void): Promise<AiRunResult> {
  const active = await activeKey();
  if (!active) throw new AiError('Pega tu clave gratis de Gemini en Ajustes → Inteligencia artificial.', 'UNSUPPORTED');
  let models: GeminiModel[];
  try {
    models = await listModels(active.key);
  } catch (error) {
    if (error instanceof GeminiCallError) throw new AiError(error.message, 'UNSUPPORTED');
    throw error;
  }
  const chain = modelChain(models, choice?.model);
  if (!chain.length) throw new AiError('Tu clave no tiene modelos de texto de Gemini disponibles.', 'UNSUPPORTED');
  const prompt = buildPrompt(job);
  const schema = schemaFor(job);
  // Las canciones cambian a propósito en cada pedido; notas y fichas se guardan.
  const run = async () => {
    const deadline = Date.now() + 52_000;
    let lastError: unknown;
    for (const model of chain) {
      let emitted = false;
      const forward = onDelta
        ? (delta: string) => {
            emitted = true;
            onDelta(delta);
          }
        : undefined;
      try {
        return await runWith(active.key, model, prompt, choice?.effort, job.task, schema, deadline, forward);
      } catch (error) {
        lastError = error;
        if (emitted) break;
        // Sin cuota, saturado o retirado: se prueba el siguiente modelo de respaldo.
        if (!(error instanceof GeminiCallError && ['quota', 'busy', 'gone', 'denied'].includes(error.kind))) break;
        if (error.kind === 'gone') void listModels(active.key, true).catch(() => undefined);
        if (deadline - Date.now() < 8000) break;
      }
    }
    if (lastError instanceof GeminiCallError) {
      throw new AiError(lastError.message, lastError.kind === 'badkey' ? 'UNSUPPORTED' : 'UPSTREAM', lastError.kind === 'quota' ? 'quota' : undefined);
    }
    throw lastError;
  };
  if (job.task === 'picks') return run();
  return cached(
    cacheKey('run', `gemini:${chain[0]}`, choice?.effort ?? '', jobKey(job)),
    30 * 24 * 3600,
    async () => {
      const res = await run();
      return res;
    },
    { fresh },
  ).then((res) => {
    if (onDelta && res.text) onDelta(res.text);
    return res;
  });
}

/** Una tarea (canciones, nota, ficha o pregunta) con tu clave de Gemini. */
export function geminiRun(job: AiJob, choice: AiChoice | undefined, fresh = false): Promise<AiRunResult> {
  return runGemini(job, choice, fresh);
}

/** Igual que `geminiRun`, emitiendo cada fragmento en vivo por `onDelta`. */
export function geminiStream(job: AiJob, choice: AiChoice | undefined, onDelta: (delta: string) => void, fresh = false): Promise<AiRunResult> {
  return runGemini(job, choice, fresh, onDelta);
}

/** Solo para pruebas: olvida la clave leída hace poco. */
export function resetGeminiForTests(): void {
  keyCache = null;
}
