import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kv, setKvForTests, type Kv } from '../server/store';
import { writeLibrary } from '../server/state';

/** Reproduce las respuestas JSON del REST de Upstash sin abrir conexiones. */
describe('contrato REST del almacén persistente', () => {
  const endpoint = 'https://upstash-prueba.invalid';
  const credentialKey = 'atlas:auth:credential';
  const generationKey = 'atlas:auth:generation';
  const ip = { key: 'atlas:auth:fail:prueba', max: 6, ttlSec: 900 };
  const all = { key: 'atlas:auth:fail:all', max: 40, ttlSec: 3600 };
  let store: Kv;
  let fetchRest: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    fetchRest = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchRest);
    vi.stubEnv('UPSTASH_REDIS_REST_URL', `${endpoint}/`);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token-ficticio');
    setKvForTests(null);
    store = kv();
    expect(store.persistent).toBe(true);
  });

  afterEach(() => {
    setKvForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function respond(...results: unknown[]) {
    for (const result of results) fetchRest.mockResolvedValueOnce(Response.json({ result }));
  }

  function command(index: number): unknown[] {
    const [url, init] = fetchRest.mock.calls[index];
    expect(url).toBe(endpoint);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token-ficticio');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return JSON.parse(String(init?.body));
  }

  it('conserva JSON, texto Unicode y la respuesta nula de GET o SET NX', async () => {
    const value = { title: 'Canción 🎶', year: 1985 };
    respond(JSON.stringify(value), null, 'OK', null);
    expect(await store.get('library')).toEqual(value);
    expect(await store.get('missing')).toBeNull();
    expect(await store.set('library', value, { ttlSec: 60 })).toBe(true);
    expect(await store.set('library', value, { onlyIfMissing: true })).toBe(false);
    expect(command(0)).toEqual(['GET', 'library']);
    expect(command(2)).toEqual(['SET', 'library', JSON.stringify(value), 'EX', 60]);
    expect(command(3)).toEqual(['SET', 'library', JSON.stringify(value), 'NX']);
  });

  it('escribe una revisión de biblioteca en EVAL y decodifica el documento en conflicto', async () => {
    const winning = { rev: 7, updatedAt: 123, data: { favorites: ['Canción ñ'] } };
    respond([1, ''], [0, JSON.stringify(winning)], [0, '']);

    expect(await writeLibrary(6, winning.data)).toEqual({ ok: true, rev: 7 });
    expect(await writeLibrary(6, { favorites: ['otra'] })).toEqual({ ok: false, conflict: winning });
    expect(await writeLibrary(1, { favorites: [] })).toEqual({ ok: false, conflict: null });

    const [verb, script, keyCount, key, revision, document] = command(0);
    expect([verb, keyCount, key, revision]).toEqual(['EVAL', 1, 'atlas:library', 6]);
    expect(script).toMatch(/cjson\.decode\(current\)\.rev/);
    expect(script).toMatch(/redis\.call\('SET', KEYS\[1\], ARGV\[2\]\)/);
    expect(JSON.parse(String(document))).toMatchObject({ rev: 7, data: winning.data });
    expect(command(1).slice(0, 5)).toEqual(['EVAL', script, 1, 'atlas:library', 6]);
    expect(fetchRest).toHaveBeenCalledTimes(3);
  });

  it('adecúa las claves y argumentos de rotación, incremento y límite de acceso', async () => {
    const credential = { salt: 'test', hash: 'ficticio', iterations: 1000 };
    respond(1, 0, 2, 3, 0, 900, 3600, 1);
    expect(await store.rotateCredential(credentialKey, credential, generationKey, 2)).toBe(true);
    expect(await store.rotateCredential(credentialKey, credential, generationKey, 2)).toBe(false);
    expect(await store.hit(generationKey)).toBe(2);
    expect(await store.hit(ip.key, ip.ttlSec)).toBe(3);
    expect(await store.reserveLogin(ip, all)).toBe(0);
    expect(await store.reserveLogin(ip, all)).toBe(ip.ttlSec);
    expect(await store.reserveLogin(ip, all)).toBe(all.ttlSec);
    await store.completeLogin(ip.key, all.key);

    const rotation = command(0);
    expect(rotation).toEqual(['EVAL', expect.stringContaining("redis.call('INCR', KEYS[2])"), 2, credentialKey, generationKey, 2, JSON.stringify(credential)]);
    expect(command(2)).toEqual(['INCR', generationKey]);
    expect(command(3)).toEqual(['EVAL', expect.stringContaining("redis.call('EXPIRE', KEYS[1], ARGV[1])"), 1, ip.key, ip.ttlSec]);
    expect(command(4)).toEqual(['EVAL', expect.stringContaining("redis.call('INCR', KEYS[2])"), 2, ip.key, all.key, ip.max, ip.ttlSec, all.max, all.ttlSec]);
    expect(command(7)).toEqual(['EVAL', expect.stringContaining("redis.call('DECR', KEYS[2])"), 2, ip.key, all.key]);
  });

  it('propaga un fallo HTTP o un error Redis sin convertirlo en conflicto o intento permitido', async () => {
    fetchRest.mockResolvedValueOnce(Response.json({ error: 'ERR command failed' }, { status: 400 }));
    await expect(writeLibrary(0, { favorites: [] })).rejects.toThrow('Redis respondió 400');
    fetchRest.mockResolvedValueOnce(Response.json({ error: 'ERR script failed' }));
    await expect(store.reserveLogin(ip, all)).rejects.toThrow('Redis: ERR script failed');
    fetchRest.mockRejectedValueOnce(new Error('Conexión interrumpida'));
    await expect(store.rotateCredential(credentialKey, {}, generationKey, 1)).rejects.toThrow('Conexión interrumpida');
  });

  it('rechaza respuestas malformadas sin confundirlas con un valor ausente o un éxito', async () => {
    fetchRest.mockResolvedValueOnce(Response.json({}));
    await expect(store.get('library')).rejects.toThrow('Respuesta inválida de Redis');
    respond('no-es-un-número');
    await expect(store.reserveLogin(ip, all)).rejects.toThrow('Respuesta inválida de Redis');
    respond([false, '{}']);
    await expect(writeLibrary(0, {})).rejects.toThrow('Respuesta inválida de Redis');
    fetchRest.mockResolvedValueOnce(new Response('JSON roto'));
    await expect(store.hit(generationKey)).rejects.toThrow();
  });
});
