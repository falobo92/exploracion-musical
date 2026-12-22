import { DEFAULT_CHOICES, effortChoices, effortInfo, modelChoices, resolveChoice, type Choice } from '@shared/aiModels';
import type { AiProviderStatus } from '@shared/types';
import { setAiChoice, useSettings } from '@/stores/settings';

function Select({ label, value, options, onChange, disabled }: { label: string; value: string; options: Choice[]; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-[13px] text-ink-2">{label}</span>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 max-w-[220px] rounded-lg border border-line-2 bg-surface px-2.5 text-[13.5px] text-ink focus:border-ink disabled:opacity-60"
      >
        {options.map((o) => (
          <option key={o.id || 'auto'} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Modelo y nivel de razonamiento: los mismos dos selectores para todas las IA (Claude, ChatGPT,
 * Gemini, Ollama, Vercel), con una línea que explica lo elegido.
 */
export function ModelPicker({ provider, note }: { provider: AiProviderStatus; note?: string }) {
  const saved = useSettings((s) => s.aiChoices[provider.id]);
  const choice = resolveChoice(provider, saved);
  const models = modelChoices(provider);
  const efforts = effortChoices(provider, choice.model);
  const model = models.find((m) => m.id === choice.model) ?? models[0];
  const effort = efforts.find((e) => e.id === choice.effort) ?? effortInfo('');
  const tooSlow = Boolean(choice.effort && ['high', 'xhigh', 'max'].includes(choice.effort));
  const rec = DEFAULT_CHOICES[provider.id];
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Select
          label="Modelo"
          value={choice.model}
          options={models}
          onChange={(value) => {
            const next = effortChoices(provider, value);
            setAiChoice(provider.id, { model: value, effort: next.some((e) => e.id === choice.effort) ? choice.effort : '' });
          }}
        />
        <Select label="Razonamiento" value={choice.effort} options={efforts} disabled={efforts.length < 2} onChange={(value) => setAiChoice(provider.id, { effort: value })} />
      </div>
      {tooSlow && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-warn pl-3 text-[13px] text-ink-2">
          <span>
            El razonamiento «{effort.label}» puede tardar más de 1–2 minutos antes de empezar a escribir y agotar el tiempo de espera.
          </span>
          <button
            type="button"
            onClick={() => setAiChoice(provider.id, { model: rec.model, effort: rec.effort })}
            className="link min-h-8 font-semibold text-ink"
          >
            Usar modo rápido recomendado
          </button>
        </p>
      )}
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">
        {model?.hint}. {effort.id ? `Razonamiento ${effort.label.toLowerCase()}: ${effort.hint?.toLowerCase()}.` : efforts.length < 2 ? 'Esta IA no deja elegir el razonamiento.' : `${effort.hint}.`}
        {note && <span className="text-ink-3"> {note}</span>}
      </p>
    </div>
  );
}
