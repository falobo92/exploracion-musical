import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreviewFinder, pickPreview, type ItunesSong, type Preview } from '@shared/previews';
import type { Track } from '@shared/types';
import { createPocket, FAIL_TTL_MS, type PocketDeps, type PocketView } from '@/lib/pocket';
import { estimateSong, passedFrom } from '@/lib/keepListening';

const bridgeMock = vi.hoisted(() => ({
  platform: 'web',
  ytm: { search: vi.fn(async () => []), radio: vi.fn(async () => []) },
  player: Object.fromEntries(['load', 'prepare', 'play', 'pause', 'stop', 'seek', 'setVolume', 'setMuted'].map((name) => [name, vi.fn(async () => undefined)])),
  system: { openExternal: vi.fn(async () => undefined) },
}));
vi.mock('@/platform/bridge', () => ({ bridge: bridgeMock, isDesktop: false, hasAccounts: false, errorMessage: (e: unknown) => String(e) }));

const track = (id: string, extra: Partial<Track> = {}): Track => ({ id, videoId: `${id}`.padEnd(11, '0'), title: `Tema ${id}`, artist: 'Grupo', kind: 'song', durationSec: 200, origin: 'ytm-search', ...extra });
const preview = (id: string): Preview => ({ url: `https://audio-ssl.itunes.apple.com/${id}.m4a`, page: `https://music.apple.com/${id}`, title: `Tema ${id}`, artist: 'Grupo' });

