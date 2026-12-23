import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** El único audio, de mentira: apunta lo que se le pide y deja mover su reloj a mano. */
class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  src = '';
  volume = 1;
  muted = false;
  currentTime = 0;
  paused = true;
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void { this.paused = true; }
  removeAttribute(): void { this.src = ''; }
  at(seconds: number): void {
    this.currentTime = seconds;
    this.dispatchEvent(new Event('timeupdate'));
  }
}

const answers = vi.hoisted(() => new Map<string, () => void>());
/** Lo mínimo de un almacén: aquí solo importa el del paseo. */
const still = vi.hoisted(() => (state: object) => ({ getState: () => state, subscribe: () => () => undefined }));
vi.mock('@/platform/bridge', () => ({ bridge: { player: {} } }));
vi.mock('@/lib/keepListening', () => ({ pauseHere: () => undefined }));
vi.mock('@/stores/player', () => ({ usePlayer: still({ wants: false, current: () => undefined }) }));
vi.mock('@/stores/pocket', () => ({ usePocket: still({ active: false }) }));
vi.mock('@/stores/settings', () => ({ useSettings: still({ volume: 80, muted: false, set: () => undefined }) }));
vi.mock('@/lib/coverTint', () => ({ warmCoverTint: async () => undefined }));
vi.mock('@/lib/taste', () => ({
  TASTE: 10_000,
  findTaste: (_: unknown, of: { id: string }) => new Promise((done) => answers.set(of.id, () => done({ song: { url: `https://audio/${of.id}`, title: of.id, artist: of.id }, track: {} }))),
}));

const VE = { id: 'VE', style: 'Joropo' };
const PE = { id: 'PE', style: 'Chicha' };

async function walk() {
  const { useTaste } = await import('@/stores/taste');
  const taste = useTaste.getState();
  const sounding = () => FakeAudio.all.filter((a) => !a.paused && a.src.startsWith('https://')).map((a) => a.src.slice(-2));
  const bring = async (id: string) => {
    answers.get(id)?.();
    await vi.advanceTimersByTimeAsync(1000);
  };
  taste.turn(true);
  taste.visit(VE);
  return { taste, state: useTaste.getState, sounding, bring, audio: () => FakeAudio.all.find((a) => a.src.startsWith('https://'))! };
}

describe('los 10 segundos de cada parada', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    FakeAudio.all = [];
    answers.clear();
    vi.stubGlobal('Audio', FakeAudio);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('se cortan a los 10 s aunque la raya esté detenida y el fragmento dure 30', async () => {
    const t = await walk();
    await t.bring('VE');
    expect(t.sounding()).toEqual(['VE']);
    t.audio().at(9);
    expect(t.state().status).toBe('playing');
    t.audio().at(9.9);
    await vi.advanceTimersByTimeAsync(400);
    expect(t.sounding()).toEqual([]);
    expect(t.state().status).toBe('ended');
  });

  it('detener mientras carga lo deja callado, y seguir lo hace sonar', async () => {
    const t = await walk();
    t.taste.pause();
    await t.bring('VE');
    expect(t.sounding()).toEqual([]);
    expect(t.state().status).toBe('paused');
    t.taste.resume();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.sounding()).toEqual(['VE']);
  });

  it('al girar el globo calla enseguida, y nada del país anterior se le atribuye al nuevo', async () => {
    const t = await walk();
    await t.bring('VE');
    t.taste.visit(PE, null, 500);
    expect(t.state()).toMatchObject({ of: 'PE|Chicha', taste: null });
    await vi.advanceTimersByTimeAsync(400);
    expect(t.sounding()).toEqual([]);
    // Todavía gira: no se gasta una consulta en un lugar de paso.
    expect(answers.has('PE')).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await t.bring('PE');
    expect(t.sounding()).toEqual(['PE']);
  });
});
