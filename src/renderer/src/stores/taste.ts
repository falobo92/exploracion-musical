import { create } from 'zustand';
import type { Years } from '@shared/searchIntent';
import { createFader, FADE_OUT } from '@/lib/fader';
import { warmCoverTint } from '@/lib/coverTint';
import { pauseHere } from '@/lib/keepListening';
import { findTaste, TASTE, type Taste, type TasteOf } from '@/lib/taste';
import { bridge } from '@/platform/bridge';
import { claimAudio, releaseAudio } from '@/lib/audioFocus';
import { silence } from '@/lib/silence';
import { usePlayer } from './player';
import { usePocket } from './pocket';
import { useSettings } from './settings';

/** La app propia del teléfono solo deja sonar a su reproductor. */
export const canTaste = !bridge.player.queue;

interface TasteStore {
  /** Si cada parada suena. */
  on: boolean;
  /** Qué pasa con la parada actual. `ended`: ya sonaron sus 10 s; `none`: no hay fragmento; `blocked`: el navegador pide un toque. */
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'none' | 'blocked';
  taste: Taste | null;
  /** De qué parada es lo que se cuenta aquí, como la escribe `tasteKey`. */
  of: string;
  /** La carátula que pone el color. Entre una parada y otra sigue la anterior: el acento no parpadea. */
  art?: string;
  /** Dentro de un toque: enciende o apaga el sonido del paseo. */
  turn(on: boolean): void;
  /** La parada en la que se está. Con el sonido encendido, la anterior calla ya y esta suena tras `wait` ms. */
  visit(of: TasteOf, years?: Years | null, wait?: number): void;
  /** La siguiente, para que no haya que esperarla. `false`: de esa no hay nada que oír. */
  prepare(of: TasteOf, years?: Years | null): Promise<boolean>;
  pause(): void;
  resume(): void;
  /** Se sale del paseo: calla y deja sonando lo que sonaba antes. */
  leave(resume?: boolean): void;
}

export const tasteKey = (of: TasteOf) => `${of.id}|${of.style}`;

const fader = createFader({
  silence,
  audio: () => {
    const audio = Object.assign(new Audio(), { preload: 'auto' });
    // El corte lo pone el sonido y no la raya: con la raya detenida, el fragmento de Apple seguiría hasta sus 30 s.
    const finish = () => {
      if (useTaste.getState().status !== 'playing') return;
      useTaste.setState({ status: 'ended' });
      void fader.stop();
    };
    audio.addEventListener('timeupdate', () => { if (audio.currentTime * 1000 >= TASTE - FADE_OUT) finish(); });
    audio.addEventListener('ended', finish);
    return audio;
  },
  frames: (step) => {
    const start = performance.now();
    // Un reloj y no `requestAnimationFrame`: con la ventana tapada, el sonido también tiene que irse.
    const timer = setInterval(() => { if (!step(performance.now() - start)) clearInterval(timer); }, 30);
    return () => clearInterval(timer);
  },
});
/** Solo descarga el siguiente fragmento; nunca suena. */
let loader: HTMLAudioElement | undefined;

/** Lo que se espera un fragmento antes de seguir sin él. */
const PATIENCE = 6000;

const keyOf = (of: TasteOf, years?: Years | null) => `${tasteKey(of)}|${years ? `${years.from}-${years.to}` : ''}`;
const loud = () => {
  const { volume, muted } = useSettings.getState();
  return muted ? 0 : volume / 100;
};

let ready = new Map<string, Promise<Taste | null>>();
const heard = new Set<string>();
let here: { of: TasteOf; years?: Years | null } | null = null;
let visitId = 0;
/** El paseo está detenido: lo que llegue espera sin sonar. */
let held = false;
/** Lo que sonaba al encender el sonido se retoma al salir. */
let interrupted = false;

function ask(of: TasteOf, years?: Years | null): Promise<Taste | null> {
  const key = keyOf(of, years);
  let found = ready.get(key);
  if (!found) {
    found = findTaste(bridge, of, { years, skip: heard }).catch(() => null);
    ready.set(key, found);
    // Bastan la actual, la siguiente y la anterior.
    if (ready.size > 6) ready = new Map([...ready].slice(-6));
  }
  return found;
}

