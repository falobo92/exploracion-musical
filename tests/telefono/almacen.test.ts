import { resolve } from 'node:path';
import { build, type Plugin, type UserConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import config from '../../vite.phone.config';

describe('almacén de la app de iPhone', () => {
  it('lo que el servidor importa como «./store» sale en memoria, sin Upstash', async () => {
    const own = (config as (env: { mode: string; command: 'build' }) => UserConfig)({ mode: 'production', command: 'build' });
    const root = resolve(import.meta.dirname, '../..');
    const out = await build({
      configFile: false,
      logLevel: 'silent',
      root,
      resolve: own.resolve,
      plugins: (own.plugins as Plugin[]).filter((p) => p?.name === 'atlas-phone-store'),
      build: { write: false, lib: { entry: resolve(root, 'server/keys.ts'), formats: ['es'] } },
    });
    const modules = [out].flat().flatMap((o) => ('output' in o ? o.output.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : [])) : []));
    expect(modules.some((id) => id.endsWith('platform/phone/memoryStore.ts'))).toBe(true);
    expect(modules.some((id) => id.endsWith('server/store.ts'))).toBe(false);
  });
});
