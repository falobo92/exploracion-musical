/**
 * Red con pulso para YouTube. Una búsqueda entera son unas treinta consultas y con tu IA más del doble;
 * lanzadas de golpe, YouTube deja de contestar a esa conexión. Aquí salen de a pocas y, cuando pide una
 * pausa, se respeta: lo que llega entretanto falla al momento, sin hacer cola ni alargar el castigo.
 */
export interface PaceOptions {
  /** Consultas a la vez. */
  max?: number;
  /** Primera pausa; se dobla mientras siga frenando. */
  pauseMs?: number;
  maxPauseMs?: number;
  /** ¿Esta respuesta es YouTube frenando? Con sesión, un 403 es una cookie vencida. */
  blocked?: (status: number) => boolean;
}

/** Con el mismo texto que un 429 de verdad: quien llama ya sabe qué hacer con él. */
export class PausedError extends Error {
  constructor(readonly retryAt: number) {
    super('Request failed with status code 429 (en pausa)');
    this.name = 'PausedError';
  }
}

const SILENT_BEFORE_PAUSE = 3;

export function paced(fetchFn: typeof fetch, options: PaceOptions = {}): typeof fetch {
  const { max = 6, pauseMs = 15_000, maxPauseMs = 5 * 60_000, blocked = (status) => status === 429 } = options;
  let active = 0;
  let until = 0;
  let strikes = 0;
  let silent = 0;
  /** Tras una pausa pasa una sola, a ver si ya contesta. */
  let trying = false;
  const waiting: Array<() => void> = [];

  const room = () => active < (trying ? 1 : max);
  const wake = () => { while (waiting.length && room()) { active++; waiting.shift()!(); } };
  const pause = (ms: number) => {
    // Las que ya iban en camino reciben el mismo aviso: es un solo frenazo, no uno por consulta.
    const again = Date.now() < until;
    until = Math.max(until, Date.now() + Math.min(maxPauseMs, again ? ms : Math.max(ms, pauseMs * 2 ** strikes)));
    if (!again) strikes = Math.min(strikes + 1, 8);
    silent = 0;
    trying = true;
    // Quienes esperaban turno se enteran ya, en vez de chocar uno tras otro.
    for (const go of waiting.splice(0)) { active++; go(); }
  };
  const check = () => { if (Date.now() < until) throw new PausedError(until); };

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    check();
    if (room()) active++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      check();
      const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      let response: Response;
      try {
        response = await fetchFn(input, init);
      } catch (error) {
        // Sin respuesta varias veces seguidas: también es una forma de frenar. Que cancele quien pidió, no.
        if (!caller?.aborted && /^(?:Timeout|Abort)Error$/.test((error as Error)?.name) && ++silent >= SILENT_BEFORE_PAUSE) pause(0);
        throw error;
      }
      if (blocked(response.status)) pause((Number(response.headers.get('retry-after')) || 0) * 1000);
      else if (response.ok && Date.now() >= until) {
        strikes = 0;
        silent = 0;
        trying = false;
      }
      return response;
    } finally {
      active--;
      wake();
    }
  }) as typeof fetch;
}
