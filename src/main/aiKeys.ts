import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import type { KeyProviderId, KeyStatus } from '@shared/aiApi';
import type { AiChoice, AiJob } from '@shared/aiTasks';
import type { AiProviderStatus, AiRunResult } from '@shared/types';
import { AiError } from '../../server/ai';
import * as keys from '../../server/keys';
import { setKv, type Kv } from '../../server/store';

export { knownKey } from '../../server/keys';

/**
 * IA con clave en el escritorio: el mismo código que usa la web, pero las claves viven en este
 * equipo, cifradas con el llavero del sistema (sin llavero, en un archivo que solo lee tu usuario).
 * La interfaz nunca las recibe: solo ve sus últimos 4 caracteres.
 */

export interface KeyCrypto {
  encrypt(plain: string): Promise<string>;
  decrypt(encoded: string): Promise<string>;
}

export function desktopKv(file: () => string, crypto: () => Promise<KeyCrypto | undefined>): Kv & { clearSecrets(): Promise<void> } {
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
    ...keys.deviceKv({
      get: async (key) => (await load())[key],
      set: (key, value) => change((all) => { all[key] = value; }),
      remove: (key) => change((all) => { delete all[key]; }),
    }),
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

export async function keyring(): Promise<KeyCrypto | undefined> {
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

export const keyStatus = async (id: KeyProviderId): Promise<KeyStatus> => (prepare(), keys.keyStatus(id));
export const saveKey = async (id: KeyProviderId, key: string): Promise<KeyStatus> => (prepare(), keys.saveKey(id, key));
export const removeKey = async (id: KeyProviderId): Promise<KeyStatus> => (prepare(), keys.removeKey(id));
export const keyProviders = async (): Promise<AiProviderStatus[]> => (prepare(), keys.keyProviders());
export const runWithKey = async (id: KeyProviderId, job: AiJob, choice: AiChoice | undefined, signal: AbortSignal, onDelta: (text: string) => void): Promise<AiRunResult> =>
  (prepare(), keys.runWithKey(id, job, choice, signal, onDelta));

/** Restablecer la app borra también las claves de este equipo. */
export async function forgetKeys(): Promise<void> {
  await prepare().clearSecrets();
}
