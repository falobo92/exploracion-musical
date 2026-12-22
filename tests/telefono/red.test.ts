import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativeCall } from '@shared/native';
import { listenNative, nativeFetch } from '@/platform/phone/native';

/** `fetch` por la capa nativa: el cuerpo llega en trozos por otro camino que la cabecera. */

const calls: NativeCall[] = [];
let head: () => Promise<{ status: number; headers: Record<string, string> }>;
const chunk = (text: string) => ({ type: 'chunk' as const, id: idOf(), data: Buffer.from(text).toString('base64') });
const idOf = () => (calls.findLast((c) => c.op === 'fetch') as { id: string }).id;

beforeEach(() => {
  calls.length = 0;
  head = async () => ({ status: 200, headers: { 'content-type': 'text/plain' } });
  vi.stubGlobal('window', { webkit: { messageHandlers: { atlas: { postMessage: (call: NativeCall) => (calls.push(call), call.op === 'fetch' ? head() : Promise.resolve()) } } } });
  listenNative();
});
afterEach(() => vi.unstubAllGlobals());

describe('la red del teléfono', () => {
  it('junta los trozos aunque lleguen antes que la cabecera, sin romper las tildes', async () => {
    let open!: () => void;
    head = () => new Promise((resolve) => (open = () => resolve({ status: 200, headers: {} })));
    const request = nativeFetch('https://es.wikipedia.org/x', { method: 'POST', body: '{"a":1}', headers: { 'X-Uno': '1' } });
    const whole = Buffer.from('ñandú');
    await Promise.resolve();
    window.__atlasNative!({ type: 'chunk', id: idOf(), data: whole.subarray(0, 1).toString('base64') });
    open();
    const res = await request;
    window.__atlasNative!({ type: 'chunk', id: idOf(), data: whole.subarray(1).toString('base64') });
    window.__atlasNative!({ type: 'end', id: idOf() });
    expect(await res.text()).toBe('ñandú');
    expect(res.url).toBe('https://es.wikipedia.org/x');
    expect(calls[0]).toMatchObject({ op: 'fetch', method: 'POST', body: '{"a":1}', headers: { 'x-uno': '1' } });
  });

  it('cancelar corta la respuesta y avisa a la capa nativa; si ya había llegado, no', async () => {
    const stop = new AbortController();
    const res = await nativeFetch('https://es.wikipedia.org/x', { signal: stop.signal });
    window.__atlasNative!(chunk('hola'));
    const text = res.text();
    stop.abort();
    await expect(text).rejects.toThrow();
    expect(calls.at(-1)).toEqual({ op: 'abort', id: idOf() });

    calls.length = 0;
    const late = new AbortController();
    const done = await nativeFetch('https://es.wikipedia.org/y', { signal: late.signal });
    window.__atlasNative!({ type: 'end', id: idOf() });
    await done.text();
    late.abort();
    expect(calls.map((c) => c.op)).toEqual(['fetch']);
  });

  it('una conexión que falla a medias o al empezar se nota', async () => {
    const res = await nativeFetch('https://es.wikipedia.org/x');
    window.__atlasNative!({ type: 'fail', id: idOf(), message: 'se cortó' });
    await expect(res.text()).rejects.toThrow('se cortó');
    head = async () => Promise.reject(new Error('sin red'));
    await expect(nativeFetch('https://es.wikipedia.org/x')).rejects.toThrow(/fetch failed: sin red/);
  });
});
