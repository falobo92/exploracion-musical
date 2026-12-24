import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, Session, WebFrameMain } from 'electron';
import type { PlayerCommand, PlayerState } from '@shared/types';

type Listener = (...args: unknown[]) => void;

interface FakeView {
  webContents: {
    listeners: Map<string, Listener[]>;
    url: string;
    loading: boolean;
    destroyed: boolean;
    on: (event: string, fn: Listener) => void;
    emit: (event: string, ...args: unknown[]) => void;
    isDestroyed: () => boolean;
    isLoading: () => boolean;
    getURL: () => string;
    loadURL: ReturnType<typeof vi.fn>;
    setAudioMuted: ReturnType<typeof vi.fn>;
    mainFrame: { executeJavaScript: (code: string, gesture?: boolean) => unknown };
    setWindowOpenHandler: ReturnType<typeof vi.fn>;
    executeJavaScript: ReturnType<typeof vi.fn>;
    insertCSS: ReturnType<typeof vi.fn>;
    removeInsertedCSS: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };
  setBackgroundColor: ReturnType<typeof vi.fn>;
  setVisible: ReturnType<typeof vi.fn>;
  setBounds: ReturnType<typeof vi.fn>;
  setBorderRadius: ReturnType<typeof vi.fn>;
}

const views: FakeView[] = [];

vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      loadURL: vi.fn(async () => undefined),
    };
    on = vi.fn();
    focus = vi.fn();
    close = vi.fn();
    isDestroyed = () => false;
  },
  WebContentsView: class {
    webContents: FakeView['webContents'];
    setBackgroundColor = vi.fn();
    setVisible = vi.fn();
    setBounds = vi.fn();
    setBorderRadius = vi.fn();
    constructor() {
      const listeners = new Map<string, Listener[]>();
      const view: FakeView = {
        webContents: {
          listeners,
          url: '',
          loading: false,
          destroyed: false,
          on(event, fn) {
            const list = listeners.get(event) ?? [];
            list.push(fn);
            listeners.set(event, list);
          },
          emit(event, ...args) {
            for (const fn of listeners.get(event) ?? []) fn(...args);
          },
          isDestroyed() {
            return this.destroyed;
          },
          isLoading() {
            return this.loading;
          },
          getURL() {
            return this.url;
          },
          loadURL: vi.fn(async (url: string) => {
            view.webContents.url = url;
          }),
          setAudioMuted: vi.fn(),
          setWindowOpenHandler: vi.fn(),
          executeJavaScript: vi.fn(async () => null),
          mainFrame: { executeJavaScript: (code, gesture) => (view.webContents.executeJavaScript as (...args: unknown[]) => unknown)(code, gesture) },
          insertCSS: vi.fn(async () => 'css-key'),
          removeInsertedCSS: vi.fn(async () => undefined),
          close: vi.fn(() => {
            view.webContents.destroyed = true;
          }),
        },
        setBackgroundColor: this.setBackgroundColor,
        setVisible: this.setVisible,
        setBounds: this.setBounds,
        setBorderRadius: this.setBorderRadius,
      };
      this.webContents = view.webContents;
      views.push(view);
    }
  },
}));

import { PlayerController } from '../../src/main/player';

function setup() {
  views.length = 0;
  const states: PlayerState[] = [];
  const commands: PlayerCommand[] = [];
  const win = {
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const controller = new PlayerController(
    win,
    {} as Session,
    (s) => states.push(s),
    (c) => commands.push(c),
  );
  return { controller, states, commands, view: () => views[views.length - 1] };
}

/** Una página con el reproductor listo, cuyo estado se cambia sobre la marcha. */
async function page() {
  const kit = setup();
  kit.controller.warmUp();
  const v = kit.view();
  const calls: string[] = [];
  const raw: Record<string, unknown> = { ready: true, videoId: 'vid-aaa', state: 1, time: 5, duration: 200, ad: false, picture: null };
  v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
    calls.push(code);
    if (code.includes('getPlayerState')) return { ...raw };
    if (code.includes('VideoById') || code.includes('setVolume')) return true;
    return null;
  });
  v.webContents.emit('dom-ready');
  await flushMicrotasks();
  const ran = (text: string) => calls.filter((c) => c.includes(text)).length;
  /** Lo que la página pasa a decir, y una vuelta de consulta. */
  const now = async (patch: Record<string, unknown>) => {
    Object.assign(raw, patch);
    await vi.advanceTimersByTimeAsync(400);
  };
  return { ...kit, v, raw, calls, ran, now };
}

