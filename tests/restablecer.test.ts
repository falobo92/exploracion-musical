import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/bridge', () => ({
  bridge: { platform: 'linked', system: { reset: async () => Promise.reject(new Error('sin respuesta')) } },
  hasAccounts: true,
  errorMessage: String,
}));
vi.mock('@/stores/player', () => ({ PLAYER_KEY: 'atlas.player.v1', usePlayer: { setState: () => undefined } }));
vi.mock('@/stores/ui', () => ({ useUi: { getState: () => ({ toast: () => undefined }) } }));
vi.mock('@/components/ui', () => ({ Button: () => null, Modal: () => null, Spinner: () => null }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('restablecer con el computador sin contestar', () => {
  it('borra lo marcado igual, avisa y da tiempo a leerlo antes de recargar', async () => {
    vi.useFakeTimers();
    const removeItem = vi.fn();
    const reload = vi.fn();
    vi.stubGlobal('localStorage', { removeItem });
    vi.stubGlobal('window', { location: { reload } });
    const { resetParts } = await import('@/components/ResetApp');
    const warn = vi.fn();
    const done = resetParts(new Set(['settings', 'sessions']), false, warn);
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sigue enlazado'));
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(removeItem.mock.calls).toContainEqual(['atlas.settings.v3']);
    expect(removeItem.mock.calls).not.toContainEqual(['atlas.library.v2']);
    expect(reload).toHaveBeenCalled();
  });
});
