import { parsePicks, type AiJob } from '@shared/aiTasks';
import { bestRecording } from '@shared/trackMatch';
import type { AiPick, AiRunResult, Track } from '@shared/types';

/**
 * Comparar las IA con las mismas peticiones. Lo que se mide es lo que se puede comprobar: cuántas
 * de las canciones que propone existen en YouTube Music (las otras son inventadas o no están).
 */

export const BENCH_REQUESTS = [
  'cumbia psicodélica peruana de los 70',
  'rock tuareg del Sahara',
  'punk escocés',
  'city pop japonés poco conocido',
  'música etíope de los 70',
  'folclor de la Patagonia',
];

export interface BenchResult {
  /** Peticiones que respondió (de las de BENCH_REQUESTS). */
  answered: number;
  proposed: number;
  found: number;
  /** Tiempo medio por respuesta. */
  ms: number;
  model?: string;
  error?: string;
}

export interface BenchTools {
  ask(job: AiJob, signal?: AbortSignal): Promise<AiRunResult>;
  search(query: string): Promise<Track[]>;
}

export const benchJob = (text: string): AiJob => ({ task: 'picks', input: { text, popularity: 'any', count: 20 } });

async function exists(pick: AiPick, tools: BenchTools): Promise<boolean> {
  const results = await tools.search(`${pick.artist} ${pick.title}`).catch(() => []);
  return Boolean(bestRecording(results, pick.artist, pick.title));
}

export async function benchProvider(tools: BenchTools, onStep?: (done: number, partial: BenchResult) => void, signal?: AbortSignal): Promise<BenchResult> {
  const result: BenchResult = { answered: 0, proposed: 0, found: 0, ms: 0 };
  let time = 0;
  for (const [i, text] of BENCH_REQUESTS.entries()) {
    if (signal?.aborted) break;
    try {
      const answer = await tools.ask(benchJob(text), signal);
      const picks = parsePicks(answer.text).picks;
      result.answered++;
      result.model = answer.model ?? result.model;
      time += answer.ms;
      result.ms = Math.round(time / result.answered);
      // De a cuatro: comprobar de una en una tarda demasiado y todas a la vez molesta a YouTube.
      for (let at = 0; at < picks.length && !signal?.aborted; at += 4) {
        const group = picks.slice(at, at + 4);
        const found = await Promise.all(group.map((p) => exists(p, tools)));
        result.proposed += group.length;
        result.found += found.filter(Boolean).length;
      }
    } catch (error) {
      if (signal?.aborted) break;
      result.error = error instanceof Error ? error.message : String(error);
      // Sin clave o sin cupo no tiene sentido seguir gastando intentos.
      if (/clave|cupo|cuota|saldo/i.test(result.error)) break;
    }
    onStep?.(i + 1, { ...result });
  }
  return result;
}
