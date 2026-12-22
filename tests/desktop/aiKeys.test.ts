import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dir = '';
let keyring = true;
let decryptFails = false;
vi.mock('electron', () => ({
  app: { getPath: () => dir },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => keyring,
    encryptStringAsync: async (plain: string) => Buffer.from(plain).map((b) => b ^ 0x5a),
    decryptStringAsync: async (data: Buffer) => {
      if (decryptFails) throw new Error('decrypt failed');
      return { result: Buffer.from(data.map((b) => b ^ 0x5a)).toString() };
    },
  },
}));

const KEY = 'clave-de-prueba-0123456789-WXYZ';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const file = () => path.join(dir, 'ai-keys.json');
const load = async () => {
  vi.resetModules();
  return import('../../src/main/aiKeys');
};

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'atlas-keys-'));
  keyring = true;
  decryptFails = false;
  vi.stubGlobal('fetch', vi.fn(async () => reply({ data: [{ id: 'openai/gpt-oss-120b' }, { id: 'llama-3.3-70b-versatile' }] })));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('claves de IA en el escritorio', () => {
  it('se guardan cifradas, sobreviven al reinicio y la interfaz solo ve el final', async () => {
    const status = await (await load()).saveKey('groq', KEY);
    expect(status).toMatchObject({ configured: true, source: 'settings', hint: 'WXYZ' });
    expect(JSON.stringify(status)).not.toContain(KEY);
    expect(readFileSync(file(), 'utf8')).not.toContain(KEY);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    const again = await load();
    expect(await again.keyStatus('groq')).toMatchObject({ configured: true, hint: 'WXYZ' });
    expect((await again.removeKey('groq')).configured).toBe(false);
    expect(existsSync(file())).toBe(false);
  });

  it('sin llavero, en un archivo que solo lee tu usuario', async () => {
    keyring = false;
    await (await load()).saveKey('groq', KEY);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect((await (await load()).keyStatus('groq')).configured).toBe(true);
  });

  it('con el llavero bloqueado avisa y no pierde lo guardado', async () => {
    await (await load()).saveKey('groq', KEY);
    keyring = false;
    const locked = await load();
    expect(await locked.keyStatus('groq')).toMatchObject({ configured: false, error: expect.any(String) });
    await expect(locked.saveKey('openrouter', KEY)).rejects.toThrow(/llavero/);
    keyring = true;
    expect((await locked.keyStatus('groq')).configured).toBe(true);
  });

  it('con un error al descifrar no sobreescribe las claves de los demás servicios', async () => {
    await (await load()).saveKey('groq', KEY);
    const original = readFileSync(file(), 'utf8');
    decryptFails = true;
    const reopened = await load();
    await expect(reopened.saveKey('mistral', KEY)).rejects.toThrow(/descifrar/);
    expect(readFileSync(file(), 'utf8')).toBe(original);
    decryptFails = false;
    expect((await reopened.keyStatus('groq')).configured).toBe(true);
  });

  it('restablecer borra todas las claves en memoria y disco aunque falle el descifrado', async () => {
    const saved = await load();
    await saved.saveKey('groq', KEY);
    await saved.saveKey('mistral', KEY);
    await saved.forgetKeys();
    expect(existsSync(file())).toBe(false);
    expect((await saved.keyProviders()).every((p) => p.signedIn === false)).toBe(true);

    await saved.saveKey('groq', KEY);
    decryptFails = true;
    const reopened = await load();
    await reopened.forgetKeys();
    expect(existsSync(file())).toBe(false);
    expect((await reopened.keyProviders()).every((p) => p.signedIn === false)).toBe(true);
  });

  it('no usa claves de las variables de entorno: podrían cobrar sin que lo pidieras', async () => {
    vi.stubEnv('GROQ_API_KEY', KEY);
    vi.stubEnv('GEMINI_API_KEY', KEY);
    const { keyProviders } = await load();
    expect((await keyProviders()).every((p) => p.signedIn === false)).toBe(true);
  });

  it('una clave rechazada no se guarda y se explica', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ error: { message: 'invalid api key' } }, 401)));
    const { saveKey } = await load();
    await expect(saveKey('groq', KEY)).rejects.toThrow(/\[UNSUPPORTED\]/);
    expect(existsSync(file())).toBe(false);
  });

  it('cancelar se informa como cancelado', async () => {
    const { runWithKey } = await load();
    const signal = AbortSignal.abort();
    await expect(runWithKey('groq', { task: 'ask', input: { artist: 'a', title: 't', question: 'q' } }, undefined, signal, () => undefined)).rejects.toThrow('cancelado');
  });
});
