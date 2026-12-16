import type { AiProviderId } from './types';

/**
 * Qué modelo usa cada IA. Con suscripción (Claude, ChatGPT) no se paga por consulta:
 * el modelo más avanzado escribe mejor, pero tarda más y gasta antes el límite de uso del plan.
 * Se eligen por nivel y no por nombre exacto, porque los nombres cambian cada pocos meses y cada
 * herramienta sabe cuál es hoy su «Opus», su «Pro» o su razonamiento «alto».
 */
export type ModelTier = 'best' | 'balanced' | 'fast';

export interface TierChoice {
  id: '' | ModelTier;
  label: string;
  hint: string;
}

/** Proveedores de escritorio que se eligen por nivel (Gemini, con Antigravity, elige de tu lista de modelos). */
export type TieredProvider = 'claude' | 'chatgpt';

export const TIER_CHOICES: Record<TieredProvider, TierChoice[]> = {
  claude: [
    { id: '', label: 'Automático', hint: 'El que tengas por defecto en Claude Code' },
    { id: 'best', label: 'Opus', hint: 'El más avanzado: escribe mejor, tarda más y gasta tu límite más rápido' },
    { id: 'balanced', label: 'Sonnet', hint: 'Equilibrado entre calidad y rapidez' },
    { id: 'fast', label: 'Haiku', hint: 'El más rápido; casi no gasta tu límite' },
  ],
  chatgpt: [
    { id: '', label: 'Automático', hint: 'El modelo y el razonamiento que tengas en Codex' },
    { id: 'best', label: 'Pensar a fondo', hint: 'Razonamiento alto: mejor nota, más lento y gasta más de tu límite' },
    { id: 'balanced', label: 'Normal', hint: 'Razonamiento medio' },
    { id: 'fast', label: 'Rápido', hint: 'Razonamiento bajo: responde antes y gasta menos' },
  ],
};

const CLAUDE_ALIAS: Record<ModelTier, string> = { best: 'opus', balanced: 'sonnet', fast: 'haiku' };
const CODEX_EFFORT: Record<ModelTier, string> = { best: 'high', balanced: 'medium', fast: 'low' };

export function isTier(value: unknown): value is ModelTier {
  return value === 'best' || value === 'balanced' || value === 'fast';
}

/** Argumentos extra para la herramienta de línea de comandos (solo valores conocidos, nunca texto libre). */
export function tierArgs(provider: TieredProvider, tier: unknown): string[] {
  if (!isTier(tier)) return [];
  if (provider === 'claude') return ['--model', CLAUDE_ALIAS[tier]];
  return ['-c', `model_reasoning_effort=${CODEX_EFFORT[tier]}`];
}

/**
 * Modelos que lista `agy models` (Antigravity CLI): identificadores como «gemini-3.1-pro-high» o
 * «claude-sonnet-5-5-low». Se toman del texto, sea tabla o JSON; los nombres «bonitos» se ignoran.
 */
export function parseAgyModels(text: string): string[] {
  const found = text.match(/\b(?:gemini|claude|gpt)(?:[-.][a-z0-9]+)+\b/g) ?? [];
  return [...new Set(found)].slice(0, 24);
}

const EFFORTS: Record<string, string> = { none: 'sin pensar', minimal: 'mínimo', low: 'rápido', medium: 'normal', high: 'a fondo', xhigh: 'muy a fondo', max: 'máximo' };

/** El nivel de esfuerzo al final de un identificador de Antigravity («…-high» → «a fondo»). */
export function effortLabel(id: string): string | undefined {
  const level = id.match(/-(none|minimal|low|medium|high|xhigh|max)$/)?.[1];
  return level ? EFFORTS[level] : undefined;
}

/** Familia de un modelo de Gemini por su id (para elegir el mejor de cada una). */
export function geminiFamily(id: string): ModelTier | null {
  if (/flash-lite|flash-8b/.test(id)) return 'fast';
  if (/flash/.test(id)) return 'balanced';
  if (/pro/.test(id)) return 'best';
  return null;
}

const UPPER = new Set(['gpt', 'ai']);

/**
 * Nombre legible de un modelo: «claude-opus-5-5» → «Claude Opus 5.5»,
 * «gemini-3.1-pro-preview» → «Gemini 3.1 Pro (vista previa)», «gpt-5.6-terra» → «GPT-5.6 Terra».
 */
export function modelLabel(id: string | undefined): string | undefined {
  if (!id) return undefined;
  let raw = id.trim().replace(/^models\//, '').replace(/^[a-z]+\//, '');
  if (!raw) return undefined;
  raw = raw.replace(/:latest$/, '').replace(/-\d{8}$/, '').replace(/-(none|minimal|low|medium|high|xhigh|max)$/, '');
  const isPreview = /-(preview|exp)(-[\w.-]+)?$/.test(raw);
  raw = raw.replace(/-(preview|exp)(-[\w.-]+)?$/, '');
  if (/^gpt-/i.test(raw)) {
    const [, ver, rest] = raw.match(/^gpt-([\d.]+)(?:-(.*))?$/i) ?? [];
    if (ver) return `GPT-${ver}${rest ? ` ${rest.split('-').map(cap).join(' ')}` : ''}`;
  }
  // Versiones con guion («opus-5-5») pasan a punto («Opus 5.5»).
  const words = raw.replace(/(\d+)-(\d+)(?=$|-)/g, '$1.$2').split(/[-_]/).filter(Boolean);
  const label = words.map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : /^[a-z]/.test(w) ? cap(w) : w)).join(' ');
  return `${label.replace(/Flash Lite/, 'Flash-Lite')}${isPreview ? ' (vista previa)' : ''}`;
}

function cap(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}

/** Proveedores para los que se elige por nivel en el escritorio. */
export function isTiered(provider: AiProviderId): provider is TieredProvider {
  return provider === 'claude' || provider === 'chatgpt';
}

/** El texto útil de un error, aunque venga envuelto en JSON («{"error":{"message":"…"}}»). */
export function readableDetail(detail: string): string {
  const text = detail.trim();
  const messages = [...text.matchAll(/"(?:message|detail)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => {
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  });
  const best = messages.filter((m) => !/^\s*[{[]/.test(m)).pop();
  return (best ?? text).replace(/\s+/g, ' ').trim();
}

/** El modelo que tu plan de ChatGPT no incluye, según el error de Codex; null si el error es otro. */
export function rejectedModel(detail: string): string | null {
  if (!/model_not_found|not_in_accessible_catalog|not supported when using Codex with a ChatGPT account/i.test(detail)) return null;
  return detail.match(/The '([^']+)' model/)?.[1] ?? '';
}
