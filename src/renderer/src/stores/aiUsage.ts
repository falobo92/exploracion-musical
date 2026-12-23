import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AiTaskId } from '@shared/aiTasks';
import type { AiFailureKind } from '@shared/aiUsage';
import type { AiLimits, AiProviderId } from '@shared/types';

/**
 * Monitor de uso de la IA: cada llamada (tokens, duración, modelo) y los límites de tu plan que
 * informa la herramienta (Claude Code y Codex dicen qué % de tu sesión de 5 h y de tu semana llevas).
 * Todo queda en este equipo.
 */

export interface UsageEntry {
  at: number;
  provider: AiProviderId;
  model?: string;
  task: AiTaskId;
  input: number;
  output: number;
  cached?: number;
  costUsd?: number;
  ms: number;
  ok: boolean;
  /** Tiempo hasta el primer fragmento de texto (ms), si llegó alguno. */
  firstMs?: number;
  /** Por qué falló (solo si `ok` es false). */
  failure?: AiFailureKind;
}

interface UsageState {
  entries: UsageEntry[];
  limits: Partial<Record<AiProviderId, AiLimits>>;
  /** Presupuesto propio de tokens al día (0 = sin presupuesto), para ver el % diario y semanal. */
  dailyBudget: number;
  record(entry: UsageEntry): void;
  setLimits(limits: AiLimits): void;
  setBudget(tokens: number): void;
  clear(): void;
}

const KEEP_MS = 35 * 24 * 3600_000;
const MAX_ENTRIES = 4000;

export const useAiUsage = create<UsageState>()(
  persist(
    (set) => ({
      entries: [],
      limits: {},
      dailyBudget: 0,
      record: (entry) =>
        set((s) => {
          const since = Date.now() - KEEP_MS;
          return { entries: [...s.entries.filter((e) => e.at >= since), entry].slice(-MAX_ENTRIES) };
        }),
      setLimits: (limits) => set((s) => ({ limits: { ...s.limits, [limits.provider]: limits } })),
      setBudget: (dailyBudget) => set({ dailyBudget: Math.max(0, Math.round(dailyBudget) || 0) }),
      clear: () => set({ entries: [], limits: {} }),
    }),
    { name: 'atlas.aiUsage.v1' },
  ),
);

export interface UsageTotals {
  calls: number;
  failed: number;
  input: number;
  output: number;
  cached: number;
  tokens: number;
  costUsd: number;
  ms: number;
}

const EMPTY: UsageTotals = { calls: 0, failed: 0, input: 0, output: 0, cached: 0, tokens: 0, costUsd: 0, ms: 0 };

export function totals(entries: UsageEntry[]): UsageTotals {
  return entries.reduce<UsageTotals>(
    (t, e) => ({
      calls: t.calls + 1,
      failed: t.failed + (e.ok ? 0 : 1),
      input: t.input + e.input,
      output: t.output + e.output,
      cached: t.cached + (e.cached ?? 0),
      tokens: t.tokens + e.input + e.output,
      costUsd: t.costUsd + (e.costUsd ?? 0),
      ms: t.ms + e.ms,
    }),
    { ...EMPTY },
  );
}

/** Inicio del día local. */
export function startOfDay(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Tokens por día de los últimos `days` días (el último es hoy). */
export function dailySeries(entries: UsageEntry[], days = 7, now = Date.now()): Array<{ day: number; tokens: number; calls: number }> {
  const today = startOfDay(now);
  const out = Array.from({ length: days }, (_, i) => ({ day: today - (days - 1 - i) * 86_400_000, tokens: 0, calls: 0 }));
  for (const e of entries) {
    const index = Math.floor((startOfDay(e.at) - out[0].day) / 86_400_000);
    // Cambios de hora: se redondea al día más cercano.
    const slot = out[Math.max(0, Math.min(days - 1, index))];
    if (e.at >= out[0].day) {
      slot.tokens += e.input + e.output;
      slot.calls += 1;
    }
  }
  return out;
}

export const TASK_LABELS: Record<AiTaskId, string> = {
  picks: 'Selecciones',
  note: 'Notas',
  info: 'Fichas de canciones',
  ask: 'Preguntas',
  scene: 'Investigación de escena',
  places: 'Países que faltaban', leads: 'Buscar qué comprobar', doubts: 'Revisar citas',
};

/** Cuántas consultas fallaron por cada motivo (las antiguas, sin motivo, cuentan como «error»). */
export function failuresByKind(entries: UsageEntry[]): Partial<Record<AiFailureKind, number>> {
  const out: Partial<Record<AiFailureKind, number>> = {};
  for (const e of entries) {
    if (e.ok) continue;
    const kind = e.failure ?? 'error';
    out[kind] = (out[kind] ?? 0) + 1;
  }
  return out;
}
