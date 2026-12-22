import { describe, expect, it } from 'vitest';
import { minimalSceneEnv } from '../../src/main/ai';

describe('W2-4: aislamiento de proceso para investigación web de escenas', () => {
  it('minimalSceneEnv filtra secretos del entorno del proceso', () => {
    const env = minimalSceneEnv({
      PATH: '/usr/bin',
      HOME: '/home/test',
      OPENAI_API_KEY: 'sk-secret',
      ANTHROPIC_API_KEY: 'sk-ant-secret',
      AWS_SECRET_ACCESS_KEY: 'aws-secret',
      CUSTOM_TOKEN: 'hidden',
      HTTPS_PROXY: 'https://proxy.local:8443',
    });
    expect(env.PATH).toBe('/usr/bin');
    expect(env.HOME).toBe('/home/test');
    expect(env.HTTPS_PROXY).toBe('https://proxy.local:8443');
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.CUSTOM_TOKEN).toBeUndefined();
  });
});
