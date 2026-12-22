import { describe, expect, it, vi } from 'vitest';

const setUserAgent = vi.fn();
vi.mock('electron', () => ({
  app: { getName: () => 'atlas-sonico', getVersion: () => '2.0.0' },
  session: {
    fromPartition: () => ({
      getUserAgent: () => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) atlas-sonico/2.0.0 Chrome/156.0.8078.129 Electron/45.7.0 Safari/537.36',
      setUserAgent,
      setPermissionRequestHandler: vi.fn(),
    }),
  },
}));

const { ACCEPT_LANGUAGES, getServicesSession } = await import('../../src/main/session');

describe('sesión de servicios', () => {
  it('declara los idiomas sin pesos «;q=» (Electron los añade; duplicados, Spotify rechaza el token con 400)', () => {
    getServicesSession();
    const [userAgent, languages] = setUserAgent.mock.calls[0];
    expect(languages).toBe(ACCEPT_LANGUAGES);
    expect(languages).not.toContain(';');
    expect(languages.split(',')[0]).toBe('es-CL');
    expect(userAgent).not.toMatch(/Electron|atlas-sonico/);
    expect(userAgent).toContain('Chrome/156.0.0.0');
  });
});
