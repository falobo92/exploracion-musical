import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IframePlayer } from '@/platform/iframePlayer';

let events: { onReady: () => void; onStateChange: (e: { data: number }) => void };
const yt = { id: '', state: -1 };

beforeEach(() => {
  vi.useFakeTimers();
  const element = () => ({ style: {}, appendChild: () => undefined, remove: () => undefined });
  vi.stubGlobal('document', { createElement: element, body: element(), head: element() });
  vi.stubGlobal('window', {
    YT: {
      Player: class {
        constructor(_el: unknown, options: { events: typeof events }) {
          events = options.events;
          queueMicrotask(() => events.onReady());
        }
        loadVideoById() {}
        setVolume() {}
        mute() {}
        unMute() {}
        getPlayerState = () => yt.state;
        getVideoData = () => ({ video_id: yt.id });
        getCurrentTime = () => 90;
        getDuration = () => 200;
      },
    },
  });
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
});
