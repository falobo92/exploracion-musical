import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasBridge } from '@shared/bridge';
import { withCache } from '@/lib/cache';

const source = (path: string) => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');

afterEach(() => vi.unstubAllGlobals());

describe('lo que encontró la revisión', () => {
  it('la caché no se traga sellos ni arqueología de MusicBrainz, y los guarda', async () => {
    const labelReleases = vi.fn(async () => [{ id: 'l' }]);
    const archivalReleases = vi.fn(async () => [{ id: 'a' }]);
    const bridge = { ytm: {}, spotify: {}, musicbrainz: { labelReleases, archivalReleases }, knowledge: {} } as unknown as AtlasBridge;
    const { musicbrainz } = withCache(bridge);
    for (let i = 0; i < 2; i++) {
      expect(await musicbrainz.labelReleases!('Ocora', 10)).toEqual([{ id: 'l' }]);
      expect(await musicbrainz.archivalReleases!({ countryCode: 'CO' })).toEqual([{ id: 'a' }]);
    }
    expect(labelReleases).toHaveBeenCalledTimes(1);
    expect(archivalReleases).toHaveBeenCalledTimes(1);
  });

  it('el iPhone puede salir a Internet Archive y a las radios, y reproducir su audio', () => {
    const hosts = source('ios/Atlas/Hosts.swift');
    for (const host of ['archive.org', ...['de1', 'de2', 'fi1', 'at1', 'all'].map((s) => `${s}.api.radio-browser.info`)]) expect(hosts).toContain(`"${host}"`);
    expect(source('vite.phone.config.ts')).toContain("media-src 'self' atlas: blob: https:");
  });

  it('exportar a Spotify admite tantas canciones como el enlace', () => {
    expect(source('src/main/index.ts')).toContain('.slice(0, 10_000)');
  });

  it('un teléfono ya quitado del computador (401) cuenta como desconectado', async () => {
    const { createLinkedBridge } = await import('@/platform/linkedBridge');
    const answer = (status: number) => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
    answer(401);
    await expect(createLinkedBridge().system.reset({ sessions: true })).resolves.toBeUndefined();
    answer(500);
    await expect(createLinkedBridge().system.reset({ sessions: true })).rejects.toThrow();
  });
});
