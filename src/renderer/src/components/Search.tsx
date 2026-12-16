import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowRight, Clock, Lightbulb, Search as SearchIcon, Shuffle, Sparkles, X } from 'lucide-react';
import { normalize } from '@shared/text';
import { COUNTRIES, CONTINENTS, countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { DECADES } from '@/data/styles';
import { POPULARITY, hasAnyFilter } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { hoverIntent } from '@/lib/intent';
import { interpret } from '@/lib/interpret';
import { bridge } from '@/platform/bridge';
import { useExplore, type RecentSearch } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { Combobox, IconButton, Segmented, Spinner, useOverlay, type ComboOption } from './ui';

/** Frases de ejemplo: muestran que se puede pedir con palabras. */
export const EXAMPLES = [
  'punk escocés de los 70',
  'rap japonés',
  'canciones que conoces sin saberlo',
  'música de comerciales de los 90',
  'novedades raras de este año',
  'rock con zampoñas',
  'jazz etíope de los 70',
  'cumbia psicodélica',
  'temas de la tele que todos tararean',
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
  const patch: Partial<typeof store.criteria> = text !== undefined ? { text } : {};
  // Si la frase nombra otro país («rock chileno»), manda la frase: fuera el lugar y la escena de antes.
  const places = text ? interpret(text).places : [];
  if (places.length && store.criteria.countryCode && !places.includes(store.criteria.countryCode)) Object.assign(patch, { countryCode: '', scene: '' });
  const criteria = { ...store.criteria, ...patch };
  if (!hasAnyFilter(criteria)) return void store.surprise();
  void store.run(Object.keys(patch).length ? patch : undefined);
}

type Suggestion = { text: string; kind: 'recent' | 'suggest' | 'example' };

/** Las búsquedas que más repites y las más recientes primero. */
function rankRecent(recent: RecentSearch[]): RecentSearch[] {
  const now = Date.now();
  const score = (r: RecentSearch) => r.uses * 2 - (now - r.at) / (3 * 24 * 3600_000);
  return [...recent].sort((a, b) => score(b) - score(a));
}

/** Sugerencias mientras escribes: tus búsquedas, YouTube Music y ejemplos. */
function useSuggestions(draft: string, enabled: boolean): Suggestion[] {
  const recent = useExplore((s) => s.recent);
  const [remote, setRemote] = useState<{ q: string; items: string[] }>({ q: '', items: [] });
  const q = normalize(draft.trim());

  useEffect(() => {
    if (!enabled || q.length < 2) return;
    let alive = true;
    const id = setTimeout(() => {
      bridge.ytm
        .suggestions(draft.trim())
        .then((items) => alive && setRemote({ q, items }))
        .catch(() => undefined);
    }, 160);
    return () => {
      alive = false;
      clearTimeout(id);
    };
    // `draft` va implícito en `q`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, enabled]);

  return useMemo(() => {
    const out: Suggestion[] = [];
    const seen = new Set<string>();
    const push = (text: string, kind: Suggestion['kind']) => {
      const key = normalize(text);
      if (!key || seen.has(key) || (key === q && kind !== 'recent')) return;
      seen.add(key);
      out.push({ text, kind });
    };
    const ranked = rankRecent(recent);
    if (!q) {
      ranked.slice(0, 6).forEach((r) => push(r.text, 'recent'));
      return out;
    }
    ranked.filter((r) => normalize(r.text).includes(q)).slice(0, 3).forEach((r) => push(r.text, 'recent'));
    if (remote.q && q.startsWith(remote.q)) remote.items.slice(0, 5).forEach((t) => push(t, 'suggest'));
    EXAMPLES.filter((e) => normalize(e).includes(q)).slice(0, 2).forEach((e) => push(e, 'example'));
    return out.slice(0, 8);
  }, [q, recent, remote]);
}

const KIND_ICON = { recent: Clock, suggest: SearchIcon, example: Lightbulb } as const;

/** El buscador por frase. `hero` = grande, en portada; `compact` = encima de los resultados. */
export function SearchBox({ variant }: { variant: 'hero' | 'compact' }) {
  const text = useExplore((s) => s.criteria.text);
  const running = useExplore((s) => s.status === 'running');
  const [draft, setDraft] = useState(text);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const example = useRotatingExample(!draft && !focused);
  const listId = useId();
  useEffect(() => setDraft(text), [text]);

  const items = useSuggestions(draft, focused);
  const showList = open && focused && items.length > 0;
  useOverlay(showList);
  useEffect(() => setActive(-1), [items]);

  // Predice: si una sugerencia queda marcada un momento, la prepara en segundo plano.
  const highlighted = active >= 0 ? items[active]?.text : undefined;
  useEffect(() => {
    if (!highlighted) return;
    const id = setTimeout(() => useExplore.getState().prefetch({ text: highlighted }), 420);
    return () => clearTimeout(id);
  }, [highlighted]);

  const choose = (value: string) => {
    setDraft(value);
    setOpen(false);
    (document.getElementById('search-input') as HTMLInputElement | null)?.blur();
    submitExplore(value.trim());
  };

  const hero = variant === 'hero';
  return (
    <div className="relative z-30">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (showList && active >= 0 && items[active]) return choose(items[active].text);
          setOpen(false);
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
          onChange={(e) => {
            setDraft(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && items.length) {
              e.preventDefault();
              setOpen(true);
              setActive((a) => (a + 1) % items.length);
            } else if (e.key === 'ArrowUp' && items.length) {
              e.preventDefault();
              setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
            } else if (e.key === 'Escape') {
              if (showList) {
                e.stopPropagation();
                setOpen(false);
              } else if (draft) {
                e.stopPropagation();
                setDraft('');
              }
            }
          }}
          placeholder={hero ? example : 'Describe lo que quieres escuchar'}
          aria-label="Describe lo que quieres escuchar"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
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

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Sugerencias"
          className="absolute inset-x-0 top-full z-40 mt-2 animate-fade overflow-hidden rounded-xl border border-line bg-surface py-1.5 shadow-card"
          onMouseDown={(e) => e.preventDefault()}
        >
          {!draft.trim() && <li className="kicker px-4 pb-1 pt-1.5">Tus búsquedas</li>}
          {items.map((item, i) => {
            const Icon = KIND_ICON[item.kind];
            return (
              <li
                key={`${item.kind}:${item.text}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(item.text)}
                className={cx('group/item flex cursor-pointer items-center gap-3 px-4 py-2 text-[14px] text-ink', i === active && 'bg-sunken')}
              >
                <Icon size={14} className="shrink-0 text-ink-3" aria-hidden />
                <span className={cx('min-w-0 flex-1 truncate', item.kind === 'example' && 'font-serif text-[15px] italic text-ink-2')}>{item.text}</span>
                {item.kind === 'recent' && (
                  <button
                    type="button"
                    aria-label={`Olvidar «${item.text}»`}
                    title="Olvidar"
                    onClick={(e) => {
                      e.stopPropagation();
                      useExplore.getState().forgetRecent(item.text);
                    }}
                    className="grid size-6 place-items-center rounded-full text-ink-3 opacity-0 transition-opacity hover:bg-line hover:text-ink group-hover/item:opacity-100"
                  >
                    <X size={12} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** «Absolutamente nuevo»: un país que nunca escuchaste y artistas fuera de tu historial. */
export function DiscoverNewButton({ className, size = 'sm' }: { className?: string; size?: 'sm' | 'md' }) {
  const running = useExplore((s) => s.status === 'running');
  return (
    <button
      type="button"
      disabled={running}
      onClick={() => {
        void useExplore.getState().discoverNew();
        useUi.getState().setView('explore');
      }}
      {...hoverIntent(() => useExplore.getState().prepareNew(), 200)}
      title="Un país que nunca escuchaste, con artistas que no están en tu historial ni en tus listas"
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full font-medium text-accent transition-colors hover:bg-accent/10 disabled:opacity-40',
        size === 'sm' ? 'h-8 px-3 text-[12.5px]' : 'h-9 px-4 text-[13px]',
        className,
      )}
    >
      <Sparkles size={size === 'sm' ? 13 : 15} /> Absolutamente nuevo
    </button>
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
      <DiscoverNewButton />
    </div>
  );
}
