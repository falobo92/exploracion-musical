import { create } from 'zustand';
import { channelNow, stopChannel } from './channel';
import { usePlayer } from './player';
import { useUi } from './ui';

export type SleepMode = 'off' | 'minutes' | 'track';

interface SleepTimerState {
  mode: SleepMode;
  endsAt: number | null;
  remainingSec: number;
  setMinutes(minutes: 15 | 30 | 60): void;
  setEndOfTrack(): void;
  cancel(): void;
}

let intervalId: ReturnType<typeof setInterval> | undefined;
let watchedTrackId: string | null = null;
let unsubscribePlayer: (() => void) | undefined;

function clearTimers() {
  if (intervalId !== undefined) {
    clearInterval(intervalId);
    intervalId = undefined;
  }
  if (unsubscribePlayer) {
    unsubscribePlayer();
    unsubscribePlayer = undefined;
  }
  watchedTrackId = null;
}

function triggerSleep() {
  clearTimers();
  const player = usePlayer.getState();
  if (player.wants || player.state.status === 'playing' || player.state.status === 'buffering') {
    player.toggle();
  }
  stopChannel();
  useSleepTimer.setState({ mode: 'off', endsAt: null, remainingSec: 0 });
  useUi.getState().toast('Temporizador finalizado: reproducción en pausa', 'info');
}

/** Formatea la cuenta regresiva del temporizador de sueño para mostrar junto al icono. */
export function formatSleepRemaining(mode: SleepMode, remainingSec: number): string {
  if (mode === 'track') return 'Al terminar';
  if (mode !== 'minutes' || remainingSec <= 0) return '';
  const mins = Math.ceil(remainingSec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} h ${m} min` : `${h} h`;
  }
  return `${mins} min`;
}

/**
 * Temporizador de sueño global: vive fuera de Sobremesa para seguir contando aunque se cierre la vista.
 */
export const useSleepTimer = create<SleepTimerState>(() => ({
  mode: 'off',
  endsAt: null,
  remainingSec: 0,
  setMinutes: (minutes) => {
    clearTimers();
    const totalSec = minutes * 60;
    const endsAt = Date.now() + totalSec * 1000;
    useSleepTimer.setState({ mode: 'minutes', endsAt, remainingSec: totalSec });
    intervalId = setInterval(() => {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (left <= 0) {
        triggerSleep();
      } else if (left !== useSleepTimer.getState().remainingSec) {
        useSleepTimer.setState({ remainingSec: left });
      }
    }, 1000);
  },
  setEndOfTrack: () => {
    clearTimers();
    const current = usePlayer.getState().current();
    watchedTrackId = current?.id ?? null;
    useSleepTimer.setState({ mode: 'track', endsAt: null, remainingSec: 0 });
    unsubscribePlayer = usePlayer.subscribe((next, prev) => {
      const nowId = next.queue[next.index]?.id ?? null;
      const ended = next.state.status === 'ended' && prev.state.status !== 'ended';
      const changed = watchedTrackId !== null && nowId !== watchedTrackId;
      if (ended || changed) {
        triggerSleep();
      } else if (watchedTrackId === null && nowId !== null) {
        watchedTrackId = nowId;
      }
    });
  },
  cancel: () => {
    clearTimers();
    useSleepTimer.setState({ mode: 'off', endsAt: null, remainingSec: 0 });
  },
}));

/** Solo útil cuando el usuario quiere saber si hay algo activo que pausar. */
export const hasActivePlayback = () => {
  const player = usePlayer.getState();
  return Boolean(player.wants || player.state.status === 'playing' || channelNow());
};
