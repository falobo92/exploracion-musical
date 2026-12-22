import { createHash } from 'node:crypto';
import { AiApiError, COMPAT_IDS, COMPAT_PROVIDERS, compatChain, compatModels, compatRun, type CompatSpec, type KeyStatus } from '../src/shared/aiApi';
import { cacheableAnswer, jobKey, type AiChoice, type AiJob, type AiResult } from '../src/shared/aiTasks';
import type { CompatAiId } from '../src/shared/types';
import { AiError, ClientAbort, sharedAnswer } from './ai';
import { cached, cacheKey } from './cache';
import { kv } from './store';
import { looksLikeKey } from './gemini';

/**
 * Claves de Groq, OpenRouter, Mistral y DeepSeek en la versión web. Como la de Gemini: se guardan
 * en tu Redis privado (o en una variable del proyecto) y la interfaz solo ve los últimos 4 caracteres.
 */

interface StoredKey {
  key: string;
  savedAt: number;
}

const storeKey = (id: CompatAiId) => `atlas:ai:${id}`;
const fingerprint = (key: string) => createHash('sha256').update(key).digest('base64url').slice(0, 12);

async function activeKey(spec: CompatSpec): Promise<{ key: string; source: 'settings' | 'env'; savedAt?: number } | null> {
  const store = kv();
  const saved = store.persistent ? await store.get<StoredKey>(storeKey(spec.id)) : null;
  if (saved?.key) return { key: saved.key, source: 'settings', savedAt: saved.savedAt };
  const env = store.ownKeysOnly ? undefined : process.env[spec.env]?.trim();
  return env ? { key: env, source: 'env' } : null;
}

const listModels = (spec: CompatSpec, key: string, fresh = false) =>
  cached(cacheKey('compat-models', spec.id, fingerprint(key)), 6 * 3600, () => compatModels(fetch, spec, key), { fresh, keep: (m) => m.length > 0 });

const view = (models: string[]) => models.map((id) => ({ id, label: id.replace(/^[^/]+\//, '') }));

export async function compatStatus(id: CompatAiId): Promise<KeyStatus> {
  const spec = COMPAT_PROVIDERS[id];
  const canSave = kv().persistent;
  let active: Awaited<ReturnType<typeof activeKey>>;
  try {
    active = await activeKey(spec);
  } catch {
    return { configured: false, source: null, models: [], canSave, error: `No se pudo leer la configuración de ${spec.label}.` };
  }
  if (!active) return { configured: false, source: null, models: [], canSave };
  const base: KeyStatus = { configured: true, source: active.source, hint: active.key.slice(-4), savedAt: active.savedAt, models: [], canSave };
  try {
    return { ...base, models: view(await listModels(spec, active.key)) };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function compatStatuses(): Promise<Record<CompatAiId, KeyStatus>> {
  const all = await Promise.all(COMPAT_IDS.map(async (id) => [id, await compatStatus(id)] as const));
  return Object.fromEntries(all) as Record<CompatAiId, KeyStatus>;
}

export async function saveCompatKey(id: CompatAiId, input: string): Promise<KeyStatus> {
  const spec = COMPAT_PROVIDERS[id];
  const key = input.trim();
  if (!looksLikeKey(key)) throw new AiError(`Eso no parece una clave de ${spec.label}. Cópiala completa.`, 'UNSUPPORTED');
  const store = kv();
  if (!store.persistent) throw new AiError('Para guardar la clave conecta Redis (Upstash) al proyecto en Vercel → Storage.', 'UNSUPPORTED');
  try {
    const models = await listModels(spec, key, true);
    if (!models.length) throw new AiError(`La clave funciona, pero ${spec.label} no ofrece modelos de texto con ella.`, 'UNSUPPORTED');
  } catch (error) {
    if (error instanceof AiApiError) throw new AiError(error.message, 'UNSUPPORTED');
    throw error;
  }
  await store.set(storeKey(id), { key, savedAt: Date.now() } satisfies StoredKey);
  return compatStatus(id);
}

export async function removeCompatKey(id: CompatAiId): Promise<KeyStatus> {
  const store = kv();
  if (store.persistent) await store.del(storeKey(id));
  return compatStatus(id);
}

/** Una tarea con tu clave; si al modelo se le acaba el cupo, prueba los de reserva. */
export async function compatJob(
  id: CompatAiId,
  job: AiJob,
  choice: AiChoice | undefined,
  options: { fresh?: boolean; signal?: AbortSignal; onDelta?: (delta: string) => void } = {},
): Promise<AiResult> {
  const { fresh, signal, onDelta } = options;
  const spec = COMPAT_PROVIDERS[id];
  if (signal?.aborted) throw new ClientAbort();
  const deadline = Date.now() + 52_000;
  const active = await activeKey(spec);
  if (!active) throw new AiError(`Pega tu clave de ${spec.label} en Ajustes → Inteligencia artificial.`, 'UNSUPPORTED');
  let sent = false;
  const run = async (): Promise<AiResult> => {
    let lastError: unknown;
    try {
      const chain = compatChain(spec, await listModels(spec, active.key), choice?.model);
      if (!chain.length) throw new AiApiError('gone', `Tu clave de ${spec.label} no tiene modelos de texto disponibles.`);
      for (const model of chain) {
        signal?.throwIfAborted();
        try {
          return await compatRun(fetch, spec, active.key, model, job, choice, {
            signal,
            timeoutMs: deadline - Date.now(),
            onDelta: onDelta && ((delta) => ((sent = true), onDelta(delta))),
          });
        } catch (error) {
          lastError = error;
          const retry = error instanceof AiApiError && ['quota', 'busy', 'gone'].includes(error.kind);
          if (sent || signal?.aborted || !retry || deadline - Date.now() < 8000) break;
        }
      }
      throw lastError;
    } catch (error) {
      if (signal?.aborted) throw new ClientAbort();
      if (error instanceof AiApiError) {
        const code = error.kind === 'network' ? 'NETWORK' : error.kind === 'badkey' || error.kind === 'billing' ? 'UNSUPPORTED' : 'UPSTREAM';
        throw new AiError(error.message, code, error.kind === 'quota' ? 'quota' : undefined);
      }
      throw error;
    }
  };
  // Las canciones cambian a propósito en cada pedido; fichas y respuestas enteras se guardan.
  if (job.task === 'picks') return run();
  const res = await sharedAnswer(signal, () =>
    cached(cacheKey('run', id, choice?.model ?? '', choice?.effort ?? '', jobKey(job)), 30 * 24 * 3600, run, { fresh, keep: (r) => cacheableAnswer(job.task, r) }),
  );
  if (onDelta && !sent && res.text) onDelta(res.text);
  return res;
}
