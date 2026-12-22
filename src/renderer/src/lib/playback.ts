import type { PlayerState, Track } from '@shared/types';

/**
 * Qué suena, qué sigue y por qué. Todo lo que se ve (la barra, el panel, las filas, el globo) y lo que
 * el reproductor hace al terminar una canción sale de aquí: así nunca se contradicen.
 */

export type Phase = 'idle' | 'finding' | 'loading' | 'playing' | 'paused';
export type RepeatMode = 'off' | 'all' | 'one';

/** Lo que hace falta saber del reproductor para responder. */
export interface Playing {
  queue: Track[];
  index: number;
  /** Canciones que vienen porque las añadiste tú: van antes que el resto de la lista. */
  mine: string[];
  repeat: RepeatMode;
  state: PlayerState;
  resolving: boolean;
  /** Si quieres que suene. El reproductor tarda en obedecer; esto no. */
  wants: boolean;
}

export const nowOf = (s: Pick<Playing, 'queue' | 'index'>): Track | null => s.queue[s.index] ?? null;

/** Qué pasa de verdad con la canción elegida. `state` siempre habla de ella, nunca de la anterior. */
export function phaseOf(s: Pick<Playing, 'queue' | 'index' | 'state' | 'resolving' | 'wants'>): Phase {
  const { status } = s.state;
  if (!nowOf(s) || (!s.resolving && (status === 'idle' || status === 'ended' || status === 'error'))) return 'idle';
  if (!s.wants) return 'paused';
  if (s.resolving) return 'finding';
  return status === 'playing' ? 'playing' : 'loading';
}

export interface Next {
  /** Falta si seguirá la radio (aún no se sabe cuál) o si no sigue nada. */
  track: Track | null;
  why: 'mine' | 'list' | 'repeat-one' | 'repeat-all' | 'radio' | 'end';
}

/** Lo que sonará después. Con `skip`, si pulsas «Siguiente»: repetir una no te deja en la misma. */
export function upNext(s: Pick<Playing, 'queue' | 'index' | 'mine' | 'repeat'>, radio: boolean, skip = false): Next {
  const now = nowOf(s);
  if (now && s.repeat === 'one' && !skip) return { track: now, why: 'repeat-one' };
  const next = s.queue[s.index + 1];
  if (next) return { track: next, why: s.mine.includes(next.id) ? 'mine' : 'list' };
  if (s.repeat === 'all' && s.queue.length) return { track: s.queue[0], why: 'repeat-all' };
  return { track: null, why: radio && now ? 'radio' : 'end' };
}

export interface QueueSection {
  mine: boolean;
  items: Array<{ track: Track; index: number }>;
}

/** Lo que viene, en el orden exacto en que sonará, separando lo que añadiste tú de lo que trae la lista. */
export function upcomingSections(s: Pick<Playing, 'queue' | 'index' | 'mine'>): QueueSection[] {
  const mine = new Set(s.mine);
  const sections: QueueSection[] = [];
  for (let index = s.index + 1; index < s.queue.length; index++) {
    const track = s.queue[index];
    const own = mine.has(track.id);
    const last = sections.at(-1);
    if (last?.mine === own) last.items.push({ track, index });
    else sections.push({ mine: own, items: [{ track, index }] });
  }
  return sections;
}
