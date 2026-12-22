import { describe, expect, it, vi } from 'vitest';
import { limitedLabel, safeAccountsState } from '../src/renderer/src/stores/accounts';
import { ErrorBoundary } from '../src/renderer/src/components/ErrorBoundary';

vi.mock('@/platform/bridge', () => ({ bridge: {}, errorMessage: String, isDesktop: false, hasAccounts: false }));

describe('limitedLabel', () => {
  it('dice «Spotify limitado, reintento en N min», redondeando hacia arriba', () => {
    expect(limitedLabel(1_000 + 3 * 60_000, 1_000)).toBe('Spotify limitado, reintento en 3 min');
    expect(limitedLabel(1_000 + 90_000, 1_000)).toBe('Spotify limitado, reintento en 2 min');
  });
  it('bajo un minuto usa segundos y nunca dice 0', () => {
    expect(limitedLabel(1_000 + 25_000, 1_000)).toBe('Spotify limitado, reintento en 25 s');
    expect(limitedLabel(1_000, 1_000)).toBe('Spotify limitado, reintento en 1 s');
  });
});

describe('resiliencia ante errores de Spotify', () => {
  it('safeAccountsState normaliza respuestas parciales o malformadas sin dejar undefined', () => {
    expect(safeAccountsState(null)).toEqual({
      youtube: { connected: false, name: undefined, avatar: undefined, handle: undefined, plan: undefined, error: undefined, issue: undefined, retryAt: undefined, notice: undefined, exportProgress: undefined },
      spotify: { connected: false, name: undefined, avatar: undefined, handle: undefined, plan: undefined, error: undefined, issue: undefined, retryAt: undefined, notice: undefined, exportProgress: undefined },
    });
    const broken = safeAccountsState({
      spotify: { connected: true, error: { raw: true } as unknown as string, issue: 'weird' as unknown as 'limited', retryAt: Number.NaN },
    });
    expect(broken.spotify.connected).toBe(true);
    expect(broken.spotify.error).toBeUndefined();
    expect(broken.spotify.issue).toBeUndefined();
    expect(broken.spotify.retryAt).toBeUndefined();
    expect(broken.youtube.connected).toBe(false);
  });

  it('ErrorBoundary captura errores de renderizado en lugar de desmontar la app', () => {
    const err = new Error('fallo de Spotify');
    expect(ErrorBoundary.getDerivedStateFromError(err)).toEqual({ error: err });
  });
});
