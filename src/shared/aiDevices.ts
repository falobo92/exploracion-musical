import { COMPAT_PROVIDERS, isCompatId } from './aiApi';
import type { AiProviderId, AiProviderStatus } from './types';

/**
 * Qué IA puede usar cada aparato y cuál conviene. Las herramientas con cuenta (Claude Code, Codex,
 * Antigravity) son programas del computador; las que van con clave funcionan en cualquier parte.
 */
/** `linked`: un teléfono con tu computador a mano, que le presta sus programas. */
export type AiDevice = 'desktop' | 'web' | 'phone' | 'linked';

const withComputer = (device: AiDevice) => device === 'desktop' || device === 'linked';

const CLIS: AiProviderId[] = ['claude', 'chatgpt', 'gemini'];
export const isCli = (id: string): boolean => (CLIS as string[]).includes(id);

/** Por qué no se puede usar aquí (null = sí se puede). */
export function lockedOn(device: AiDevice, id: AiProviderId): string | null {
  if (isCli(id)) return withComputer(device) ? null : device === 'phone' ? 'Con tu computador conectado' : 'Solo en la app de escritorio';
  if (id === 'ollama') return device === 'phone' ? 'Con tu computador conectado' : null;
  if (id === 'gateway') return withComputer(device) ? 'Solo en la web' : null;
  return null;
}

/** Orden de «Automática»: en el computador, tus cuentas; en lo demás, las claves gratis. */
const AUTO: Record<AiDevice, AiProviderId[]> = {
  desktop: ['claude', 'chatgpt', 'gemini', 'geminiKey', 'groq', 'openrouter', 'ollama'],
  linked: ['claude', 'chatgpt', 'gemini', 'geminiKey', 'groq', 'openrouter', 'ollama'],
  web: ['geminiKey', 'groq', 'openrouter', 'gateway', 'ollama'],
  phone: ['geminiKey', 'groq', 'openrouter', 'gateway'],
};

export const usableAi = (p: AiProviderStatus): boolean => p.installed && p.signedIn !== false;

/** La elegida si aquí funciona; si no, la mejor de este aparato. Las que cobran nunca entran solas. */
export function chooseAi(providers: AiProviderStatus[], preferred: string, device: AiDevice): AiProviderStatus | null {
  if (preferred === 'none') return null;
  const usable = providers.filter((p) => usableAi(p) && !lockedOn(device, p.id));
  const chosen = usable.find((p) => p.id === preferred);
  if (chosen) return chosen;
  const auto = AUTO[device].map((id) => usable.find((p) => p.id === id)).filter((p): p is AiProviderStatus => Boolean(p));
  return auto.find((p) => !p.error) ?? auto[0] ?? null;
}

/** Cobra por consulta en tu cuenta. */
export const isPaid = (id: string): boolean => isCompatId(id) && !COMPAT_PROVIDERS[id].free;
