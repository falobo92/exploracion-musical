import type { AiProviderId } from './types';

/**
 * Qué modelo usa cada IA. Con suscripción (Claude, ChatGPT, Gemini CLI) no se paga por consulta:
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

/** Proveedores de escritorio que se eligen por nivel. */
export type TieredProvider = 'claude' | 'chatgpt' | 'gemini';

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
  gemini: [
    { id: '', label: 'Automático', hint: 'Gemini CLI elige según la pregunta' },
    { id: 'best', label: 'Pro', hint: 'El más avanzado: más lento y con menos usos diarios' },
    { id: 'balanced', label: 'Flash', hint: 'Equilibrado y rápido' },
    { id: 'fast', label: 'Flash-Lite', hint: 'El más rápido y el que más usos diarios tiene' },
  ],
};

const CLAUDE_ALIAS: Record<ModelTier, string> = { best: 'opus', balanced: 'sonnet', fast: 'haiku' };
const CODEX_EFFORT: Record<ModelTier, string> = { best: 'high', balanced: 'medium', fast: 'low' };
const GEMINI_ALIAS: Record<ModelTier, string> = { best: 'pro', balanced: 'flash', fast: 'flash-lite' };

export function isTier(value: unknown): value is ModelTier {
  return value === 'best' || value === 'balanced' || value === 'fast';
}

/** Argumentos extra para la herramienta de línea de comandos (solo valores conocidos, nunca texto libre). */
export function tierArgs(provider: TieredProvider, tier: unknown): string[] {
  if (!isTier(tier)) return [];
  if (provider === 'claude') return ['--model', CLAUDE_ALIAS[tier]];
  if (provider === 'chatgpt') return ['-c', `model_reasoning_effort=${CODEX_EFFORT[tier]}`];
  return ['-m', GEMINI_ALIAS[tier]];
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
  raw = raw.replace(/:latest$/, '').replace(/-\d{8}$/, '');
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
  return provider === 'claude' || provider === 'chatgpt' || provider === 'gemini';
}
