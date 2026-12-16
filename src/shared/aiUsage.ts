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

/** Tokens de las estadísticas de Antigravity / Gemini CLI (`stats.models.<modelo>.tokens`). */
export function geminiCliUsage(stats: unknown): AiUsage | undefined {
  if (!stats || typeof stats !== 'object') return undefined;
  const models = ((stats as Record<string, unknown>).models ?? {}) as Record<string, unknown>;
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

/** La ventana corta primero (5 horas), luego la semana. */
function sortWindows(windows: AiLimitWindow[]): AiLimitWindow[] {
  const order = (w: AiLimitWindow) => (/five|primary|5 horas/.test(`${w.id} ${w.label}`) ? 0 : /seven_day$|secondary|Semana$/.test(`${w.id} ${w.label}`) ? 1 : 2);
  return [...windows].sort((a, b) => order(a) - order(b));
}

/** Las herramientas que informan límites de tu plan. */
export function reportsLimits(provider: AiProviderId): boolean {
  return provider === 'claude' || provider === 'chatgpt';
}
