import { effortChoices, effortInfo, modelChoices, resolveChoice, type Choice } from '@shared/aiModels';
import type { AiProviderStatus } from '@shared/types';
import { setAiChoice, useSettings } from '@/stores/settings';

function Select({ label, value, options, onChange, disabled }: { label: string; value: string; options: Choice[]; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-[12.5px] text-ink-3">{label}</span>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 max-w-[220px] rounded-full border-0 bg-sunken px-3 text-[12.5px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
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
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
        {model?.hint}. {effort.id ? `Razonamiento ${effort.label.toLowerCase()}: ${effort.hint?.toLowerCase()}.` : efforts.length < 2 ? 'Esta IA no deja elegir el razonamiento.' : `${effort.hint}.`}
        {note && <span className="text-ink-3"> {note}</span>}
      </p>
    </div>
  );
}