class FakeAudio {
  static made: FakeAudio[] = [];
  src = '';
  currentTime = 0;
  duration = 30;
  paused = true;
  ended = false;
  plays: string[] = [];
  reject?: string;
  private listeners: Record<string, (() => void)[]> = {};
  constructor() { FakeAudio.made.push(this); }
  addEventListener(type: string, listener: () => void) { (this.listeners[type] ??= []).push(listener); }
  emit(type: string) { this.listeners[type]?.forEach((listener) => listener()); }
  play(): Promise<void> {
    this.plays.push(this.src);
    if (this.reject) return Promise.reject(Object.assign(new Error('no'), { name: this.reject }));
    this.paused = false;
    this.ended = false;
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
  finish() { this.paused = true; this.ended = true; this.emit('pause'); this.emit('ended'); }
}

const settle = () => new Promise((done) => setTimeout(done, 0));

function setup(queue: Track[], missing: string[] = [], extra: Partial<PocketDeps> = {}) {
  FakeAudio.made = [];
  let view!: PocketView;
  const find = vi.fn(async (t: Track) => (missing.includes(t.id) ? null : preview(t.id)));
  const handlers: Record<string, unknown> = {};
  const engine = createPocket({
    audio: () => new FakeAudio(),
    queue: () => queue,
    find,
    load: async (url) => `blob:${url.split('/').pop()}`,
    unload: vi.fn(),
    online: () => true,
    session: { metadata: null, playbackState: 'none', setActionHandler: (a, h) => { handlers[a] = h; } },
    onChange: (next) => { view = next; },
    ...extra,
  });
  return { engine, find, handlers, view: () => view, audio: () => FakeAudio.made[0] };
}

async function started(queue: Track[], missing: string[] = []) {
  const rig = setup(queue, missing);
  await rig.engine.prime(queue[0].id);
  expect(rig.engine.start(queue[0].id)).toBe(true);
  await settle();
  return rig;
}

describe('Motor de fragmentos', () => {
  it('no arranca sin tener resuelta la primera, y arranca dentro de la misma llamada', async () => {
    const rig = setup([track('a'), track('b')]);
    expect(rig.engine.start('a')).toBe(false);
    await rig.engine.prime('a');
    await settle();
    rig.engine.start('a');
    // Sin ningún `await` por medio: es lo que exige iOS.
    expect(rig.audio().plays).toEqual(['blob:a.m4a']);
  });

  it('en `ended` pasa a la siguiente sin esperar a la red, con un solo elemento', async () => {
    const queue = ['a', 'b', 'c', 'd'].map((id) => track(id));
    const rig = await started(queue);
    rig.find.mockImplementation(() => new Promise(() => {}));
    rig.audio().finish();
    expect(rig.audio().plays.at(-1)).toBe('blob:b.m4a');
    rig.audio().finish();
    expect(rig.audio().plays.at(-1)).toBe('blob:c.m4a');
    expect(FakeAudio.made).toHaveLength(1);
  });

  it('salta las que no tienen fragmento y las cuenta', async () => {
    const queue = ['a', 'b', 'c', 'd', 'e'].map((id) => track(id));
    const rig = await started(queue, ['b', 'c']);
    rig.audio().finish();
    await settle();
    expect(rig.view().track?.id).toBe('d');
    expect(rig.view().skipped).toBe(2);
    expect(rig.engine.stop()).toBe('d');
    expect(rig.view().active).toBe(false);
  });

  it('dice que no quedan más al final, y que no hay ninguno si la cola no tiene', async () => {
    const rig = await started([track('a'), track('b')], ['b']);
    rig.audio().finish();
    expect(rig.view().status).toBe('ended');
    const none = setup([track('a'), track('b')], ['a', 'b']);
    await none.engine.prime('a');
    expect(none.view().primed).toBe('none');
  });

  it('sin conexión, lo dice y permite reintentar', async () => {
    const rig = setup([track('a')]);
    rig.find.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await rig.engine.prime('a');
    expect(rig.view().primed).toBe('offline');
    await rig.engine.prime('a');
    expect(rig.view().primed).toBe('ready');
  });

  it('un play rechazado y una interrupción dejan el modo en pausa, con salida', async () => {
    const rig = setup([track('a'), track('b')], [], { audio: () => Object.assign(new FakeAudio(), { reject: 'NotAllowedError' }) });
    await rig.engine.prime('a');
    rig.engine.start('a');
    await settle();
    expect(rig.view()).toMatchObject({ active: true, status: 'paused', error: 'blocked' });
    delete rig.audio().reject;
    rig.engine.toggle();
    await settle();
    expect(rig.view().status).toBe('playing');
    rig.audio().paused = true;
    rig.audio().emit('pause');
    expect(rig.view()).toMatchObject({ status: 'paused', error: 'interrupted' });
  });

  it('anterior y los mandos de la pantalla bloqueada', async () => {
    const rig = await started([track('a'), track('b'), track('c')]);
    (rig.handlers.nexttrack as () => void)();
    await settle();
    expect(rig.view().track?.id).toBe('b');
    (rig.handlers.previoustrack as () => void)();
    expect(rig.view().track?.id).toBe('a');
    (rig.handlers.pause as () => void)();
    expect(rig.view()).toMatchObject({ status: 'paused', error: undefined });
    rig.engine.stop();
    expect(rig.handlers.play).toBeNull();
  });

  it('tras un fallo de red en broken() usa TTL de 2 minutos en vez de null permanente', async () => {
    let clock = 0;
    const queue = [track('a'), track('b')];
    const rig = setup(queue, [], { now: () => clock });
    await rig.engine.prime('a');
    expect(rig.engine.start('a')).toBe(true);
    await settle();
    // Falla la copia local y también la URL de Apple.
    rig.audio().emit('error');
    await settle();
    rig.audio().emit('error');
    await settle();
    expect(rig.view().skipped).toBe(1);
    expect(rig.view().track?.id).toBe('b');

    // Antes de 2 min sigue descartada: no se vuelve a pedir.
    clock = FAIL_TTL_MS - 1;
    rig.find.mockClear();
    await rig.engine.prime('a');
    expect(rig.find).not.toHaveBeenCalledWith(queue[0]);

    // Al cumplirse el TTL vuelve a intentarse.
    clock = FAIL_TTL_MS;
    await rig.engine.prime('a');
    expect(rig.find).toHaveBeenCalledWith(queue[0]);
    expect(rig.view().primed).toBe('ready');
  });

  it('refresh() llama a keepClose() para descargar lo nuevo y liberar lo lejano', async () => {
    let queue = [track('a'), track('b'), track('c'), track('d')];
    const load = vi.fn(async (url: string) => `blob:${url.split('/').pop()}`);
    const unload = vi.fn();
    const rig = setup(queue, [], { queue: () => queue, load, unload });
    await rig.engine.prime('a');
    expect(rig.engine.start('a')).toBe(true);
    await settle();
    expect(load).toHaveBeenCalledWith('https://audio-ssl.itunes.apple.com/b.m4a');
    expect(load).toHaveBeenCalledWith('https://audio-ssl.itunes.apple.com/c.m4a');

    // Reordenamos la cola: ahora 'c' queda fuera del tramo de 2 siguientes y entra 'd'.
    queue = [track('a'), track('b'), track('d'), track('c')];
    rig.engine.refresh();
    await settle();
    expect(load).toHaveBeenCalledWith('https://audio-ssl.itunes.apple.com/d.m4a');
  });

  it('start(fromId) exige que primedId pertenezca al tramo desde fromId', async () => {
    const queue = [track('a'), track('b'), track('c')];
    const rig = setup(queue);
    await rig.engine.prime('a');
    expect(rig.engine.start('c')).toBe(false);
    expect(rig.engine.start('inexistente')).toBe(false);
    expect(rig.engine.start('a')).toBe(true);
  });
});

describe('Elegir la grabación', () => {
  const song = (trackName: string, artistName = 'Los Jaivas', collectionName = 'Los Jaivas', n = trackName): ItunesSong => ({
    trackName, artistName, collectionName,
    previewUrl: `https://audio-ssl.itunes.apple.com/${encodeURIComponent(n + collectionName)}.m4a`,
    trackViewUrl: 'https://music.apple.com/cl/album/1',
  });
  const wanted = { artist: 'Los Jaivas', title: 'Mira Niñita' };

  it('nunca otra canción ni otro artista', () => {
    expect(pickPreview([song('Mira Niñita', 'Otro Grupo'), song('Mira Niñita Remix'), song('Todos Juntos')], wanted)).toBeNull();
  });
  it('prefiere la de estudio a la de concierto', () => {
    const picked = pickPreview([song('Mira Niñita', 'Los Jaivas', 'En Vivo'), song('Mira Niñita (Live)'), song('Mira Niñita - Remastered', 'Los Jaivas', 'El Indio')], wanted);
    expect(picked?.album).toBe('El Indio');
  });
  it('separa «Artista - Título» de un vídeo y descarta direcciones ajenas', () => {
    expect(pickPreview([song('Mira Niñita')], { artist: 'Los Jaivas', title: 'Los Jaivas - Mira Niñita (Official Video)', kind: 'video' })).not.toBeNull();
    expect(pickPreview([{ ...song('Mira Niñita'), previewUrl: 'https://example.com/a.m4a' }], wanted)).toBeNull();
  });
  it('guarda lo preguntado y no pasa de 18 consultas por minuto', async () => {
    let clock = 0;
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) }));
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const data = new Map<string, string>();
    const find = createPreviewFinder({ fetch, sleep, now: () => clock, storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) } });
    for (let i = 0; i < 18; i++) await find({ artist: 'A', title: `T${i}` });
    await find({ artist: 'A', title: 'T0' });
    expect(fetch).toHaveBeenCalledTimes(18);
    expect(sleep).not.toHaveBeenCalled();
    await find({ artist: 'A', title: 'T18' });
    expect(sleep).toHaveBeenCalledWith(60_000);
  });
});

