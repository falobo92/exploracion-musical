import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import { encodeBridgeError } from '@shared/bridge';
import { KEY_IDS, isKeyId, keyProvider, type KeyProviderId, type KeyStatus } from '@shared/aiApi';
import type { AiChoice, AiJob } from '@shared/aiTasks';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import { AiError, ClientAbort } from '../../server/ai';
import { compatJob, compatStatus, removeCompatKey, saveCompatKey } from '../../server/compat';
import { geminiRun, geminiStatus, geminiStream, removeGeminiKey, saveGeminiKey } from '../../server/gemini';
import { memoryKv, setKv, type Kv } from '../../server/store';

/**
 * IA con clave en el escritorio: el mismo código que usa la web, pero las claves viven en este
 * equipo, cifradas con el llavero del sistema (sin llavero, en un archivo que solo lee tu usuario).
 * La interfaz nunca las recibe: solo ve sus últimos 4 caracteres.
 */

export interface KeyCrypto {
  encrypt(plain: string): Promise<string>;
  decrypt(encoded: string): Promise<string>;
}

/** Solo las claves van al disco; los modelos y las respuestas guardadas, a la memoria. */
const isSecret = (key: string) => key.startsWith('atlas:ai:');

export function desktopKv(file: () => string, crypto: () => Promise<KeyCrypto | undefined>): Kv & { clearSecrets(): Promise<void> } {
  const memory = memoryKv();
  let secrets: Promise<Record<string, unknown>> | undefined;
  const load = () =>
    (secrets ??= (async () => {
      if (!existsSync(file())) return {};
      const raw = JSON.parse(readFileSync(file(), 'utf8')) as { encrypted?: string; data?: Record<string, unknown> };
      if (!raw.encrypted) return raw.data ?? {};
      const keyring = await crypto();
      if (!keyring) throw new AiError('El llavero del sistema está bloqueado. Desbloquéalo e inténtalo de nuevo.', 'UNSUPPORTED');
      try {
        return JSON.parse(await keyring.decrypt(raw.encrypted)) as Record<string, unknown>;
      } catch {
        throw new AiError('No se pudieron descifrar las claves guardadas. Desbloquea el llavero e inténtalo de nuevo.', 'UNSUPPORTED');
      }
    })().catch((error: unknown) => {
      // El llavero puede estar bloqueado: se vuelve a intentar la próxima vez, sin tocar el archivo.
      secrets = undefined;
      throw error;
    }));
  let writing: Promise<unknown> = Promise.resolve();
  const change = (edit: (all: Record<string, unknown>) => void): Promise<void> => {
    const next = writing.then(async () => {
      // No sustituir las demás claves si el archivo no se puede leer o descifrar.
      const all = { ...(await load()) };
      edit(all);
      if (!Object.keys(all).length) rmSync(file(), { force: true });
      else {
        const keyring = await crypto();
        const text = JSON.stringify(all);
        const temporary = `${file()}.${randomUUID()}`;
        mkdirSync(path.dirname(file()), { recursive: true });
        writeFileSync(temporary, JSON.stringify(keyring ? { encrypted: await keyring.encrypt(text) } : { data: all }), { mode: 0o600 });
        chmodSync(temporary, 0o600);
        renameSync(temporary, file());
      }
      secrets = Promise.resolve(all);
    });
    writing = next.catch(() => undefined);
    return next;
  };
  return {
    persistent: true,
    ownKeysOnly: true,
    get: async <T>(key: string) => (isSecret(key) ? (((await load())[key] as T | undefined) ?? null) : memory.get<T>(key)),
    set: async (key, value, options) => {
      if (!isSecret(key)) return memory.set(key, value, options);
      await change((all) => { all[key] = value; });
      return true;
    },
    del: (key) => (isSecret(key) ? change((all) => { delete all[key]; }) : memory.del(key)),
    hit: (key, ttl) => memory.hit(key, ttl),
    writeRevision: (key, rev, value) => memory.writeRevision(key, rev, value),
    rotateCredential: (key, value, generationKey, generation) => memory.rotateCredential(key, value, generationKey, generation),
    reserveLogin: (ip, global) => memory.reserveLogin(ip, global),
    completeLogin: (ip, global) => memory.completeLogin(ip, global),
    clearSecrets: () => {
      const next = writing.then(() => {
        rmSync(file(), { force: true });
        secrets = Promise.resolve({});
      });
      writing = next.catch(() => undefined);
      return next;
    },
  };
}

const keyFile = () => path.join(app.getPath('userData'), 'ai-keys.json');

async function keyring(): Promise<KeyCrypto | undefined> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  } catch {
    return undefined;
  }
  return {
    encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
    decrypt: async (encoded) => (await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))).result,
  };
}

let store: ReturnType<typeof desktopKv> | undefined;
function prepare(): ReturnType<typeof desktopKv> {
  if (!store) {
    store = desktopKv(keyFile, keyring);
    setKv(store);
  }
  return store;
}

/** Los errores del código compartido, en el idioma del puente. */
function bridged(error: unknown): Error {
  if (error instanceof ClientAbort) return new Error(encodeBridgeError('UNKNOWN', 'cancelado'));
  if (error instanceof AiError) return new Error(encodeBridgeError(error.code, error.message));
  return new Error(encodeBridgeError('UPSTREAM', error instanceof Error ? error.message : String(error)));
}

export async function keyStatus(id: KeyProviderId): Promise<KeyStatus> {
  prepare();
  return id === 'geminiKey' ? geminiStatus() : compatStatus(id);
}

export async function saveKey(id: KeyProviderId, key: string): Promise<KeyStatus> {
  prepare();
  try {
    return await (id === 'geminiKey' ? saveGeminiKey(key) : saveCompatKey(id, key));
  } catch (error) {
    throw bridged(error);
  }
}

export async function removeKey(id: KeyProviderId): Promise<KeyStatus> {
  prepare();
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
  prepare();
  try {
    if (id !== 'geminiKey') return await compatJob(id, job, choice, { signal, onDelta });
    return await (job.task === 'picks' ? geminiStream(job, choice, onDelta, false, signal) : geminiRun(job, choice, false, signal));
  } catch (error) {
    throw bridged(signal.aborted ? new ClientAbort() : error);
  }
}

/** Restablecer la app borra también las claves de este equipo. */
export async function forgetKeys(): Promise<void> {
  await prepare().clearSecrets();
}

export function knownKey(id: unknown): KeyProviderId {
  if (isKeyId(id)) return id;
  throw new Error(encodeBridgeError('UNSUPPORTED', 'Esa IA no usa clave.'));
}
