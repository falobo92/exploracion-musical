import { Segmented } from './ui';

/** Selector de modelo y una línea que explica el elegido (qué tan avanzado es y qué gasta). */
export function ModelPicker({
  label,
  value,
  options,
  onChange,
  note,
}: {
  label: string;
  value: string;
  options: Array<{ id: string; label: string; hint: string }>;
  onChange: (value: string) => void;
  note?: string;
}) {
  const current = options.find((o) => o.id === value) ?? options[0];
  return (
    <div className="mt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] text-ink-3">Modelo</span>
        {options.length > 5 ? (
          <select
            aria-label={label}
            value={current?.id ?? ''}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 max-w-full rounded-full border-0 bg-sunken px-3 text-[12.5px] text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <Segmented label={label} value={current?.id ?? ''} options={options} onChange={onChange} />
        )}
      </div>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
        {current?.hint}.{note && <span className="text-ink-3"> {note}</span>}
      </p>
    </div>
  );
}
