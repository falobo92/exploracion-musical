import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Shuffle, X } from 'lucide-react';
import { COUNTRIES, CONTINENTS, countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { DECADES } from '@/data/styles';
import { POPULARITY, hasAnyFilter } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { useExplore } from '@/stores/explore';
import { Combobox, IconButton, Segmented, Spinner, type ComboOption } from './ui';

/** Frases de ejemplo: muestran que se puede pedir con palabras. */
export const EXAMPLES = [
  'rock con zampoñas',
  'rock sin guitarras',
  'música para escuchar mientras hago aseo',
  'jazz etíope de los 70',
  'cumbia psicodélica',
  'electrónica con instrumentos andinos',
  'canciones tristes en portugués',
  'funk turco',
  'para concentrarme sin letra',
  'pop japonés de los 80',
];

const COUNTRY_OPTIONS: ComboOption[] = (() => {
  const order = new Map(CONTINENTS.map((c, i) => [c.code, i]));
  return COUNTRIES.filter((c) => c.continent !== 'AN')
    .sort((a, b) => (order.get(a.continent)! - order.get(b.continent)!) || a.name.localeCompare(b.name, 'es'))
    .map((c) => ({
      value: c.code,
      label: c.name,
      hint: SCENES[c.code] ? `${SCENES[c.code].length} escenas` : undefined,
      group: CONTINENTS.find((x) => x.code === c.continent)?.label,
    }));
})();

const DECADE_OPTIONS: ComboOption[] = DECADES.map((d) => ({ value: d, label: `Años ${d.slice(2)}`, hint: d }));

/** Placeholder que va rotando entre ejemplos. */
function useRotatingExample(active: boolean) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setI((n) => (n + 1) % EXAMPLES.length), 3200);
    return () => clearInterval(id);
  }, [active]);
  return EXAMPLES[i];
}

/** Lanza la exploración con lo que haya; sin nada escrito ni lugar, sorprende. */
export function submitExplore(text?: string) {
  const store = useExplore.getState();
  const criteria = { ...store.criteria, ...(text !== undefined ? { text } : {}) };
  if (!hasAnyFilter(criteria)) return void store.surprise();
  void store.run(text !== undefined ? { text } : undefined);
}

/** El buscador por frase. `hero` = grande, en portada; `compact` = encima de los resultados. */
export function SearchBox({ variant }: { variant: 'hero' | 'compact' }) {
  const text = useExplore((s) => s.criteria.text);
  const running = useExplore((s) => s.status === 'running');
  const [draft, setDraft] = useState(text);
  const [focused, setFocused] = useState(false);
  const example = useRotatingExample(!draft && !focused);
  useEffect(() => setDraft(text), [text]);

  const hero = variant === 'hero';
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submitExplore(draft.trim());
      }}
      className={cx(
        'group flex items-center gap-3 border-b-[1.5px] transition-colors',
        focused ? 'border-accent' : 'border-line-2 hover:border-ink-3',
        hero ? 'pb-3' : 'pb-2',
      )}
    >
      <input
        id="search-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && draft) {
            e.stopPropagation();
            setDraft('');
          }
        }}
        placeholder={hero ? example : 'Describe lo que quieres escuchar'}
        aria-label="Describe lo que quieres escuchar"
        autoComplete="off"
        spellCheck={false}
        className={cx(
          'min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3/80',
          hero ? 'font-serif text-[26px] leading-tight sm:text-[30px]' : 'font-serif text-[20px] leading-tight',
        )}
      />
      {draft && !running && (
        <IconButton size="sm" label="Borrar" onClick={() => setDraft('')} className="opacity-0 group-hover:opacity-100">
          <X size={15} />
        </IconButton>
      )}
      <button
        type="submit"
        aria-label={draft.trim() ? 'Explorar' : 'Explorar al azar'}
        title={draft.trim() ? 'Explorar (Enter)' : 'Sin frase: explora al azar'}
        className={cx(
          'grid shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-[transform,background-color] hover:bg-accent-strong active:scale-95',
          hero ? 'size-11' : 'size-9',
        )}
      >
        {running ? <Spinner size={hero ? 16 : 14} className="text-accent-ink" /> : <ArrowRight size={hero ? 20 : 17} />}
      </button>
    </form>
  );
}

/** Filtros opcionales: qué tan conocida, lugar, escena y época, más «Al azar». */
export function Filters({ className, autoRun = false }: { className?: string; autoRun?: boolean }) {
  const criteria = useExplore((s) => s.criteria);
  const running = useExplore((s) => s.status === 'running');
  const set = useExplore((s) => s.setCriteria);
  const scenes = SCENES[criteria.countryCode] ?? [];
  const sceneOptions = useMemo<ComboOption[]>(() => scenes.map((s) => ({ value: s.label, label: s.label })), [scenes]);
  const country = countryByCode(criteria.countryCode);

  /** En resultados, cambiar un filtro vuelve a explorar. */
  const change = (patch: Parameters<typeof set>[0]) => {
    set(patch);
    if (autoRun && hasAnyFilter({ ...criteria, ...patch })) void useExplore.getState().run();
  };

  return (
    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-2', className)}>
      <span className="mr-0.5 text-[12.5px] text-ink-3 max-sm:hidden">Qué tan conocida</span>
      <Segmented
        label="Qué tan conocida"
        value={criteria.popularity}
        options={POPULARITY.map((p) => ({ id: p.id, label: p.label, hint: p.hint }))}
        onChange={(popularity) => change({ popularity })}
      />
      <span className="mx-1 hidden h-4 w-px bg-line-2 sm:block" />
      <Combobox
        value={criteria.countryCode}
        options={COUNTRY_OPTIONS}
        onChange={(countryCode) => change({ countryCode, scene: '' })}
        placeholder="Cualquier lugar"
        emptyLabel="Cualquier lugar"
        searchPlaceholder="Buscar país…"
      />
      {country && sceneOptions.length > 0 && (
        <Combobox
          value={criteria.scene}
          options={sceneOptions}
          onChange={(scene) => change({ scene })}
          placeholder="Cualquier escena"
          emptyLabel="Cualquier escena"
          searchable={false}
          width={240}
        />
      )}
      <Combobox
        value={criteria.decade}
        options={DECADE_OPTIONS}
        onChange={(decade) => change({ decade })}
        placeholder="Cualquier época"
        emptyLabel="Cualquier época"
        searchable={false}
        width={200}
      />
      <button
        type="button"
        disabled={running}
        onClick={() => void useExplore.getState().surprise()}
        title={country ? `Una escena al azar de ${country.name}` : 'Un país y una escena al azar'}
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-40"
      >
        <Shuffle size={13} /> Al azar
      </button>
    </div>
  );
}
