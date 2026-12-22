import { encodeBridgeError } from '../src/shared/bridge';
import { KEY_IDS, isKeyId, keyProvider, type KeyProviderId, type KeyStatus } from '../src/shared/aiApi';
import type { AiChoice, AiJob } from '../src/shared/aiTasks';
import type { AiProviderStatus, AiRunResult } from '../src/shared/types';
import { AiError, ClientAbort } from './ai';
import { compatJob, compatStatus, removeCompatKey, saveCompatKey } from './compat';
import { geminiRun, geminiStatus, geminiStream, removeGeminiKey, saveGeminiKey } from './gemini';
import { memoryKv, type Kv } from './store';

/** Las IA con clave en un aparato tuyo (escritorio o teléfono): el mismo código que usa la web. */

/** Solo las claves se guardan de verdad; los modelos y las respuestas, en memoria. */
export const isSecret = (key: string) => key.startsWith('atlas:ai:');

export interface SecretStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export function deviceKv(secrets: SecretStore): Kv {
  const memory = memoryKv();
  return {
    persistent: true,
    ownKeysOnly: true,
    get: async <T>(key: string) => (isSecret(key) ? (((await secrets.get(key)) as T | undefined) ?? null) : memory.get<T>(key)),
    set: async (key, value, options) => {
      if (!isSecret(key)) return memory.set(key, value, options);
      await secrets.set(key, value);
      return true;
    },
    del: (key) => (isSecret(key) ? secrets.remove(key) : memory.del(key)),
    hit: (key, ttl) => memory.hit(key, ttl),
    writeRevision: (key, rev, value) => memory.writeRevision(key, rev, value),
    rotateCredential: (key, value, generationKey, generation) => memory.rotateCredential(key, value, generationKey, generation),
    reserveLogin: (ip, global) => memory.reserveLogin(ip, global),
    completeLogin: (ip, global) => memory.completeLogin(ip, global),
  };
}

/** Los errores del código compartido, en el idioma del puente. */
function bridged(error: unknown): Error {
  if (error instanceof ClientAbort) return new Error(encodeBridgeError('UNKNOWN', 'cancelado'));
  if (error instanceof AiError) return new Error(encodeBridgeError(error.code, error.message));
  return new Error(encodeBridgeError('UPSTREAM', error instanceof Error ? error.message : String(error)));
}

export async function keyStatus(id: KeyProviderId): Promise<KeyStatus> {
  return id === 'geminiKey' ? geminiStatus() : compatStatus(id);
}

export async function saveKey(id: KeyProviderId, key: string): Promise<KeyStatus> {
  try {
    return await (id === 'geminiKey' ? saveGeminiKey(key) : saveCompatKey(id, key));
  } catch (error) {
    throw bridged(error);
  }
}

export async function removeKey(id: KeyProviderId): Promise<KeyStatus> {
  try {
    return await (id === 'geminiKey' ? removeGeminiKey() : removeCompatKey(id));
  } catch (error) {
    throw bridged(error);
  }
}

export const keyProviders = (): Promise<AiProviderStatus[]> =>
  Promise.all(
    KEY_IDS.map(async (id) =>
      keyProvider(id, await keyStatus(id).catch((): KeyStatus => ({ configured: false, source: null, models: [], canSave: true, error: 'No pude leer la clave guardada.' }))),
    ),
  );

export async function runWithKey(
  id: KeyProviderId,
  job: AiJob,
  choice: AiChoice | undefined,
  signal: AbortSignal,
  onDelta: (text: string) => void,
): Promise<AiRunResult> {
  try {
    if (id !== 'geminiKey') return await compatJob(id, job, choice, { signal, onDelta });
    return await (job.task === 'picks' ? geminiStream(job, choice, onDelta, false, signal) : geminiRun(job, choice, false, signal));
  } catch (error) {
    throw bridged(signal.aborted ? new ClientAbort() : error);
  }
}

export function knownKey(id: unknown): KeyProviderId {
  if (isKeyId(id)) return id;
  throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA no usa clave.'));
}
