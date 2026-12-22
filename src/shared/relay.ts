/**
 * El puente por internet: el teléfono abre la web de Vercel y tu computador, con la misma cuenta, le contesta.
 * Ninguno llama al otro; los dos hablan con la web, que solo pasa los mensajes y los borra.
 */

/** Cada cuánto pregunta el computador si nadie usa la web. Vercel y Upstash son gratis hasta cierto uso. */
export const IDLE_WAIT = 12_000;
/** El computador late mientras trabaja; sin nada en este rato, se dio por perdido. */
export const RELAY_BEAT = 12_000;
export const RELAY_SILENCE = 36_000;

/** Lo más que viaja en una petición: la biblioteca es lo único grande y se recorta a esto. */
export const RELAY_ASK_MAX = 700_000;
export const RELAY_CHUNK = 200_000;
export const RELAY_CHUNKS = 3;

/** Lo que el computador recoge. */
export interface RelayJob {
  id: string;
  channel: string;
  args: unknown[];
}

export interface RelayWait {
  /** Alguien está usando la web: hay que volver a preguntar enseguida. */
  wanted: boolean;
  jobs: RelayJob[];
}

export interface RelayReply {
  id: string;
  /** Cuántos trozos se mandaron antes: repetir un envío no los duplica. */
  from: number;
  items: string[];
  end?: boolean;
}

export interface RelayHello {
  /** Hay un computador unido a esta cuenta. */
  paired: boolean;
  online: boolean;
  name?: string;
}

/** Lo que lee la web. `t` es un pedazo de la respuesta tal cual la escribió el computador. */
export type RelayLine = { id: string } | { n: number; t: string } | { beat: 1 } | { end: 1 } | { more: 1 } | { lost: 1 };

/** Cómo va la unión de este computador con la web. */
export interface RelayStatus {
  url: string;
  user: string;
  state: 'connecting' | 'online' | 'offline' | 'rejected';
}

export const RELAY_URL = 'https://atlas-sonico.vercel.app';
