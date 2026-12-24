import type { AiProviderId } from '@shared/types';
import { decodeBridgeError } from '@shared/bridge';
import { useAiUsage } from '@/stores/aiUsage';

/**
 * Cupo agotado: mientras no se renueve, llamar solo hace esperar (y en las CLI arranca un proceso
 * para nada). Se recuerda por proveedor y modelo, porque cambiar de modelo puede tener otro cupo.
 */

const STORAGE_KEY = 'atlas.aiQuota.v1';
/** Un tope por minuto pasa enseguida; si al volver sigue cerrado, la espera se dobla. */
const FIRST_WAIT = 2 * 60_000;
const MAX_WAIT = 2 * 3600_000;
/** Aunque digan «hasta el lunes»: el plan pudo cambiar, y volver a probar cuesta una llamada. */
const MAX_BLOCK = 6 * 3600_000;

interface Block {
  until: number;
  /** La espera aplicada: se dobla si al volver sigue sin cupo. */
  wait: number;
  /** La hora la dijo el proveedor; si no, es solo cuándo Atlas volverá a probar. */
  known?: boolean;
}

/*
 * Cómo lo dice cada capa: proceso principal («límite de uso»), claves («se acabó el cupo / la cuota»)
 * y lo que llega crudo del proveedor. «Supera el cupo por minuto» queda fuera: ahí lo que sobra es
 * el tamaño de esa petición, y otra más chica sí puede pasar.
 */
const QUOTA_RE = /límite de uso de|se acabó (?:el cupo|la cuota)|usage limit|rate.?limit|hit your limit|quota|resource.?exhausted|too many requests|\b429\b/i;

export function isQuotaFailure(error: unknown): boolean {
  const { code, message } = decodeBridgeError(error);
  return code !== 'NOT_LOGGED_IN' && code !== 'NETWORK' && QUOTA_RE.test(message);
}

let blocks: Record<string, Block> | null = null;

/* Sin `localStorage` (o lleno) se recuerda igual, pero solo hasta recargar. */
function all(): Record<string, Block> {
  if (blocks) return blocks;
  blocks = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (saved && typeof saved === 'object') blocks = saved as Record<string, Block>;
  } catch {
    // nada guardado que sirva
  }
  return blocks;
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blocks));
  } catch {
    // queda en memoria
  }
}

const keyOf = (provider: AiProviderId, model: string) => `${provider}:${model}`;
const globalKeyOf = (provider: AiProviderId) => `${provider}:*`;

function activeBlock(provider: AiProviderId, model: string): Block | null {
  const now = Date.now();
  const map = all();
  const specific = map[keyOf(provider, model)];
  const global = map[globalKeyOf(provider)];
  const sValid = specific && specific.until > now ? specific : null;
  const gValid = global && global.until > now ? global : null;
  if (!sValid) return gValid;
  if (!gValid) return sValid;
  return gValid.until >= sValid.until ? gValid : sValid;
}

/** Hasta cuándo no vale la pena llamar (o null). */
export function quotaBlockedUntil(provider: AiProviderId, model: string): number | null {
  return activeBlock(provider, model)?.until ?? null;
}

/** Ventanas globales agotadas (`five_hour` o `seven_day` sin sufijo de modelo). */
function hasGlobalExhaustedWindow(provider: AiProviderId): boolean {
  const now = Date.now();
  return (useAiUsage.getState().limits[provider]?.windows ?? []).some(
    (w) => (w.status === 'rejected' || w.usedPct >= 100) && /^(?:five_hour|seven_day)$/.test(w.id) && (!w.resetsAt || w.resetsAt > now),
  );
}

/** La hora de reinicio que informó la herramienta, solo de las ventanas que están llenas. */
function knownReset(provider: AiProviderId, model: string, globalOnly = false): number | undefined {
  const times = (useAiUsage.getState().limits[provider]?.windows ?? [])
    .filter((w) => w.status === 'rejected' || w.usedPct >= 100)
    // La semana de Opus agotada no dice nada de Sonnet.
    .filter((w) => {
      const family = /_(opus|sonnet|fable)$/.exec(w.id)?.[1];
      if (globalOnly) return !family;
      return !family || !model || model.includes(family);
    })
    .flatMap((w) => (w.resetsAt && w.resetsAt > Date.now() ? [w.resetsAt] : []));
  return times.length ? Math.max(...times) : undefined;
}

export function noteQuotaFailure(provider: AiProviderId, model: string): void {
  const isGlobal = hasGlobalExhaustedWindow(provider);
  const key = isGlobal ? globalKeyOf(provider) : keyOf(provider, model);
  const previous = all()[key];
  // Varias llamadas que fallan a la vez son un solo aviso: no doblan la espera.
  const wait = !previous ? FIRST_WAIT : previous.until > Date.now() ? previous.wait : Math.min(previous.wait * 2, MAX_WAIT);
  const reset = knownReset(provider, model, isGlobal);
  const latest = Date.now() + MAX_BLOCK;
  all()[key] = { wait, until: Math.min(reset ?? Date.now() + wait, latest), ...(reset && reset <= latest ? { known: true } : {}) };
  save();
}

export function clearQuota(provider: AiProviderId, model: string): void {
  const map = all();
  const key = keyOf(provider, model);
  const globalKey = globalKeyOf(provider);
  if (!map[key] && !map[globalKey]) return;
  delete map[key];
  delete map[globalKey];
  save();
}

export const quotaResetKnown = (provider: AiProviderId, model: string): boolean => Boolean(activeBlock(provider, model)?.known);

export function quotaMessage(label: string, until: number, known: boolean): string {
  const when = new Date(until).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
  return `${label} se quedó sin cupo. ${known ? 'Vuelve a estar disponible' : 'No dijo hasta cuándo; volveré a probar'} el ${when}. Mientras, puedes elegir otra IA o modelo en Ajustes.`;
}
