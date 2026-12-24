import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { provenCountry } from '@/lib/passport';
import { SYNC_HISTORY } from '@/lib/librarySync';
import { historyFull, useLibrary, type HistoryEntry } from './library';

interface FirstHeard {
  firsts: Record<string, number>;
  /** Falso si al historial ya le faltaba algo cuando se empezó a anotar, o si llegó recortado de otro equipo. */
  whole?: boolean;
}

/**
 * Cuándo sonó por primera vez cada país, para los visados del pasaporte. El historial solo guarda las últimas mil
 * escuchas: aquí queda la fecha de las que suelta. Vive en este equipo, fuera de lo que se sincroniza.
 */
export const useFirstHeard = create<FirstHeard>()(persist((): FirstHeard => ({ firsts: {} }), { name: 'atlas.firstHeard.v1' }));

interface Heard {
  history: HistoryEntry[];
  artistCountry: Record<string, string>;
  historyClearedAt: number;
}

/** Las fechas tras un cambio del historial: suma lo que se cayó por el final y olvida lo que se vació. */
export function firstsAfter(firsts: Record<string, number>, before: Heard, now: Heard): Record<string, number> {
  let next = firsts;
  const kept = Object.entries(firsts).filter(([, at]) => at > now.historyClearedAt);
  if (kept.length < Object.keys(firsts).length) next = Object.fromEntries(kept);
  const oldest = now.history[now.history.length - 1]?.playedAt;
  // Sin estar lleno, lo que falta lo quitó la persona.
  if (oldest === undefined || !historyFull(now.history)) return next;
  for (let i = before.history.length - 1; i >= 0 && before.history[i].playedAt < oldest; i--) {
    const { track, playedAt } = before.history[i];
    const code = provenCountry(track, now.artistCountry);
    if (!code || playedAt <= now.historyClearedAt || (next[code] ?? Infinity) <= playedAt) continue;
    if (next === firsts) next = { ...firsts };
    next[code] = playedAt;
  }
  return next;
}

/** ¿Se conoce todo lo escuchado, o falta lo más viejo? Los otros equipos solo mandan sus últimas 500 escuchas. */
export function wholeAfter(whole: boolean | undefined, before: Heard | undefined, now: Heard): boolean {
  if (!now.history.length) return true;
  if (whole === undefined || !before) return whole ?? now.history.length < SYNC_HISTORY;
  // Varias de golpe son las de otro equipo; las propias llegan de a una.
  return whole && !(now.history.length >= SYNC_HISTORY && now.history.length - before.history.length > 1);
}

let watching = false;
/** Desde que arranca la app: una escucha que se cae sin anotarla ya no se recupera. */
export function watchFirstHeard(): void {
  if (watching) return;
  watching = true;
  const start = useFirstHeard.getState().whole;
  const whole = wholeAfter(start, undefined, useLibrary.getState());
  if (whole !== start) useFirstHeard.setState({ whole });
  useLibrary.subscribe((now, before) => {
    if (now.history === before.history && now.historyClearedAt === before.historyClearedAt) return;
    const known = useFirstHeard.getState();
    const next = { firsts: firstsAfter(known.firsts, before, now), whole: wholeAfter(known.whole, before, now) };
    if (next.firsts !== known.firsts || next.whole !== known.whole) useFirstHeard.setState(next);
  });
}
