import type { AiLimitWindow, AiLimits, AiProviderId, AiUsage } from './types';

/**
 * Cuánto gasta cada llamada y cuánto queda de tu plan, tal como lo informa cada herramienta.
 * Solo se leen datos de uso que la propia herramienta imprime o guarda en sus registros: nunca
 * credenciales.
 */

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const WINDOW_LABELS: Record<string, string> = {
  five_hour: 'Sesión de 5 horas',
  seven_day: 'Semana',
  seven_day_opus: 'Semana · Opus',
  seven_day_sonnet: 'Semana · Sonnet',
  seven_day_fable: 'Semana · Fable',
  overage: 'Uso extra',
};

function windowLabel(id: string): string {
  return WINDOW_LABELS[id] ?? id.replace(/_/g, ' ');
}

/** 0,54 → 54; 54 → 54. */
function percent(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const pct = value <= 1.5 ? value * 100 : value;
  return Math.max(0, Math.round(pct * 10) / 10);
}

/** Segundos o milisegundos desde epoch → ms. */
function epochMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return value < 1e12 ? value * 1000 : value;
}

/**
 * Claude Code (`rate_limit_event` del modo stream-json): `unifiedWindows` trae cada ventana
 * (5 horas, 7 días…) con su porcentaje usado y cuándo se reinicia.
 */
export function claudeLimits(info: unknown, at = Date.now()): AiLimits | null {
  if (!info || typeof info !== 'object') return null;
  const o = info as Record<string, unknown>;
  const windows: AiLimitWindow[] = [];
  const unified = o.unifiedWindows;
  if (unified && typeof unified === 'object') {
    for (const [id, raw] of Object.entries(unified as Record<string, unknown>)) {
      const w = (raw ?? {}) as Record<string, unknown>;
      const usedPct = percent(w.utilization);
      if (usedPct === undefined) continue;
      windows.push({ id, label: windowLabel(id), usedPct, resetsAt: epochMs(w.resetsAt), status: typeof w.status === 'string' ? w.status : undefined });
    }
  }
  if (!windows.length && typeof o.rateLimitType === 'string') {
    const usedPct = percent(o.utilization);
    if (usedPct !== undefined || o.status === 'rejected') {
      windows.push({
        id: o.rateLimitType,
        label: windowLabel(o.rateLimitType),
        usedPct: usedPct ?? 100,
        resetsAt: epochMs(o.resetsAt),
        status: typeof o.status === 'string' ? o.status : undefined,
      });
    }
  }
  return windows.length ? { provider: 'claude', at, windows: sortWindows(windows) } : null;
}

/** Tokens del evento `result` de Claude Code. */
export function claudeUsage(result: unknown): AiUsage | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const r = result as Record<string, unknown>;
  const u = (r.usage ?? {}) as Record<string, unknown>;
  const cached = num(u.cache_read_input_tokens);
  const input = num(u.input_tokens) + num(u.cache_creation_input_tokens) + cached;
  const output = num(u.output_tokens);
  if (!input && !output) return undefined;
  const cost = num(r.total_cost_usd);
  return { input, output, cached: cached || undefined, costUsd: cost || undefined };
}

function codexWindowLabel(minutes: number, fallback: string): string {
  if (minutes >= 10_000 && minutes <= 10_200) return 'Semana';
  if (minutes === 300) return 'Sesión de 5 horas';
  if (minutes >= 1400 && minutes <= 1500) return 'Día';
  if (minutes > 0) return minutes % 60 === 0 ? `${minutes / 60} horas` : `${minutes} min`;
  return fallback;
}

/**
 * Codex (`rate_limits` en los eventos `token_count` de sus registros de sesión): una ventana
 * principal (5 horas) y una secundaria (semana), con el porcentaje usado.
 */
export function codexLimits(rateLimits: unknown, at = Date.now()): AiLimits | null {
  if (!rateLimits || typeof rateLimits !== 'object') return null;
  const o = rateLimits as Record<string, unknown>;
  const windows: AiLimitWindow[] = [];
  for (const id of ['primary', 'secondary']) {
    const w = o[id] as Record<string, unknown> | null | undefined;
    if (!w || typeof w !== 'object') continue;
    const usedPct = typeof w.used_percent === 'number' ? Math.round(w.used_percent * 10) / 10 : undefined;
    if (usedPct === undefined) continue;
    const minutes = num(w.window_minutes);
    const resetsAt = epochMs(w.resets_at) ?? (typeof w.resets_in_seconds === 'number' ? at + w.resets_in_seconds * 1000 : undefined);
    windows.push({ id, label: codexWindowLabel(minutes, id === 'primary' ? 'Sesión' : 'Semana'), usedPct, resetsAt });
  }
  return windows.length ? { provider: 'chatgpt', at, windows: sortWindows(windows) } : null;
}