async function flushMicrotasks(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe('PlayerController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acepta eventos únicamente del marco musical activo', () => {
    const { controller, view } = setup();
    expect(controller.isPlayerFrame(null)).toBe(false);
    controller.warmUp();
    const wc = view().webContents;
    const frame = Object.assign(wc.mainFrame, { url: 'https://music.youtube.com/watch?v=test' });
    expect(controller.isPlayerFrame(frame as WebFrameMain)).toBe(true);
    expect(controller.isPlayerFrame({ ...frame } as WebFrameMain)).toBe(false);
    frame.url = 'https://accounts.google.com/';
    expect(controller.isPlayerFrame(frame as WebFrameMain)).toBe(false);
    frame.url = 'https://music.youtube.com/';
    wc.destroyed = true;
    expect(controller.isPlayerFrame(frame as WebFrameMain)).toBe(false);
  });

  it('no solapa sondeos cuando executeJavaScript tarda más que POLL_MS', async () => {
    const { controller, view } = setup();
    let resolveState!: (value: unknown) => void;
    let stateCalls = 0;

    controller.warmUp();
    const v = view();
    v.webContents.executeJavaScript.mockImplementation((code: string) => {
      if (code.includes('getPlayerState')) {
        stateCalls++;
        return new Promise((resolve) => {
          resolveState = resolve;
        });
      }
      if (code.includes('loadVideoById')) return Promise.resolve(true);
      if (code.includes('setVolume')) return Promise.resolve(true);
      return Promise.resolve(null);
    });

    v.webContents.emit('dom-ready');
    await controller.load('vid-a12345');
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(1_600);
    expect(stateCalls).toBe(1);

    resolveState({ ready: true, videoId: 'vid-a12345', state: 1, time: 10, duration: 200, ad: false });
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(400);
    expect(stateCalls).toBe(2);

    controller.destroy();
  });

  it('no marca la página como no lista en navegaciones dentro del mismo documento', async () => {
    const { controller, view } = setup();
    controller.warmUp();
    const v = view();
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
      if (code.includes('loadVideoById')) return true;
      if (code.includes('setVolume')) return true;
      return null;
    });

    v.webContents.emit('dom-ready');
    await flushMicrotasks();

    // Navegación SPA (mismo documento): no debe resetear #pageReady.
    v.webContents.emit('did-start-navigation', { url: 'https://music.youtube.com/watch?v=1', isMainFrame: true, isSameDocument: true });
    await controller.load('vid-spa');
    expect(v.webContents.executeJavaScript.mock.calls.some(([c]) => String(c).includes('loadVideoById'))).toBe(true);
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1); // solo el warmUp

    // Navegación real de documento en frame principal: sí debe marcar #pageReady = false.
    v.webContents.executeJavaScript.mockClear();
    v.webContents.emit('did-start-navigation', { url: 'https://music.youtube.com/other', isMainFrame: true, isSameDocument: false });
    await controller.load('vid-doc');
    expect(v.webContents.executeJavaScript).not.toHaveBeenCalled();
    expect(v.webContents.loadURL).toHaveBeenCalledWith('https://music.youtube.com/watch?v=vid-doc');

    controller.destroy();
  });

  it('reaplica volumen y silencio en dom-ready y reintenta si movie_player aún no existe', async () => {
    const { controller, view } = setup();
    controller.warmUp();
    const v = view();
    await controller.setVolume(35);
    await controller.setMuted(true);

    let volumeReady = false;
    const appliedScripts: string[] = [];
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
      if (code.includes('setVolume')) {
        appliedScripts.push(code);
        return volumeReady;
      }
      return null;
    });

    v.webContents.emit('dom-ready');
    await flushMicrotasks();
    expect(appliedScripts.length).toBe(1);
    expect(appliedScripts[0]).toContain('p.setVolume(35)');
    expect(appliedScripts[0]).toContain('p.mute?.()');

    // Aún no existe movie_player: debe reintentar tras 500 ms.
    volumeReady = true;
    await vi.advanceTimersByTimeAsync(500);
    await flushMicrotasks();
    expect(appliedScripts.length).toBe(2);

    // Ya aplicado: no sigue reintentando indefinidamente.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(appliedScripts.length).toBe(2);

    controller.destroy();
  });

  it('no atribuye posición previa en gracia ni toma un videoId distinto como fin si el esperado no sonó', async () => {
    const { controller, view, states, commands } = setup();
    controller.warmUp();
    const v = view();
    let rawState: Record<string, unknown> = {
      ready: true,
      videoId: 'vid-old',
      state: 1,
      time: 120,
      duration: 240,
      ad: false,
    };
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
      if (code.includes('loadVideoById')) return true;
      if (code.includes('setVolume')) return true;
      if (code.includes('getPlayerState')) return rawState;
      return null;
    });

    v.webContents.emit('dom-ready');
    await controller.load('vid-new');
    await flushMicrotasks();

    // Durante la gracia (0..6 s), sigue apareciendo vid-old en s=120: no debe ensuciar el estado de vid-new.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(states.filter((s) => s.videoId === 'vid-new' && s.position >= 30)).toHaveLength(0);
    expect(commands).toEqual([]);

    // Pasada la gracia, vid-new nunca llegó a sonar: vid-old NO es fin de pista.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(commands).toEqual([]);

    // Ahora vid-new sí suena y luego YouTube cambia a vid-other tras la gracia: sí es fin de pista.
    rawState = { ready: true, videoId: 'vid-new', state: 1, time: 5, duration: 180, ad: false };
    await vi.advanceTimersByTimeAsync(400);
    expect(states.some((s) => s.videoId === 'vid-new' && s.status === 'playing' && s.position === 5)).toBe(true);

    rawState = { ready: true, videoId: 'vid-other', state: 1, time: 1, duration: 190, ad: false };
    await vi.advanceTimersByTimeAsync(400);
    expect(commands).toEqual(['ended']);

    controller.destroy();
  });

  it('reinicia el reloj al recargar en el watchdog e iguala el mensaje con 20 segundos', async () => {
    const { controller, view, states } = setup();
    controller.warmUp();
    const v = view();
    v.webContents.url = 'https://music.youtube.com/watch?v=vid-stuck';
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
      if (code.includes('loadVideoById')) return true;
      if (code.includes('setVolume')) return true;
      if (code.includes('getPlayerState')) return { ready: true, videoId: 'vid-stuck', state: -1, time: 0, duration: 0, ad: false };
      return null;
    });

    v.webContents.emit('dom-ready');
    await controller.load('vid-stuck');
    v.webContents.loadURL.mockClear();

    // A los 9 s recarga la vista y reinicia #loadRequestedAt.
    await vi.advanceTimersByTimeAsync(9_200);
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1);
    expect(states.some((s) => s.status === 'error')).toBe(false);

    // 15 s después de la recarga (24 s desde la carga original): aún NO debe rendirse.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(states.some((s) => s.status === 'error')).toBe(false);

    // Al cumplirse 20 s desde la recarga: error con el mensaje exacto.
    await vi.advanceTimersByTimeAsync(5_600);
    expect(controller.state.status).toBe('error');
    expect(controller.state.error).toBe('no empezó a sonar en 20 segundos');

    controller.destroy();
  });

  it('una pausa que aún no obedece se repite; si ya estaba en pausa y la reanudan, manda quien la reanudó', async () => {
    const { controller, now, ran } = await page();
    await controller.load('vid-aaa');
    await now({ state: 1 });
    await controller.pause();
    const before = ran('pauseVideo');
    await now({ state: 1 });
    expect(ran('pauseVideo')).toBe(before + 1);

    await now({ state: 2 });
    await now({ state: 1 });
    await now({ state: 1 });
    expect(ran('pauseVideo')).toBe(before + 1);
    expect(controller.state.status).toBe('playing');
    controller.destroy();
  });

  it('pausada desde fuera no se reanuda sola', async () => {
    const { controller, now, ran } = await page();
    await controller.load('vid-aaa');
    await now({ state: 1 });
    await now({ state: 2 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ran('playVideo')).toBe(0);
    expect(controller.state.status).toBe('paused');
    controller.destroy();
  });

  it('un «terminó» anterior a que la pedida suene no cuenta', async () => {
    const { controller, now, commands } = await page();
    await controller.load('vid-aaa');
    controller.handleViewEvent({ type: 'ended' });
    expect(commands).toEqual([]);
    await now({ state: 1 });
    controller.handleViewEvent({ type: 'ended' });
    controller.handleViewEvent({ type: 'ended' });
    expect(commands).toEqual(['ended']);
    controller.destroy();
  });

  it('un aviso de la página adelanta la consulta', async () => {
    const { controller, states } = await page();
    await controller.load('vid-aaa');
    controller.handleViewEvent({ type: 'state' });
    await flushMicrotasks(20);
    expect(states.at(-1)?.status).toBe('playing');
    controller.destroy();
  });

  it('en pausa deja la canción puesta sin reproducirla, y al darle no la recarga', async () => {
    const { controller, v, now, ran } = await page();
    await controller.load('vid-aaa', { autoplay: false });
    expect(ran("const how = 'cue'")).toBe(1);
    await now({ state: 5 });
    await vi.advanceTimersByTimeAsync(60_000);
    v.webContents.loadURL.mockClear();
    await controller.play();
    await now({ state: -1 });
    expect(v.webContents.loadURL).not.toHaveBeenCalled();
    expect(controller.state.status).not.toBe('error');
    controller.destroy();
  });

  it('pide el mejor sonido al cargar y al preparar, y dice a cuántos kb/s llega', async () => {
    const { controller, now, calls } = await page();
    await controller.load('vid-aaa');
    await controller.prepare('vid-bbb');
    await now({ state: 1, itag: 141 });
    for (const how of ['const how =', 'preloadVideoByPlayerVars']) expect(calls.find((c) => c.includes(how))).toContain("aac_high: Boolean(window.ytcfg?.get?.('IS_SUBSCRIBER'))");
    expect(controller.state.kbps).toBe(256);
    await now({ itag: 251 });
    expect(controller.state.kbps).toBe(160);
    await controller.load('vid-bbb');
    expect(controller.state.kbps).toBeUndefined();
    controller.destroy();
  });

  it('pide la mejor imagen solo con el vídeo a la vista', async () => {
    const { controller, now, ran } = await page();
    await controller.load('vid-aaa');
    await now({ state: 1, picture: true });
    await now({});
    expect(ran('setPlaybackQualityRange')).toBe(0);
    controller.setVideoRect({ x: 0, y: 0, width: 400, height: 300 });
    await now({});
    await now({});
    expect(ran('getAvailableQualityLevels')).toBe(1);
    controller.setVideoRect(null);
    await now({});
    expect(ran("const best = false ?")).toBe(1);
    controller.destroy();
  });

  it('prepara la siguiente solo cuando la actual ya suena, y nunca la actual', async () => {
    const { controller, now, ran } = await page();
    await controller.load('vid-aaa');
    await controller.prepare('vid-bbb');
    expect(ran('preloadVideoByPlayerVars')).toBe(0);
    await now({ state: 1 });
    expect(ran('preloadVideoByPlayerVars')).toBe(1);
    await controller.prepare('vid-aaa');
    expect(ran('preloadVideoByPlayerVars')).toBe(1);
    controller.destroy();
  });

  it('oculta la vista cuando la grabación no trae imagen y la devuelve con un vídeo o un anuncio', async () => {
    const { controller, v, view, now } = await page();
    const visible = () => view().setVisible.mock.calls.at(-1)?.[0];
    controller.setVideoRect({ x: 0, y: 0, width: 480, height: 270 });
    await controller.load('vid-aaa');
    await now({ picture: false });
    expect(controller.state.hasVideo).toBe(false);
    expect(visible()).toBe(false);

    await now({ ad: true });
    expect(visible()).toBe(true);

    await controller.load('vid-ccc');
    expect(controller.state.hasVideo).toBeUndefined();
    await now({ videoId: 'vid-ccc', ad: false, picture: true });
    expect(controller.state.hasVideo).toBe(true);
    expect(visible()).toBe(true);
    expect(v.webContents.insertCSS.mock.calls[0]?.[0]).toContain(':has(#movie_player)');
    controller.destroy();
  });

  it('con la portada aún abriéndose, espera al reproductor en vez de empezar otra carga', async () => {
    const { controller, view } = setup();
    controller.warmUp();
    const v = view();
    let ready = false;
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => (code.includes('VideoById') ? ready : null));
    v.webContents.emit('dom-ready');
    const loading = controller.load('vid-aaa');
    await vi.advanceTimersByTimeAsync(600);
    ready = true;
    await vi.advanceTimersByTimeAsync(100);
    await loading;
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('si la portada no llega, va directo a la canción; y una petición más nueva anula la anterior', async () => {
    const { controller, view } = setup();
    controller.warmUp();
    const v = view();
    v.webContents.executeJavaScript.mockImplementation(async () => false);
    v.webContents.emit('dom-ready');
    const first = controller.load('vid-aaa');
    await vi.advanceTimersByTimeAsync(300);
    const second = controller.load('vid-bbb');
    await vi.advanceTimersByTimeAsync(3_000);
    await Promise.all([first, second]);
    expect(v.webContents.loadURL.mock.calls.map(([url]) => url)).toEqual(['https://music.youtube.com', 'https://music.youtube.com/watch?v=vid-bbb']);
    controller.destroy();
  });

  it('una carga anulada durante la espera no vuelve a cambiar el vídeo en caliente', async () => {
    const { controller, view } = setup();
    controller.warmUp();
    const v = view();
    let ready = false;
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => code.includes('VideoById') && ready);
    v.webContents.emit('dom-ready');
    const first = controller.load('vid-aaa');
    await flushMicrotasks();
    const second = controller.load('vid-bbb');
    await flushMicrotasks();
    v.webContents.executeJavaScript.mockClear();
    ready = true;
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([first, second]);
    const loads = v.webContents.executeJavaScript.mock.calls.map(([code]) => String(code)).filter((code) => code.includes('VideoById'));
    expect(loads).toHaveLength(1);
    expect(loads[0]).toContain('vid-bbb');
    controller.destroy();
  });

  it('un sondeo pendiente de la misma pista no altera una carga más nueva', async () => {
    const { controller, v } = await page();
    await controller.load('vid-aaa');
    let finish!: (raw: unknown) => void;
    v.webContents.executeJavaScript.mockImplementation(async (code: string) => {
      if (code.includes('getPlayerState')) return new Promise((resolve) => { finish = resolve; });
      return true;
    });
    controller.handleViewEvent({ type: 'state' });
    await flushMicrotasks();
    await controller.load('vid-aaa');
    finish({ ready: true, videoId: 'vid-aaa', state: 1, time: 150, duration: 200 });
    await flushMicrotasks();
    expect(controller.state).toMatchObject({ status: 'loading', position: 0 });
    controller.destroy();
  });

  it('si YouTube nunca obedece el arranque y queda en pausa, ofrece recuperación y termina con error', async () => {
    const { controller, v, now, ran } = await page();
    await controller.load('vid-aaa');
    v.webContents.loadURL.mockClear();
    await now({ state: 2, time: 0 });
    await vi.advanceTimersByTimeAsync(9_200);
    expect(ran('playVideo')).toBeGreaterThan(0);
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(controller.state.status).toBe('error');
    controller.destroy();
  });

  it('si se queda cargando a mitad de canción, recarga la página en ese punto', async () => {
    const { controller, v, now } = await page();
    await controller.load('vid-aaa');
    await now({ state: 1, time: 5 });
    v.webContents.loadURL.mockClear();
    await now({ state: 3, time: 120 });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(v.webContents.loadURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(v.webContents.loadURL).toHaveBeenCalledExactlyOnceWith('https://music.youtube.com/watch?v=vid-aaa&t=120s');

    // Si ni así arranca, se avisa en vez de quedar cargando para siempre.
    v.webContents.emit('dom-ready');
    await vi.advanceTimersByTimeAsync(21_000);
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1);
    expect(controller.state).toMatchObject({ status: 'error', error: 'se quedó cargando' });
    controller.destroy();
  });

  it('con una conexión lenta, mientras lleguen datos espera sin recargar', async () => {
    const { controller, v, now } = await page();
    await controller.load('vid-aaa');
    await now({ state: 1, time: 5, loaded: 20 });
    v.webContents.loadURL.mockClear();
    for (let i = 1; i <= 8; i++) {
      await now({ state: 3, time: 120, loaded: 20 + i });
      await vi.advanceTimersByTimeAsync(3_000);
    }
    expect(v.webContents.loadURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(v.webContents.loadURL).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('un anuncio largo no cuenta como canción trabada', async () => {
    const { controller, v, now } = await page();
    await controller.load('vid-aaa');
    v.webContents.loadURL.mockClear();
    for (let adTime = 1; adTime <= 100; adTime++) await now({ state: -1, ad: true, time: 0, adTime });
    expect(v.webContents.loadURL).not.toHaveBeenCalled();
    expect(controller.state.status).not.toBe('error');
    controller.destroy();
  });
});
