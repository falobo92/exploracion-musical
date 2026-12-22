import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IframePlayer } from '@/platform/iframePlayer';

let events: { onReady: () => void; onStateChange: (e: { data: number }) => void; onAutoplayBlocked: () => void };
const yt = { id: '', state: -1, position: 90 };
const load = vi.fn();
const cue = vi.fn();
const play = vi.fn();
let page: EventTarget & { visibilityState: 'visible' | 'hidden' };
let browser: EventTarget;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(yt, { id: '', state: -1, position: 90 });
  load.mockClear();
  cue.mockClear();
  play.mockClear();
  const element = () => ({ style: {}, appendChild: () => undefined, remove: () => undefined });
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' as const, createElement: element, body: element(), head: element() });
  vi.stubGlobal('document', page);
  browser = Object.assign(new EventTarget(), {
    YT: {
      Player: class {
        constructor(_el: unknown, options: { events: typeof events }) {
          events = options.events;
          queueMicrotask(() => events.onReady());
        }
        loadVideoById = load;
        cueVideoById = cue;
        playVideo = play;
        setVolume() {}
        mute() {}
        unMute() {}
        getPlayerState = () => yt.state;
        getVideoData = () => ({ video_id: yt.id });
        getCurrentTime = () => yt.position;
        getDuration = () => 200;
      },
    },
  });
  vi.stubGlobal('window', browser);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reproductor web', () => {
  it('justo al cambiar, ni el estado ni el final de la anterior pasan a la nueva', async () => {
    const player = new IframePlayer();
    const commands: string[] = [];
    let status = '';
    player.onCommand((c) => commands.push(c));
    player.onState((s) => (status = s.status));
    await player.load('vid-a');
    yt.id = 'vid-a';
    yt.state = 1;
    events.onStateChange({ data: 1 });
    await player.load('vid-b');

    events.onStateChange({ data: 0 });
    await vi.advanceTimersByTimeAsync(500);
    expect(commands).toEqual([]);
    expect(status).toBe('loading');

    // Ni un «terminó» de la nueva antes de sonar.
    yt.id = 'vid-b';
    events.onStateChange({ data: 0 });
    expect(commands).toEqual([]);
    events.onStateChange({ data: 1 });
    events.onStateChange({ data: 0 });
    expect(commands).toEqual(['ended']);
    player.destroy();
  });

  it('si el navegador no deja que empiece solo, pide un toque en vez de quedarse cargando', async () => {
    const player = new IframePlayer();
    let last: { status: string; needsTap?: boolean } = { status: '' };
    player.onState((s) => (last = s));
    yt.id = 'vid-a';
    yt.state = -1;
    await player.load('vid-a');
    events.onAutoplayBlocked();
    await vi.advanceTimersByTimeAsync(3000);
    expect(last).toMatchObject({ status: 'paused', needsTap: true });
    // Tocas el vídeo: suena, y ya no pide nada.
    yt.state = 1;
    await vi.advanceTimersByTimeAsync(500);
    expect(last.status).toBe('playing');
    expect(last.needsTap).toBeUndefined();
    player.destroy();
  });

  it('sin aviso del navegador, tras un rato sin empezar también pide el toque', async () => {
    const player = new IframePlayer();
    let last: { status: string; needsTap?: boolean } = { status: '' };
    player.onState((s) => (last = s));
    yt.id = 'vid-a';
    yt.state = -1;
    await player.load('vid-a');
    await vi.advanceTimersByTimeAsync(6000);
    expect(last.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(3000);
    expect(last).toMatchObject({ status: 'paused', needsTap: true });
    player.destroy();
  });

  it('emite el estado al instante y se pone al día al volver de segundo plano', async () => {
    const player = new IframePlayer();
    const states: Array<{ status: string; position: number }> = [];
    player.onState((s) => states.push(s));
    yt.id = 'a';
    await player.load('a');
    yt.state = 1;
    events.onStateChange({ data: 1 });
    expect(states.at(-1)).toMatchObject({ status: 'playing', position: 90 });
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    // Safari suspendió el intervalo y no entregó el evento de pausa.
    yt.state = 2;
    yt.position = 96;
    page.visibilityState = 'visible';
    browser.dispatchEvent(new Event('pageshow'));
    expect(states.at(-1)).toMatchObject({ status: 'paused', position: 96 });
    expect(play).not.toHaveBeenCalled();
    player.destroy();
  });

  it('recupera un fin que no llegó mientras dormía y no lo cuenta dos veces', async () => {
    const player = new IframePlayer();
    const commands: string[] = [];
    player.onCommand((command) => commands.push(command));
    yt.id = 'a';
    await player.load('a');
    yt.state = 1;
    events.onStateChange({ data: 1 });
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    yt.state = 0;
    yt.position = 200;
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(commands).toEqual(['ended']);
    events.onStateChange({ data: 0 });
    await vi.advanceTimersByTimeAsync(500);
    expect(commands).toEqual(['ended']);
    player.destroy();
  });

  it('conserva el segundo si Safari pierde el vídeo y lo recarga al pedir reproducir', async () => {
    const player = new IframePlayer();
    const states: Array<{ status: string; position: number }> = [];
    player.onState((s) => states.push(s));
    yt.id = 'a';
    await player.load('a');
    yt.state = 1;
    events.onStateChange({ data: 1 });
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    yt.id = '';
    yt.state = -1;
    yt.position = 0;
    // El iframe ya no sabe qué sonaba, pero Atlas sigue conservando la cola.
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(states.at(-1)).toMatchObject({ status: 'paused', position: 90 });
    expect(load).toHaveBeenCalledTimes(1);
    await player.play();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith({ videoId: 'a', startSeconds: 90 });
    player.destroy();
  });

  it('si la carga queda lista con la página oculta, sólo prepara el vídeo', async () => {
    const player = new IframePlayer();
    yt.id = 'a';
    const pending = player.load('a', { start: 75 });
    page.visibilityState = 'hidden';
    await pending;
    expect(load).not.toHaveBeenCalled();
    expect(cue).toHaveBeenCalledExactlyOnceWith({ videoId: 'a', startSeconds: 75 });
    await player.play();
    expect(play).not.toHaveBeenCalled();
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(play).not.toHaveBeenCalled();
    await player.play();
    expect(play).toHaveBeenCalledTimes(1);
    player.destroy();
  });
});