/** Busca el último `rate_limits` en un registro de sesión de Codex (JSONL). */
export function codexLimitsFromLog(text: string): AiLimits | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('rate_limits')) continue;
    try {
      const entry = JSON.parse(line) as Record<string, unknown>;
      const payload = (entry.payload ?? entry.msg ?? entry) as Record<string, unknown>;
      const limits = (payload.rate_limits ?? (payload.info as Record<string, unknown> | undefined)?.rate_limits) as unknown;
      const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN;
      const parsed = codexLimits(limits, Number.isFinite(at) ? at : Date.now());
      if (parsed) return parsed;
    } catch {
      // línea incompleta
    }
  }
  return null;
}

/** Tokens del evento `turn.completed` de Codex. */
export function codexUsage(usage: unknown): AiUsage | undefined {
  if (!usage || typeof usage !== 'object') return undefined;
  const u = usage as Record<string, unknown>;
  const input = num(u.input_tokens);
  const output = num(u.output_tokens) + num(u.reasoning_output_tokens);
  if (!input && !output) return undefined;
  return { input, output, cached: num(u.cached_input_tokens) || undefined };
}

/** Tokens de Antigravity CLI (`usage: { input_tokens, output_tokens, ... }`) o Gemini CLI (`stats.models.<m>.tokens`). */
export function geminiCliUsage(stats: unknown): AiUsage | undefined {
  if (!stats || typeof stats !== 'object') return undefined;
  const o = stats as Record<string, unknown>;
  // Antigravity CLI 1.x: `usage` trae input_tokens, output_tokens (incluye thinking_tokens) y cache_read_tokens.
  if ('input_tokens' in o || 'output_tokens' in o || 'total_tokens' in o) {
    const input = num(o.input_tokens);
    const output = num(o.output_tokens) || num(o.thinking_tokens);
    const cached = num(o.cache_read_tokens);
    return input || output ? { input, output, cached: cached || undefined } : undefined;
  }
  const models = (o.models ?? {}) as Record<string, unknown>;
  let input = 0;
  let output = 0;
  let cached = 0;
  for (const value of Object.values(models)) {
    const t = ((value as Record<string, unknown> | null)?.tokens ?? {}) as Record<string, unknown>;
    input += num(t.prompt) || num(t.input);
    output += num(t.candidates) + num(t.thoughts) || num(t.output);
    cached += num(t.cached);
  }
  return input || output ? { input, output, cached: cached || undefined } : undefined;
}

/**
 * Límites de cuota de Antigravity CLI (`agy usage`):
 * «Gemini Models          Weekly Limit Remaining     61%   2026-12-22 01:49 -03»
 * «Gemini Models          Five Hour Limit Remaining  37%   2026-12-20 19:38 -03»
 */
export function agyLimitsFromText(text: string, at = Date.now()): AiLimits | null {
  const windows: AiLimitWindow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
    const m = line.match(/^(Gemini Models|Claude and GPT models)\s+(Five Hour|Weekly)\s+Limit\s+Remaining\s+(\d+(?:\.\d+)?)%(?:\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+[+-]\d{2}(?::?\d{2})?))?/i);
    if (!m) continue;
    const group = /^gemini/i.test(m[1]) ? 'gemini' : 'other';
    const isFive = /five/i.test(m[2]);
    const remaining = Number(m[3]);
    if (!Number.isFinite(remaining)) continue;
    const usedPct = Math.max(0, Math.min(100, Math.round((100 - remaining) * 10) / 10));
    let resetsAt: number | undefined;
    if (m[4]) {
      // «2026-12-22 01:49 -03» → «2026-12-22T01:49:00-03:00»
      const iso = m[4].replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+([+-]\d{2})(?::?(\d{2}))?$/, (_, d, t, h, min) => `${d}T${t}:00${h}:${min ?? '00'}`);
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed)) resetsAt = parsed;
    }
    const id = `${group}_${isFive ? 'five_hour' : 'seven_day'}`;
    const baseLabel = isFive ? 'Sesión de 5 horas' : 'Semana';
    const label = group === 'gemini' ? baseLabel : `${baseLabel} · Claude/GPT`;
    windows.push({ id, label, usedPct, resetsAt, status: usedPct >= 100 ? 'rejected' : undefined });
  }
  if (!windows.length) return null;
  const geminiOnly = windows.filter((w) => w.id.startsWith('gemini_'));
  return { provider: 'gemini', at, windows: sortWindows(geminiOnly.length ? geminiOnly : windows) };
}

