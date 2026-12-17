import type { AiChoice } from './aiTasks';
import { DEFAULT_GATEWAY_MODEL, GATEWAY_MODELS, type AiProviderId } from './types';

/**
 * Modelo y nivel de razonamiento, igual para todas las IA. Cada herramienta los entiende a su
 * manera (alias de Claude Code, `-m` y `model_reasoning_effort` de Codex, el sufijo «-high» de
 * Antigravity, `think` de Ollama, `thinkingLevel` de Gemini…), pero en la app se eligen igual.
 * Solo se aceptan valores conocidos: nunca texto libre en la línea de comandos.
 */

export interface Choice {
  id: string;
  label: string;
  hint?: string;
}

export const AUTO = '';

/** Niveles de razonamiento, con el mismo nombre en todas las IA. */
const EFFORT_INFO: Record<string, Choice> = {
  '': { id: '', label: 'Automático', hint: 'El que use la herramienta por defecto' },
  off: { id: 'off', label: 'Sin razonar', hint: 'Responde de inmediato' },
  on: { id: 'on', label: 'Razonar', hint: 'Piensa antes de responder: más lento' },
  minimal: { id: 'minimal', label: 'Mínimo', hint: 'Casi sin pensar: lo más rápido' },
  low: { id: 'low', label: 'Bajo', hint: 'Rápido y gasta poco: recomendado para explorar' },
  medium: { id: 'medium', label: 'Medio', hint: 'Equilibrio entre precisión y rapidez' },
  high: { id: 'high', label: 'Alto', hint: 'Piensa más: algo más preciso y bastante más lento' },
  xhigh: { id: 'xhigh', label: 'Muy alto', hint: 'Mucho más lento y gasta más de tu límite' },
  max: { id: 'max', label: 'Máximo', hint: 'Lo más lento y lo que más gasta' },
};

export function effortInfo(id: string | undefined): Choice {
  return EFFORT_INFO[id ?? ''] ?? { id: id ?? '', label: id ?? '' };
}

const CLAUDE_MODELS: Choice[] = [
  { id: '', label: 'Automático', hint: 'El que tengas por defecto en Claude Code' },
  { id: 'fable', label: 'Fable', hint: 'El más avanzado: escribe mejor, tarda más y gasta tu límite más rápido' },
  { id: 'opus', label: 'Opus', hint: 'Muy capaz y más lento' },
  { id: 'sonnet', label: 'Sonnet', hint: 'Rápido y con buen conocimiento musical (recomendado)' },
  { id: 'haiku', label: 'Haiku', hint: 'El más rápido; sabe menos de rarezas' },
];

const EFFORTS: Partial<Record<AiProviderId, string[]>> = {
  claude: ['', 'low', 'medium', 'high', 'xhigh', 'max'],
  chatgpt: ['', 'minimal', 'low', 'medium', 'high'],
  geminiKey: ['', 'low', 'high'],
  gateway: ['', 'low', 'medium', 'high'],
};

/** Lo recomendado para cada IA: rápido, porque explorar pide muchas respuestas. */
export const DEFAULT_CHOICES: Record<AiProviderId, Required<AiChoice>> = {
  claude: { model: 'sonnet', effort: 'low' },
  chatgpt: { model: '', effort: 'low' },
  gemini: { model: '', effort: 'low' },
  ollama: { model: '', effort: 'off' },
  geminiKey: { model: '', effort: 'low' },
  gateway: { model: DEFAULT_GATEWAY_MODEL, effort: '' },
};

/** Lo que una IA sabe de sí misma para armar las listas (su id y los modelos que informa). */
export interface ProviderModels {
  id: AiProviderId;
  models?: string[];
}

