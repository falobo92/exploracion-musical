import { modelChoices, resolveChoice } from '@shared/aiModels';
import { hasAccounts } from '@/platform/bridge';
import { useAccounts, useActiveAi } from '@/stores/accounts';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { useUsageSummary } from '@/components/AiUsageMonitor';

/** «Claude Sonnet con tu cuenta», «Gemini con tu clave»… */
function useAiName(): string {
  const ai = useActiveAi();
  const saved = useSettings((s) => (ai ? s.aiChoices[ai.id] : undefined));
  if (!ai) return '';
  const resolved = resolveChoice(ai, saved);
  const model = modelChoices(ai).find((m) => m.id === resolved.model);
  const name = model?.id ? (ai.id === 'claude' ? `Claude ${model.label}` : model.label) : ai.id === 'geminiKey' ? 'Gemini' : ai.id === 'gateway' ? 'La IA' : ai.label;
  const where = ai.id === 'gemini' ? 'con tu cuenta de Google' : ai.id === 'geminiKey' ? 'con tu clave' : ai.id === 'gateway' ? 'de Vercel' : ai.id === 'ollama' ? 'en tu equipo' : 'con tu cuenta';
  return `${name} ${where}`;
}

/** Quién elige las canciones y cuánto lleva gastado. */
export function AiLine() {
  const ai = useActiveAi();
  const name = useAiName();
  const usage = useUsageSummary(ai?.id);
  const checked = useAccounts((s) => s.aiChecked);
  if (!checked && hasAccounts) return null;
  return (
    <p className="mt-10 border-t border-line pt-4 text-note leading-relaxed text-ink-3">
      {ai ? `${name} propone canciones y los catálogos las comprueban.${usage ? ` ${usage}.` : ''} ` : 'Las canciones vienen de los catálogos y las notas de Wikipedia. '}
      <button type="button" onClick={() => useUi.getState().showSettings('ai')} className="link text-ink-2 hover:text-ink max-md:min-h-11">
        {ai ? 'Cambiar modelo' : hasAccounts ? 'Conectar tu IA' : 'Activar Gemini'}
      </button>
    </p>
  );
}
