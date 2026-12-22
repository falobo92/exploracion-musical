import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  clearPkceStore,
  generatePkcePair,
  loadPkceStore,
  refreshSpotifyPkceToken,
  runSpotifyPkceFlow,
  savePkceStore,
} from '../../src/main/spotifyPkceAuth';

const CLIENT_ID = '0123456789abcdef0123456789abcdef';

describe('Spotify PKCE loopback auth (desktop)', () => {
  it('genera codeVerifier, codeChallenge S256 y state distintos cada vez', () => {
    const a = generatePkcePair();
    const b = generatePkcePair();
    expect(a.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(a.codeChallenge.length).toBe(43);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
    expect(a.state).not.toBe(b.state);
  });

  it('persiste y borra tokens con adaptador de cifrado asíncrono', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-pkce-test-'));
    const file = join(dir, 'spotify-pkce.json');
    try {
      const crypto = {
        encrypt: async (plain: string) => Buffer.from(plain, 'utf8').toString('base64'),
        decrypt: async (encoded: string) => Buffer.from(encoded, 'base64').toString('utf8'),
      };
      const tokens = { clientId: CLIENT_ID, accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: Date.now() + 3600_000 };
      await savePkceStore(file, tokens, crypto);
      expect(await loadPkceStore(file, crypto)).toEqual(tokens);
      clearPkceStore(file);
      expect(await loadPkceStore(file, crypto)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('una escritura pendiente de cifrado no restaura una sesión cerrada', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-pkce-test-'));
    const file = join(dir, 'spotify-pkce.json');
    try {
      const session = new AbortController();
      let finish!: (encoded: string) => void;
      const crypto = { encrypt: () => new Promise<string>((resolve) => { finish = resolve; }) };
      const tokens = { clientId: CLIENT_ID, accessToken: 'acc-1', refreshToken: 'ref-1', expiresAt: Date.now() + 3600_000 };
      const saving = savePkceStore(file, tokens, crypto, session.signal);
      const rejected = expect(saving).rejects.toMatchObject({ name: 'AbortError' });
      session.abort();
      clearPkceStore(file);
      finish('encrypted');
      await rejected;
      expect(await loadPkceStore(file)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('completa el flujo loopback 127.0.0.1 verificando state e intercambiando el código por tokens', async () => {
    const port = 43900 + Math.floor(Math.random() * 500);
    const fetchFn = vi.fn(async (_url: string, init?: { body?: string }) => {
      const params = new URLSearchParams(init?.body ?? '');
      expect(params.get('grant_type')).toBe('authorization_code');
      expect(params.get('code')).toBe('auth-code-123');
      expect(params.get('client_id')).toBe(CLIENT_ID);
      expect(params.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'pkce-access', refresh_token: 'pkce-refresh', expires_in: 3600 }),
      };
    });

    const tokens = await runSpotifyPkceFlow({
      clientId: CLIENT_ID,
      port,
      fetchFn,
      openExternal: async (authorizeUrl) => {
        const u = new URL(authorizeUrl);
        const state = u.searchParams.get('state')!;
        const redirect = u.searchParams.get('redirect_uri')!;
        // Simula la redirección del navegador al servidor loopback local.
        const res = await fetch(`${redirect}?code=auth-code-123&state=${encodeURIComponent(state)}`);
        expect(res.status).toBe(200);
      },
    });

    expect(tokens.accessToken).toBe('pkce-access');
    expect(tokens.refreshToken).toBe('pkce-refresh');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Renovación con refresh_token.
    const refreshFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'pkce-access-2', expires_in: 3600 }),
    }));
    const renewed = await refreshSpotifyPkceToken({
      clientId: CLIENT_ID,
      refreshToken: tokens.refreshToken,
      fetchFn: refreshFetch,
    });
    expect(renewed.accessToken).toBe('pkce-access-2');
    expect(renewed.refreshToken).toBe('pkce-refresh');
  });
});
