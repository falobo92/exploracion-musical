import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audioTurns, claimAudio, currentAudioOwner, releaseAudio } from '@/lib/audioFocus';
import { createArchiveAudio, type ArchiveAudioElement, type ArchiveAudioView } from '@/lib/archiveAudio';

/** Un reproductor de mentira que, como el de verdad, se detiene cuando otro toma el turno. */
const player = vi.hoisted(() => ({
  wants: false,
  toggled: 0,
  current: () => ({ id: 'x' }),
  toggle() { this.wants = true; this.toggled++; },
}));
const saved = vi.hoisted(() => ({ roamSound: false }));
const stations = vi.hoisted(() => vi.fn());
vi.mock('@/platform/bridge', () => ({ bridge: { player: {}, radio: { stations } } }));
vi.mock('@/lib/keepListening', () => ({ pauseHere: () => { player.wants = false; } }));
vi.mock('@/stores/player', () => ({ usePlayer: { getState: () => player, subscribe: () => () => undefined } }));
vi.mock('@/stores/pocket', () => ({ usePocket: { getState: () => ({ active: false }), subscribe: () => () => undefined } }));
vi.mock('@/stores/settings', () => ({ useSettings: { getState: () => ({ volume: 80, muted: false, set: (s: object) => Object.assign(saved, s) }), subscribe: () => () => undefined } }));
vi.mock('@/lib/coverTint', () => ({ warmCoverTint: async () => undefined }));
vi.mock('@/lib/taste', () => ({ TASTE: 10_000, findTaste: async () => null }));

class FakeAudio extends EventTarget {
  src = '';
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = 100;
  paused = true;
  answer: { ok(): void; fail(): void } | undefined;
  play(): Promise<void> {
    this.paused = false;
    return new Promise((ok, no) => { this.answer = { ok, fail: () => no(new DOMException('', 'AbortError')) }; });
  }
  pause(): void { this.paused = true; }
  load(): void { /* nada que cargar */ }
  removeAttribute(): void { this.src = ''; }
}
vi.stubGlobal('Audio', FakeAudio);
const settle = () => new Promise((done) => setTimeout(done));

const { useTaste } = await import('@/stores/taste');
const { setRadioControllerForTest, useRadio } = await import('@/stores/radio');

beforeEach(() => {
  for (const owner of ['player', 'taste', 'radio', 'archive', 'clip'] as const) releaseAudio(owner);
  useTaste.setState({ on: false, status: 'idle' });
  Object.assign(player, { wants: false, toggled: 0 });
  saved.roamSound = false;
});

describe('los fragmentos del paseo y la canción', () => {
  const songPlays = () => {
    player.wants = true;
    claimAudio('player', () => { player.wants = false; });
  };

  it('al salir vuelve la canción que sonaba', () => {
    songPlays();
    useTaste.getState().turn(true);
    expect(player.wants).toBe(false);
    useTaste.getState().leave();
    expect(player.toggled).toBe(1);
    expect(currentAudioOwner()).toBeNull();
  });

  it('poner una canción los aparta sin apagar el ajuste; solo lo apaga su botón', () => {
    useTaste.getState().turn(true);
    songPlays();
    expect(useTaste.getState().on).toBe(false);
    expect(saved.roamSound).toBe(true);
    expect(currentAudioOwner()).toBe('player');
    useTaste.getState().turn(true);
    useTaste.getState().turn(false);
    expect(saved.roamSound).toBe(false);
  });
});

describe('la radio que tarda en contestar', () => {
  const station = { id: 's', name: 'Radio', url: 'https://radio.example/a', country: 'Colombia', countryCode: 'CO', tags: [] };
  const made: FakeAudio[] = [];
  let arrive: () => void;
  beforeEach(() => {
    made.length = 0;
    setRadioControllerForTest(() => { const a = new FakeAudio(); made.push(a); return a as never; });
    useRadio.setState({ active: null, status: 'idle', stations: [], loadingStations: false });
    stations.mockImplementation(() => new Promise((done) => { arrive = () => done([station]); }));
  });
  const sounds = () => made.some((a) => !a.paused);

  it('suena si nadie hizo otra cosa', async () => {
    const tuning = useRadio.getState().tune('CO');
    arrive();
    await tuning;
    expect(sounds()).toBe(true);
  });

  it.each([
    ['se detuvo', () => useRadio.getState().stop()],
    ['se cerró el modo', () => useRadio.getState().cancel()],
    ['se puso una canción', () => claimAudio('player', () => undefined)],
  ])('no suena si entretanto %s', async (_, meanwhile) => {
    const tuning = useRadio.getState().tune('CO');
    meanwhile();
    const turns = audioTurns();
    arrive();
    await tuning;
    expect(sounds()).toBe(false);
    expect(audioTurns()).toBe(turns);
    expect(useRadio.getState().loadingStations).toBe(false);
  });
});

describe('un disco del museo', () => {
  const setup = () => {
    const audio = new FakeAudio();
    let view!: ArchiveAudioView;
    const engine = createArchiveAudio({
      createAudio: () => audio as unknown as ArchiveAudioElement,
      resolveItem: async () => null,
      volume: () => 1,
      claim: (stop) => claimAudio('archive', stop),
      release: () => releaseAudio('archive'),
      onChange: (next) => { view = next; },
    });
    return { audio, engine, view: () => view };
  };
  const disc = (id: string) => ({ id, title: id, artist: 'X', streamUrl: `https://archive.org/${id}.mp3` });

  it('pasar a otro mientras el primero se reanuda no le quita el turno', async () => {
    const { audio, engine, view } = setup();
    void engine.play(disc('a'));
    audio.answer!.ok();
    await settle();
    engine.pause();
    const again = engine.play(disc('a'));
    const first = audio.answer!;
    void engine.play(disc('b'));
    first.fail();
    await again;
    audio.answer!.ok();
    await settle();
    expect(view()).toMatchObject({ status: 'playing', item: { id: 'b' }, error: undefined });
    expect(currentAudioOwner()).toBe('archive');
  });

  it('se puede detener mientras carga, y no espera para siempre', async () => {
    const { audio, engine, view } = setup();
    void engine.play(disc('a'));
    await engine.toggle();
    expect(view().status).toBe('paused');
    expect(audio.paused).toBe(true);
    vi.useFakeTimers();
    void engine.toggle();
    expect(view().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(21_000);
    vi.useRealTimers();
    expect(view().status).toBe('error');
    expect(currentAudioOwner()).toBeNull();
  });
});
