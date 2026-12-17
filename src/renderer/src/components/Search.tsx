import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowRight, CalendarDays, ChartNoAxesColumn, Clock, Disc3, Globe2, Lightbulb, Search as SearchIcon, Shuffle, Sparkles, X } from 'lucide-react';
import { normalize } from '@shared/text';
import type { Popularity } from '@shared/types';
import { COUNTRIES, CONTINENTS, countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { DECADES } from '@/data/styles';
import { POPULARITY, hasAnyFilter } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { hoverIntent } from '@/lib/intent';
import { interpret } from '@/lib/interpret';
import { bridge } from '@/platform/bridge';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useExplore, type RecentSearch } from '@/stores/explore';
import { Combobox, IconButton, Kbd, Spinner, useOverlay, type ComboOption } from './ui';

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

const POPULARITY_OPTIONS: ComboOption[] = POPULARITY.map((p) => ({ value: p.id, label: p.label, hint: p.hint }));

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
  const mobile = useIsMobile();
  const text = useExplore((s) => s.criteria.text);
  const running = useExplore((s) => s.status === 'running');
  const [draft, setDraft] = useState(text);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const hasFilters = useExplore((s) => Boolean(s.criteria.countryCode || s.criteria.scene || s.criteria.decade));
  const surprise = !draft.trim() && !hasFilters;
  const listId = useId();
  useEffect(() => setDraft(text), [text]);

  const items = useSuggestions(draft, focused);
  const showList = open && focused && items.length > 0;
  useOverlay(showList);
  useEffect(() => setActive(-1), [items]);
  useEffect(() => {
    if (showList && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, showList, listId]);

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
          'flex items-center gap-2 border border-line-2 bg-surface transition-[border-color,box-shadow] hover:border-ink-3 focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/15 sm:gap-3',
          hero ? 'h-14 rounded-2xl pr-1.5 pl-4 shadow-card sm:h-16 sm:pr-2 sm:pl-5' : 'h-12 rounded-[14px] pr-1.5 pl-4',
        )}
      >
        <SearchIcon size={hero ? 21 : 18} className={cx('shrink-0', focused ? 'text-accent' : 'text-ink-3')} aria-hidden />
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
              setOpen(true);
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
          placeholder={mobile ? '¿Qué buscas?' : 'Describe lo que quieres escuchar…'}
          aria-keyshortcuts="Control+k Meta+k"
          aria-label="Describe lo que quieres escuchar"
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className={cx(
            'h-full min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3',
            hero ? 'sm:text-[17px]' : 'sm:text-[15px]',
          )}
        />
        {draft ? (
          <IconButton
            size="sm"
            label="Borrar"
            onClick={() => {
              setDraft('');
              document.getElementById('search-input')?.focus();
            }}
          >
            <X size={15} />
          </IconButton>
        ) : hero && !focused && (
          <span aria-hidden className="mr-1 hidden sm:flex"><Kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</Kbd></span>
        )}
        <button
          type="submit"
          aria-label={surprise ? 'Explorar al azar' : 'Explorar'}
          title={surprise ? 'Explorar al azar (Enter)' : 'Explorar (Enter)'}
          className={cx(
            'flex shrink-0 items-center justify-center gap-2 rounded-[11px] bg-accent text-[14px] font-semibold text-accent-ink transition-[transform,background-color] hover:bg-accent-strong active:scale-95',
            hero ? 'h-11 px-3 sm:h-12 sm:px-5' : 'h-9 px-2.5 sm:px-4',
          )}
        >
          <span className="max-sm:hidden">Explorar</span>
          {running ? <Spinner size={hero ? 16 : 14} className="text-accent-ink" /> : <ArrowRight size={hero ? 20 : 17} />}
        </button>
      </form>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Sugerencias"
          className="absolute inset-x-0 top-full z-40 mt-2 max-h-[min(340px,40dvh)] animate-fade overflow-y-auto rounded-xl border border-line-2 bg-surface py-1.5 shadow-card"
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
                    className="grid size-7 place-items-center rounded-full text-ink-3 hover:bg-line hover:text-ink"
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

export function CountryFilter({ value, onChange, placeholder = 'País' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return (
    <Combobox
      label="País"
      icon={<Globe2 size={15} className="shrink-0" />}
      value={value}
      options={COUNTRY_OPTIONS}
      onChange={onChange}
      placeholder={placeholder}
      emptyLabel="Todos los países"
      searchPlaceholder="Buscar país…"
    />
  );
}

export function PopularityFilter({ value, onChange }: { value: Popularity; onChange: (value: Popularity) => void }) {
  return (
    <Combobox
      label="Popularidad"
      placeholder="Popularidad"
      value={value}
      icon={<ChartNoAxesColumn size={16} className="shrink-0" />}
      options={POPULARITY_OPTIONS}
      emptyLabel={null}
      searchable={false}
      width={340}
      onChange={(id) => onChange(id as Popularity)}
    />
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
    <div className={cx('@container/filters flex flex-wrap items-center gap-2', className)}>
      <div className="filter-options flex flex-wrap items-center gap-2">
        <PopularityFilter value={criteria.popularity} onChange={(popularity) => change({ popularity })} />
        <CountryFilter value={criteria.countryCode} onChange={(countryCode) => change({ countryCode, scene: '' })} />
        {country && sceneOptions.length > 0 && (
          <Combobox
            value={criteria.scene}
            options={sceneOptions}
            onChange={(scene) => change({ scene })}
            placeholder="Escena"
            icon={<Disc3 size={15} className="shrink-0" />}
            emptyLabel="Todas las escenas"
            searchable={false}
            width={240}
          />
        )}
        <Combobox
          value={criteria.decade}
          options={DECADE_OPTIONS}
          onChange={(decade) => change({ decade })}
          placeholder="Época"
          emptyLabel="Todas las épocas"
          icon={<CalendarDays size={15} className="shrink-0" />}
          searchable={false}
          width={200}
        />
      </div>
      <div className="flex items-center gap-1 @max-[675px]/filters:w-full @max-[675px]/filters:justify-center @min-[675px]/filters:ml-auto">
        <button
          type="button"
          disabled={running}
          onClick={() => void useExplore.getState().surprise()}
          title={country ? `Una escena al azar de ${country.name}` : 'Un país y una escena al azar'}
          className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-[13px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-40"
        >
          <Shuffle size={15} /> Al azar
        </button>
        <span aria-hidden className="h-4 w-px bg-line-2" />
        <button
          type="button"
          disabled={running}
          onClick={() => void useExplore.getState().discoverNew()}
          {...hoverIntent(() => useExplore.getState().prepareNew(), 200)}
          title="Un país que nunca escuchaste, con artistas que no están en tu historial ni en tus listas"
          className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-[13px] font-medium text-accent transition-colors hover:bg-accent/10 disabled:opacity-40"
        >
          <Sparkles size={15} /> Nuevo para mí
        </button>
      </div>
    </div>
  );
}
