/**
 * El sonido de los fragmentos. Hay un solo audio, a propósito: con dos que se cruzaban, un cambio rápido dejaba
 * sonando el anterior. Aquí uno se apaga del todo y recién entonces empieza el otro.
 */
export interface FadeAudio {
  src: string;
  volume: number;
  play(): Promise<void>;
  pause(): void;
}

export interface FaderDeps {
  audio(): FadeAudio;
  /** Llama a `step` con los milisegundos pasados hasta que devuelve `false`. Devuelve cómo pararlo. */
  frames(step: (elapsed: number) => boolean): () => void;
  /** Un sonido mudo, para desbloquear el audio en Safari dentro del toque. */
  silence(): string;
}

export const FADE_OUT = 280;
const IN = 500;

export function createFader({ audio, frames, silence }: FaderDeps) {
  let only: FadeAudio | undefined;
  let level = 1;
  let sounding = false;
  let cancel: (() => void) | undefined;
  /** Cambia en cada orden: lo que se pidió antes y contesta tarde ya no manda. */
  let turn = 0;
  const player = () => (only ??= audio());

  /** Termina al llegar o cuando otra orden la interrumpe. */
  function ramp(to: number, ms: number): Promise<void> {
    cancel?.();
    const a = player();
    const from = a.volume;
    return new Promise((done) => {
      const halt = frames((elapsed) => {
        const t = Math.min(1, elapsed / ms);
        a.volume = from + (to - from) * t;
        if (t < 1) return true;
        cancel = undefined;
        done();
        return false;
      });
      cancel = () => {
        halt();
        cancel = undefined;
        done();
      };
    });
  }

  async function quiet(mine: number): Promise<void> {
    if (!sounding) return;
    await ramp(0, FADE_OUT);
    if (mine !== turn) return;
    player().pause();
    sounding = false;
  }

  return {
    unlock(): void {
      const a = player();
      if (sounding) return;
      a.src = silence();
      void a.play().catch(() => undefined);
    },
    /** `false`: el navegador no lo dejó sonar. */
    async play(url: string, volume: number): Promise<boolean> {
      const mine = ++turn;
      level = volume;
      await quiet(mine);
      if (mine !== turn) return true;
      const a = player();
      a.src = url;
      a.volume = 0;
      sounding = true;
      try {
        await a.play();
      } catch {
        if (mine !== turn) return true;
        sounding = false;
        return false;
      }
      if (mine === turn) void ramp(level, IN);
      return true;
    },
    pause(): void {
      turn++;
      cancel?.();
      only?.pause();
      sounding = false;
    },
    async resume(): Promise<void> {
      turn++;
      cancel?.();
      const a = player();
      a.volume = level;
      sounding = true;
      await a.play().catch(() => undefined);
    },
    stop(): Promise<void> {
      return quiet(++turn);
    },
    /** Calla ya, sin fundido. */
    kill(): void {
      turn++;
      cancel?.();
      only?.pause();
      sounding = false;
    },
    setVolume(volume: number): void {
      level = volume;
      if (only && sounding && !cancel) only.volume = volume;
    },
  };
}
