import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, Session } from 'electron';
import type { AccountsState, AccountStatus } from '@shared/types';
import { AccountsManager } from '../../src/main/accounts';
import type { SpotifyEvent, SpotifyService } from '../../src/main/spotify';
import type { YouTubeService } from '../../src/main/youtube';

type Guard = (event: { preventDefault: () => void }, url: string) => void;
const windows: FakeContents[] = [];
interface FakeContents {
  handlers: Map<string, (...args: never[]) => void>;
  [key: string]: unknown;
}
const fakeContents = (): FakeContents => {
  const handlers = new Map<string, (...args: never[]) => void>();
  return { handlers, on: (name: string, fn: (...args: never[]) => void) => handlers.set(name, fn), setAudioMuted: () => undefined, setWindowOpenHandler: () => undefined };
};

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = fakeContents();
    constructor() {
      windows.push(this.webContents);
    }
    on() {}
    async loadURL() {}
    isDestroyed() {
      return false;
    }
  },
}));

function setup(options: { ytAccount?: () => Promise<AccountStatus>; spotify?: AccountStatus } = {}) {
  const ytAccount = vi.fn(options.ytAccount ?? (async () => ({ connected: true, name: 'Ana' })));
  const spAccount = vi.fn(async (): Promise<AccountStatus> => ({ connected: true, name: 'Ana S', plan: 'Premium' }));
  const spotify = {
    onEvent: null as ((e: SpotifyEvent) => void) | null,
    quickAccount: vi.fn(async () => options.spotify ?? { connected: true }),
    account: spAccount,
  };
  const youtube = { isLoggedIn: vi.fn(async () => true), account: ytAccount };
  const changes: AccountsState[] = [];
  const manager = new AccountsManager({} as BrowserWindow, {} as Session, youtube as unknown as YouTubeService, spotify as unknown as SpotifyService, (s) => changes.push(s));
  return { manager, spotify, youtube, changes, ytAccount, spAccount };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('cuentas al arrancar', () => {
  it('responde al instante aunque YouTube tarde, sin consultar /me de Spotify', async () => {
    let release!: (s: AccountStatus) => void;
    const { manager, spAccount, changes } = setup({ ytAccount: () => new Promise((resolve) => (release = resolve)) });
    const state = await manager.get();
    expect(state.youtube).toEqual({ connected: true });
    expect(state.spotify.connected).toBe(true);
    expect(spAccount).not.toHaveBeenCalled();
    // El nombre de YouTube llega después por el aviso de cambios.
    release({ connected: true, name: 'Ana' });
    await flush();
    expect(changes.at(-1)?.youtube.name).toBe('Ana');
  });

  it('Ajustes vuelve a pedir el estado y entonces sí se completa el perfil de Spotify', async () => {
    const { manager, spAccount, changes } = setup();
    await manager.get();
    await flush();
    await manager.get();
    await flush();
    expect(spAccount).toHaveBeenCalledTimes(1);
    expect(changes.at(-1)?.spotify).toMatchObject({ name: 'Ana S', plan: 'Premium' });
    await manager.get();
    expect(spAccount).toHaveBeenCalledTimes(1);
  });

  it('con refresh (tras iniciar o cerrar sesión) sí espera a ambos servicios', async () => {
    const { manager, ytAccount, spAccount } = setup();
    const state = await manager.get(true);
    expect(ytAccount).toHaveBeenCalledTimes(1);
    expect(spAccount).toHaveBeenCalledTimes(1);
    expect(state.spotify.name).toBe('Ana S');
  });
});

describe('pausas y exportación de Spotify en el estado de cuentas', () => {
  it('una pausa pasa a la interfaz como «limitada» y se quita sola al terminar', async () => {
    vi.useFakeTimers({ now: 1_000 });
    try {
      const { manager, spotify, changes } = setup();
      await manager.get();
      spotify.onEvent?.({ type: 'limited', retryAt: 61_000 });
      expect(changes.at(-1)?.spotify).toMatchObject({ connected: true, issue: 'limited', retryAt: 61_000 });
      spotify.quickAccount.mockResolvedValueOnce({ connected: true });
      await vi.advanceTimersByTimeAsync(61_000);
      expect(changes.at(-1)?.spotify.issue).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('el avance de la exportación llega y se limpia al terminar', async () => {
    const { manager, spotify, changes } = setup();
    await manager.get();
    spotify.onEvent?.({ type: 'progress', progress: { done: 3, total: 10 } });
    expect(changes.at(-1)?.spotify.exportProgress).toEqual({ done: 3, total: 10 });
    spotify.onEvent?.({ type: 'progress', progress: null });
    expect(changes.at(-1)?.spotify.exportProgress).toBeUndefined();
  });

  it('un 403 o un «sin conexión» NO vuelven a «Conectado» al pedir otra vez el estado', async () => {
    for (const bad of [
      { connected: false, error: 'Spotify no autorizó esta operación con tu cuenta.' },
      { connected: true, name: 'Ana S', issue: 'offline', notice: 'Sin conexión con Spotify.' },
    ] as AccountStatus[]) {
      const { manager, spotify, spAccount, changes } = setup();
      // quickAccount real: sin red, nunca devuelve un problema fuera de una pausa 429.
      spotify.quickAccount.mockResolvedValue({ connected: true });
      spAccount.mockResolvedValue(bad);
      await manager.get();
      await manager.get(true);
      const again = await manager.get();
      expect(again.spotify).toMatchObject(bad);
      await flush();
      expect(changes.at(-1)?.spotify).toMatchObject(bad);
      expect(spAccount.mock.calls.length).toBeGreaterThan(1); // se verificó con la red
    }
  });

  it('un problema pasajero se levanta solo cuando una verificación real lo confirma', async () => {
    const { manager, spotify, spAccount, changes } = setup();
    spotify.quickAccount.mockResolvedValue({ connected: true });
    spAccount.mockResolvedValueOnce({ connected: true, name: 'Ana S', issue: 'offline', notice: 'x' });
    await manager.get(true);
    spAccount.mockResolvedValueOnce({ connected: true, name: 'Ana S', plan: 'Premium' });
    expect((await manager.get()).spotify.issue).toBe('offline');
    await flush();
    expect(changes.at(-1)?.spotify).toMatchObject({ connected: true, name: 'Ana S' });
    expect(changes.at(-1)?.spotify.issue).toBeUndefined();
  });

  it('Ajustes vuelve a pedir el perfil de YouTube si no llegó al arrancar', async () => {
    const { manager, ytAccount } = setup();
    await manager.get();
    await flush();
    ytAccount.mockClear();
    // Simula que el perfil inicial falló y quedó conectado sin nombre.
    ytAccount.mockResolvedValueOnce({ connected: true });
    await manager.get(true);
    ytAccount.mockClear();
    await manager.get();
    expect(ytAccount).toHaveBeenCalledTimes(1);
  });
});

describe('ventana de inicio de sesión', () => {
  it('la principal deja enviar el formulario de un acceso externo; las emergentes siguen con la lista', () => {
    const { manager } = setup();
    void manager.login('youtube');
    const main = windows.at(-1)!;
    const blocked = (contents: FakeContents, url: string) => {
      const preventDefault = vi.fn();
      (contents.handlers.get('will-navigate') as unknown as Guard)({ preventDefault }, url);
      return preventDefault.mock.calls.length > 0;
    };
    expect(blocked(main, 'https://empresa.okta.com/login')).toBe(false);
    expect(blocked(main, 'http://empresa.okta.com/login')).toBe(true);
    expect(blocked(main, 'file:///etc/passwd')).toBe(true);
    const child = fakeContents();
    (main.handlers.get('did-create-window') as unknown as (w: { webContents: FakeContents }) => void)({ webContents: child });
    expect(blocked(child, 'https://empresa.okta.com/login')).toBe(true);
    expect(blocked(child, 'https://accounts.google.com/')).toBe(false);
  });
});