/** Modelos para elegir. El primero de cada lista es «Automático» (salvo en la IA de Vercel). */
export function modelChoices(provider: ProviderModels): Choice[] {
  const models = provider.models ?? [];
  switch (provider.id) {
    case 'claude':
      return CLAUDE_MODELS;
    case 'chatgpt':
      return [
        { id: '', label: 'Automático', hint: 'El modelo que tengas configurado en Codex' },
        ...models.slice(0, 12).map((m) => ({ id: m, label: modelLabel(m) ?? m, hint: `Usa «${m}» con tu cuenta de ChatGPT` })),
      ];
    case 'gemini': {
      const bases = [...new Set(models.map((m) => splitAgyModel(m).base))];
      return [
        { id: '', label: 'Automático', hint: 'El modelo que Antigravity use por defecto' },
        ...bases.slice(0, 12).map((b) => ({ id: b, label: modelLabel(b) ?? b, hint: `Usa «${b}» con tu cuenta de Google` })),
      ];
    }
    case 'ollama':
      return [
        { id: '', label: 'Automático', hint: 'El primero descargado en tu equipo' },
        ...models.slice(0, 12).map((m) => ({ id: m, label: m.replace(/:latest$/, ''), hint: `Usa «${m}», descargado en tu equipo` })),
      ];
    case 'geminiKey':
      return [
        { id: '', label: 'Automático', hint: 'El mejor Flash de tu clave' },
        ...models.slice(0, 12).map((m) => ({ id: m, label: modelLabel(m) ?? m, hint: geminiHint(m) })),
      ];
    case 'gateway':
      return GATEWAY_MODELS.map((m) => ({ id: m.id as string, label: m.label, hint: m.hint }));
  }
}

function geminiHint(id: string): string {
  const family = geminiFamily(id);
  return family === 'fast' ? 'El más rápido y el que más cuota gratis tiene' : family === 'balanced' ? 'Rápido y preciso (recomendado)' : family === 'best' ? 'El más avanzado: menos cuota gratis' : `Usa «${id}»`;
}

/** Niveles de razonamiento para ese modelo. */
export function effortChoices(provider: ProviderModels, model: string): Choice[] {
  if (provider.id === 'gemini') {
    const levels = [...new Set((provider.models ?? []).map(splitAgyModel).filter((m) => !model || m.base === model).map((m) => m.effort))]
      .filter((e) => e && EFFORT_INFO[e]);
    if (!model) {
      const autoLevels = levels.length ? (levels.includes('low') ? levels : ['low', ...levels]) : ['none', 'low', 'medium', 'high'];
      return [EFFORT_INFO[''], ...autoLevels.map((e) => EFFORT_INFO[e])];
    }
    return [EFFORT_INFO[''], ...levels.map((e) => EFFORT_INFO[e])];
  }
  if (provider.id === 'ollama') {
    const name = model || provider.models?.[0] || '';
    return (/gpt-oss/i.test(name) ? ['', 'off', 'low', 'medium', 'high'] : ['', 'off', 'on']).map((e) => EFFORT_INFO[e]);
  }
  return (EFFORTS[provider.id] ?? ['']).map((e) => EFFORT_INFO[e]);
}

/** El modelo y el nivel guardados, corregidos si ya no existen en las listas. */
export function resolveChoice(provider: ProviderModels, saved: AiChoice | undefined): Required<AiChoice> {
  const base = { ...DEFAULT_CHOICES[provider.id], ...(saved ?? {}) };
  const models = modelChoices(provider);
  const model = models.some((m) => m.id === base.model) ? base.model : provider.id === 'gateway' ? DEFAULT_GATEWAY_MODEL : '';
  const efforts = effortChoices(provider, model);
  const effort = efforts.some((e) => e.id === base.effort) ? base.effort : '';
  return { model, effort };
}

/** «Sonnet · razonamiento bajo», «Automático». */
export function choiceSummary(provider: ProviderModels, choice: AiChoice): string {
  const resolved = resolveChoice(provider, choice);
  const model = modelChoices(provider).find((m) => m.id === resolved.model)?.label ?? 'Automático';
  return resolved.effort ? `${model} · razonamiento ${effortInfo(resolved.effort).label.toLowerCase()}` : model;
}