describe('Regreso desde YouTube Music', () => {
  const passed = passedFrom([track('z'), track('a'), track('b'), track('c')], 1, 50, 0);
  it('estima por el tiempo y las duraciones', () => {
    expect(estimateSong(passed, 100_000)).toBeNull();
    expect(estimateSong(passed, 200_000)?.id).toBe('b');
    expect(estimateSong(passed, 400_000)?.id).toBe('c');
    expect(estimateSong(passed, 2_000_000)).toBeNull();
  });
});

describe('Entrar y salir en la app', () => {
  beforeEach(() => {
    FakeAudio.made = [];
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('document', { title: '', visibilityState: 'visible' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const term = new URL(url).searchParams.get('term') ?? '';
      const results = [{ artistName: 'Grupo', trackName: term.replace('Grupo ', ''), previewUrl: `https://audio-ssl.itunes.apple.com/${encodeURIComponent(term)}.m4a`, trackViewUrl: 'https://music.apple.com/x' }];
      return { ok: true, status: 200, json: async () => ({ results }), blob: async () => new Blob() };
    }));
  });

  it('pausa YouTube al entrar y al salir deja la cola en la que se oía, sin arrancarla', async () => {
    const { usePlayer } = await import('@/stores/player');
    const { usePocket } = await import('@/stores/pocket');
    usePlayer.setState({ queue: [track('a'), track('b'), track('c')], index: 0, wants: true, state: { ...usePlayer.getState().state, videoId: track('a').videoId!, status: 'playing' } });
    usePocket.getState().choose();
    await settle();
    usePocket.getState().start();
    expect(FakeAudio.made[0].plays).toHaveLength(1);
    expect(usePlayer.getState().wants).toBe(false);
    expect(bridgeMock.player.pause).toHaveBeenCalled();
    await settle();
    FakeAudio.made[0].finish();
    await settle();
    usePocket.getState().close();
    expect(usePlayer.getState()).toMatchObject({ index: 1, wants: false });
    expect(usePocket.getState().active).toBe(false);
  });
});