export const useTaste = create<TasteStore>((set, get) => {
  async function start(wait = 0): Promise<void> {
    if (!here) return;
    const id = ++visitId;
    const { of, years } = here;
    set({ status: 'loading', taste: null, of: tasteKey(of) });
    // El anterior se va en cuanto se deja su parada, haya o no con qué seguir.
    void fader.stop();
    if (wait) {
      await new Promise((done) => setTimeout(done, wait));
      if (id !== visitId || !get().on) return;
    }
    const taste = await Promise.race([ask(of, years), new Promise<null>((done) => setTimeout(done, PATIENCE, null))]);
    if (id !== visitId || !get().on) return;
    if (!taste) return set({ status: 'none', art: undefined });
    if (held) return set({ status: 'paused', taste, art: taste.song.art });
    const played = await fader.play(taste.song.url, loud());
    if (id !== visitId || !get().on) return;
    // Se detuvo mientras entraba: queda listo para empezar, no a medias.
    if (played && held) return set({ status: 'paused', taste, art: taste.song.art });
    if (played) heard.add(taste.song.url);
    set(played ? { status: 'playing', taste, art: taste.song.art } : { status: 'blocked', on: false, art: undefined });
  }
  return {
    on: false,
    status: 'idle',
    taste: null,
    of: '',
    turn: (on) => {
      if (on === get().on) return;
      set({ on });
      useSettings.getState().set({ roamSound: on });
      if (!on) {
        visitId++;
        void fader.stop();
        releaseAudio('taste');
        return set({ status: 'idle', taste: null, art: undefined });
      }
      fader.unlock();
      held = false;
      // Antes de tomar el turno, que ya detiene la canción.
      const playing = usePlayer.getState().wants;
      // Otra cosa que suena lo aparta, pero no apaga el ajuste: eso solo lo hace su botón.
      claimAudio('taste', () => {
        if (get().on) get().leave(false);
      });
      if (usePocket.getState().active) usePocket.getState().close();
      if (playing) {
        interrupted = true;
        pauseHere();
      }
      void start();
    },
    visit: (of, years, wait) => {
      const same = here && keyOf(here.of, here.years) === keyOf(of, years);
      here = { of, years };
      // Pedir otra vez lo que ya suena no lo empieza de nuevo.
      if (get().on && !(same && ['loading', 'playing', 'paused', 'ended'].includes(get().status))) void start(wait);
    },
    prepare: async (of, years) => {
      if (!get().on) return true;
      const taste = await ask(of, years);
      if (!taste) return false;
      if (taste.song.art) {
        new Image().src = taste.song.art;
        void warmCoverTint(taste.song.art);
      }
      loader ??= Object.assign(new Audio(), { preload: 'auto', muted: true });
      loader.src = taste.song.url;
      return true;
    },
    pause: () => {
      held = true;
      const { status } = get();
      if (status !== 'playing' && status !== 'loading') return;
      fader.pause();
      if (status === 'playing') set({ status: 'paused' });
    },
    resume: () => {
      const was = held;
      held = false;
      // Lo que estaba entrando se cortó: hay que pedirlo de nuevo.
      if (was && get().status === 'loading') return void start();
      if (get().status !== 'paused') return;
      // Se detuvo antes de que llegara a sonar.
      if (!heard.has(get().taste?.song.url ?? '')) return void start();
      set({ status: 'playing' });
      void fader.resume();
    },
    leave: (resume = true) => {
      visitId++;
      // Apartado por otra fuente, el lugar sigue siendo este: volver a encenderlo empieza aquí.
      if (resume) here = null;
      held = false;
      void fader.stop();
      releaseAudio('taste');
      set({ on: false, status: 'idle', taste: null, art: undefined });
      const player = usePlayer.getState();
      if (interrupted && resume && !player.wants && player.current()) player.toggle();
      interrupted = false;
    },
  };
});

usePlayer.subscribe((s, before) => {
  // Se pidió oír algo entero: el fragmento se aparta. Nunca suenan los dos.
  if (s.wants && !before.wants && useTaste.getState().on) useTaste.getState().leave(false);
});
usePocket.subscribe((s, before) => {
  if (s.active && !before.active && useTaste.getState().on) useTaste.getState().leave(false);
});
useSettings.subscribe((s, before) => {
  if (s.volume !== before.volume || s.muted !== before.muted) fader.setVolume(loud());
});

// Al recargarse este módulo mientras se programa, el audio del anterior seguiría sonando debajo del nuevo.
import.meta.hot?.dispose(() => {
  fader.kill();
  loader?.removeAttribute('src');
});