const CLAUDE_ALIASES = new Set(['fable', 'opus', 'sonnet', 'haiku']);

/** Argumentos de modelo y razonamiento para Claude Code o Codex (solo valores conocidos). */
export function cliArgs(provider: 'claude' | 'chatgpt', choice: AiChoice | undefined): string[] {
  const model = choice?.model ?? '';
  const effort = choice?.effort ?? '';
  const out: string[] = [];
  if (provider === 'claude') {
    if (CLAUDE_ALIASES.has(model) || /^claude-[a-z0-9.-]{3,60}$/.test(model)) out.push('--model', model);
    if (EFFORTS.claude!.includes(effort) && effort) out.push('--effort', effort);
    return out;
  }
  if (/^[\w.:-]{2,60}$/.test(model)) out.push('-m', model);
  if (EFFORTS.chatgpt!.includes(effort) && effort) out.push('-c', `model_reasoning_effort=${effort}`);
  return out;
}

/** «gemini-3.1-pro-high» → { base: «gemini-3.1-pro», effort: «high» }. */
export function splitAgyModel(id: string): { id: string; base: string; effort: string } {
  const effort = id.match(/-(none|minimal|low|medium|high|xhigh|max)$/)?.[1] ?? '';
  return { id, base: effort ? id.slice(0, -effort.length - 1) : id, effort };
}

/** El identificador exacto de Antigravity para ese modelo y nivel (de los que tiene tu cuenta). */
export function agyModelId(choice: AiChoice | undefined, catalog: string[]): string | undefined {
  const model = choice?.model ?? '';
  const effort = choice?.effort ?? '';
  if (!model) return undefined;
  const variants = catalog.map(splitAgyModel).filter((m) => m.base === model);
  if (!variants.length) return undefined;
  return (variants.find((v) => v.effort === effort) ?? variants.find((v) => !v.effort) ?? variants.find((v) => v.effort === 'low') ?? variants[0]).id;
}

/**
 * Modelos que lista `agy models` (Antigravity CLI): identificadores como «gemini-3.1-pro-high» o
 * «claude-sonnet-5-5-low». Se toman del texto, sea tabla o JSON; los nombres «bonitos» se ignoran.
 */
export function parseAgyModels(text: string): string[] {
  const found = text.match(/\b(?:gemini|claude|gpt)(?:[-.][a-z0-9]+)+\b/g) ?? [];
  return [...new Set(found)].slice(0, 24);
}

const AGY_EFFORTS: Record<string, string> = { none: 'sin pensar', minimal: 'mínimo', low: 'rápido', medium: 'normal', high: 'a fondo', xhigh: 'muy a fondo', max: 'máximo' };

/** El nivel de esfuerzo al final de un identificador de Antigravity («…-high» → «a fondo»). */
export function effortLabel(id: string): string | undefined {
  const level = id.match(/-(none|minimal|low|medium|high|xhigh|max)$/)?.[1];
  return level ? AGY_EFFORTS[level] : undefined;
}

export type ModelTier = 'best' | 'balanced' | 'fast';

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
  // Una traza JSONL de la herramienta puede contener identificadores y razonamiento.
  // Sin un error explícito nunca se muestra esa salida como mensaje al usuario.
  if (!best && /"(?:type|thread_id|item|reasoning)"\s*:/.test(text)) return '';
  return (best ?? text).replace(/\s+/g, ' ').trim();
}

/** El modelo que tu plan de ChatGPT no incluye, según el error de Codex; null si el error es otro. */
export function rejectedModel(detail: string): string | null {
  if (!/model_not_found|not_in_accessible_catalog|not supported when using Codex with a ChatGPT account/i.test(detail)) return null;
  return detail.match(/The '([^']+)' model/)?.[1] ?? '';
}
