/**
 * Árbitro único de sonido: cuando una fuente empieza a sonar (YouTube, fragmentos de 30 s,
 * fragmentos de 10 s del mapa limpio, radio en vivo o Internet Archive), detiene la anterior
 * para que nunca suenen dos audios a la vez.
 */

export type AudioOwner = 'player' | 'pocket' | 'taste' | 'radio' | 'archive' | 'clip';

/** Cuántas veces se ha pedido sonar: quien esperaba una respuesta sabe así si entretanto empezó otra cosa. */
let turns = 0;
export const audioTurns = (): number => turns;

let current: { owner: AudioOwner; stop: () => void } | null = null;

/** Toma el turno de audio. Si había otra fuente activa, le pide detenerse. */
export function claimAudio(owner: AudioOwner, stop: () => void): void {
  turns++;
  const previous = current;
  current = { owner, stop };
  if (previous && previous.owner !== owner) {
    try {
      previous.stop();
    } catch {
      // Un fallo al detener la fuente anterior no bloquea la nueva.
    }
  }
}

/** Libera el turno solo si sigue perteneciendo a quien lo pide. */
export function releaseAudio(owner: AudioOwner): void {
  if (current?.owner === owner) current = null;
}

export function currentAudioOwner(): AudioOwner | null {
  return current?.owner ?? null;
}
