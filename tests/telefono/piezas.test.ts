import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { qrMatrix } from '@shared/qr';
import { LinkClient } from '@/platform/linkClient';
import { readPairing } from '@/platform/desk';
import { createHash as phoneHash } from '../../src/phone/crypto';

describe('las piezas del teléfono', () => {
  it('su SHA-256 es el de verdad', () => {
    for (const text of ['', 'abc', 'ñandú 🎶', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'largo '.repeat(500)]) {
      expect(phoneHash('sha256').update(text).digest('hex')).toBe(createHash('sha256').update(text).digest('hex'));
    }
  });

  it('el QR es exactamente el que leyó un lector de verdad (zbar)', () => {
    const print = (text: string) => createHash('sha256').update(qrMatrix(text).map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);
    expect(['A', 'https://atlas.tail1234.ts.net:8443/#emparejar=ABCD2345', 'A'.repeat(150), 'A'.repeat(213)].map(print)).toEqual(['bc9009ae87ca68f1', 'c50ad1c727c94b5c', '6083ea84067d0179', '8dac1222425d443a']);
    expect(() => qrMatrix('A'.repeat(214))).toThrow(/largo/);
  });

  it('del QR solo se acepta una dirección https con su código', () => {
    expect(readPairing(' https://pc.red.ts.net:8443/#emparejar=ABCD2345 ')).toEqual({ url: 'https://pc.red.ts.net:8443', code: 'ABCD2345' });
    for (const bad of ['http://pc.red.ts.net/#emparejar=ABCD2345', 'https://pc.red.ts.net/', 'hola', 'https://pc.red.ts.net/#emparejar=abc']) expect(() => readPairing(bad)).toThrow();
  });

  it('una respuesta de la IA que se corta sigue donde iba, sin repetir texto', async () => {
    vi.useFakeTimers();
    try {
      const lines = (...l: object[]) => new Response(l.map((x) => `${JSON.stringify(x)}\n`).join(''));
      const send = vi.fn()
        .mockResolvedValueOnce(lines({ delta: 'Hola ' }, { delta: 'mun' }))
        .mockRejectedValueOnce(new TypeError('sin red'))
        // Al retomar, el computador manda todo desde el principio y en otros trozos.
        .mockResolvedValueOnce(lines({ delta: 'Hola mundo' }, { beat: 1 }, { delta: '.' }, { ok: true, value: { text: 'Hola mundo.' } }));
      const online: boolean[] = [];
      const got: string[] = [];
      const run = new LinkClient(send, (on) => online.push(on)).run([{}, 'claude', {}, 'tarea-1'], (t) => got.push(t));
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(run).resolves.toEqual({ text: 'Hola mundo.' });
      expect(got.join('')).toBe('Hola mundo.');
      expect(send).toHaveBeenCalledTimes(3);
      expect(online.at(-1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