/** La ventana corta primero (5 horas), luego la semana. */
function sortWindows(windows: AiLimitWindow[]): AiLimitWindow[] {
  const order = (w: AiLimitWindow) => (/five|primary|5 horas/.test(`${w.id} ${w.label}`) ? 0 : /seven_day$|secondary|Semana$/.test(`${w.id} ${w.label}`) ? 1 : 2);
  return [...windows].sort((a, b) => order(a) - order(b));
}

/** Las herramientas que informan límites de tu plan. */
export function reportsLimits(provider: AiProviderId): boolean {
  return provider === 'claude' || provider === 'chatgpt' || provider === 'gemini';
}

/* ───────────────────────── Plazos y fallos de las llamadas ───────────────────────── */

/** Por qué falló una llamada a la IA (se anota en el monitor de uso). */
export type AiFailureKind = 'first' | 'idle' | 'total' | 'invalid' | 'empty' | 'error';

export const FAILURE_LABELS: Record<AiFailureKind, string> = {
  first: 'no empezó a tiempo',
  idle: 'se quedó en silencio',
  total: 'tiempo total agotado',
  invalid: 'formato inválido',
  empty: 'respuesta vacía',
  error: 'error',
};

/** Plazos de una selección de canciones; `null` = ese plazo no se aplica. */
export interface PicksBudget {
  /** Hasta el primer fragmento de texto. */
  firstMs: number | null;
  /** Silencio máximo entre fragmentos, una vez que empezó a escribir. */
  idleMs: number | null;
  /** Tope de toda la llamada. */
  totalMs: number;
}

interface BudgetSpec {
  first: number | null;
  idle: number | null;
  base: number;
  perPick: number;
  max: number;
}

/**
 * Las CLI (Claude Code, Codex, Antigravity) arrancan un proceso y piensan antes de escribir: más
 * holgura que las API. Codex y algunas sesiones de Antigravity entregan todo al final,
 * incluso en modo streaming. En esos casos solo cuenta el plazo total.
 */
const BUDGETS: Record<AiProviderId, BudgetSpec> = {
  claude: { first: 40_000, idle: 22_000, base: 70_000, perPick: 1_500, max: 145_000 },
  gemini: { first: null, idle: null, base: 90_000, perPick: 1_500, max: 145_000 },
  chatgpt: { first: null, idle: null, base: 90_000, perPick: 1_500, max: 145_000 },
  geminiKey: { first: 20_000, idle: 10_000, base: 40_000, perPick: 800, max: 120_000 },
  gateway: { first: 20_000, idle: 10_000, base: 40_000, perPick: 800, max: 120_000 },
  groq: { first: 20_000, idle: 10_000, base: 40_000, perPick: 800, max: 120_000 },
  // Los modelos gratuitos de OpenRouter a veces hacen cola o razonan antes de escribir.
  openrouter: { first: 40_000, idle: 20_000, base: 60_000, perPick: 1_200, max: 120_000 },
  mistral: { first: 20_000, idle: 10_000, base: 40_000, perPick: 800, max: 120_000 },
  deepseek: { first: 30_000, idle: 15_000, base: 50_000, perPick: 1_000, max: 120_000 },
  ollama: { first: 60_000, idle: 30_000, base: 120_000, perPick: 2_000, max: 240_000 },
};

/** Plazo duro con el que el proceso principal mata una CLI (src/main/ai.ts lo importa de aquí). */
export const RUN_TIMEOUT_MS = 150_000;
/** Ningún plazo total de la interfaz pasa de aquí: así el aviso propio llega antes que el corte del proceso. */
export const TOTAL_CAP_MS = RUN_TIMEOUT_MS - 5_000;
/** Plazo absoluto compartido para investigar una escena en la web con una CLI (sin silencio ni reintentos). */
export const SCENE_TIMEOUT_MS = 300_000;

export function sceneBudget(): PicksBudget {
  return { firstMs: null, idleMs: null, totalMs: SCENE_TIMEOUT_MS };
}

/** Las que ejecuta el proceso principal con `RUN_TIMEOUT`. */
const CLI_PROVIDERS = new Set<AiProviderId>(['claude', 'chatgpt', 'gemini']);

/** Un razonamiento alto tarda más en soltar el primer texto. */
const SLOW_EFFORT = new Set(['high', 'xhigh', 'max']);

export function picksBudget(provider: AiProviderId, count: number, effort?: string): PicksBudget {
  const spec = BUDGETS[provider];
  const extra = effort && SLOW_EFFORT.has(effort) ? 30_000 : 0;
  const asked = Math.max(5, Math.min(Math.round(count) || 20, 50));
  const totalMs = Math.min(spec.base + spec.perPick * asked + extra, spec.max, CLI_PROVIDERS.has(provider) ? TOTAL_CAP_MS : Infinity);
  return {
    firstMs: spec.first === null ? null : Math.min(spec.first + extra, totalMs - 10_000),
    idleMs: spec.idle,
    totalMs,
  };
}
