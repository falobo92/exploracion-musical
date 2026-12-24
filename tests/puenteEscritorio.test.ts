import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isWrappedChannel } from '@shared/bridge';

/** Si un lado envuelve la respuesta y el otro no, todo lo que llega bien se lee como un error. */
describe('puente del escritorio', () => {
  const preload = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  const calls = [...preload.matchAll(/\b(invokeCatalog|invoke)(?:<[^(]*>)?\(\s*'([\w.]+)'/g)].map(([, how, channel]) => ({ how, channel }));

  it('el preload desenvuelve exactamente los canales que el proceso principal envuelve', () => {
    expect(calls.length).toBeGreaterThan(40);
    for (const { how, channel } of calls) expect(`${channel}: ${how}`).toBe(`${channel}: ${isWrappedChannel(channel) ? 'invokeCatalog' : 'invoke'}`);
  });

  it('la radio y el archivo van envueltos', () => {
    expect(calls.filter((c) => c.how === 'invokeCatalog').map((c) => c.channel)).toEqual(expect.arrayContaining(['radio.stations', 'archive.search', 'archive.item']));
  });
});
