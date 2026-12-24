import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, Earth, History, Play, Search, SlidersHorizontal, X } from '@/components/icons';
import { regionById } from '@shared/regions';
import { inferredPopularity } from '@shared/searchIntent';
import { normalize } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { SCENES } from '@/data/scenes';
import { DECADES } from '@/data/styles';
import { askPhrase, type AskField } from '@/lib/askFirst';
import { POPULARITY, hasAnyFilter, popularityInfo, type Criteria } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { findPlaces, type FoundPlace } from '@/lib/findPlaces';
import { listenTo, openPlaceId } from '@/lib/go';
import { searchInput } from '@/lib/openSearch';
import { interpret } from '@/lib/interpret';
import { describeFilter, filterChip, filterFrom, patchFrom } from '@/lib/placeFilter';
import { bridge, isDesktop } from '@/platform/bridge';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { COUNT_CHOICES, DEFAULT_COUNT, snapCount, useExplore, type RecentSearch } from '@/stores/explore';
import { useUi } from '@/stores/ui';
import { SearchStart } from './phone/SearchStart';
import { PlacePicker } from './PlacePicker';
import { Button, Combobox, Floating, IconButton, Spinner, useOverlay, type ComboOption } from './ui';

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
  'rock africano de los 70',
  'cueca que no sea de Chile',
  'temas de la tele que todos tararean',
  'electrónica con instrumentos andinos',
  'canciones tristes en portugués',
  'funk turco',
  'para concentrarme sin letra',
  'pop japonés de los 80',
];

type Suggestion = { text: string; kind: 'recent' | 'suggest' | 'example' | 'place' | 'style'; detail?: string; place?: FoundPlace };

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
    // Primero, lo que está en el globo: un país, una isla o un estilo con ese nombre.
    findPlaces(draft, 4).forEach((place) => out.push({ text: place.name, kind: place.style ? 'style' : 'place', detail: place.detail, place }));
    ranked.filter((r) => normalize(r.text).includes(q)).slice(0, 3).forEach((r) => push(r.text, 'recent'));
    if (remote.q === q) remote.items.slice(0, 4).forEach((t) => push(t, 'suggest'));
    EXAMPLES.filter((e) => normalize(e).includes(q)).slice(0, 2).forEach((e) => push(e, 'example'));
    return out.slice(0, 9);
  }, [q, draft, recent, remote]);
}

const KIND_ICON = { recent: History, suggest: Search, example: Search, place: Earth, style: Play } as const;

/**
 * El buscador: una frase, un país, una isla o un estilo, todo en el mismo campo. Nunca hay dos a la
 * vista: en el inicio va grande en la columna; en lo demás, en la barra de arriba. En el teléfono tiene su propia pantalla.
 */
export function SearchBox({ hero = false }: { hero?: boolean }) {
  const mobile = useIsMobile();
  const text = useExplore((s) => s.criteria.text);
  const running = useExplore((s) => s.status === 'running');
  const [draft, setDraft] = useState(hero || mobile ? '' : text);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const hasFilters = useExplore((s) => Boolean(s.criteria.countryCode || s.criteria.area || s.criteria.scene || s.criteria.decade));
  const listId = useId();
  useEffect(() => {
    if (!hero && !mobile) setDraft(text);
  }, [text, hero, mobile]);

  const items = useSuggestions(draft, focused || mobile);
  // En el teléfono la búsqueda ocupa la pantalla: sus sugerencias no se cierran por separado.
  const showList = (mobile || (open && focused)) && items.length > 0;
  useOverlay(showList);
  useEffect(() => setActive(-1), [draft, focused]);
  useEffect(() => {
    if (showList && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, showList, listId]);

  // Predice: si una sugerencia queda marcada un momento, la prepara en segundo plano.
  const highlighted = active >= 0 && !items[active]?.place ? items[active]?.text : undefined;
  useEffect(() => {
    if (!highlighted) return;
    const id = setTimeout(() => useExplore.getState().prefetch({ text: highlighted }), 420);
    return () => clearTimeout(id);
  }, [highlighted]);

  const input = searchInput;
  const close = () => {
    setOpen(false);
    input()?.blur();
    if (mobile) useUi.getState().setSearching(false);
  };
  const search = (value: string) => {
    askPhrase(value);
  };
  const choose = (item: Suggestion) => {
    // En el teléfono la búsqueda sigue abierta detrás de los filtros: al cancelar se vuelve a la frase.
    if (item.place || !mobile) close();
    else input()?.blur();
    if (item.place) {
      setDraft(hero ? '' : text);
      if (item.place.style) {
        useUi.getState().setView('explore');
        void listenTo(item.place.id, item.place.style);
      } else openPlaceId(item.place.id);
      return;
    }
    setDraft(item.text);
    search(item.text.trim());
  };

  return (
    <div
      className={mobile ? 'search-column' : 'relative w-full min-w-0'}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (showList && active >= 0 && items[active]) return choose(items[active]);
          // Sin frase ni filtros no hay nada que buscar: el azar tiene su propio botón. En el teléfono, los filtros vienen ahora.
          if (!mobile && !draft.trim() && !hasFilters) return input()?.focus();
          if (mobile) input()?.blur();
          else close();
          search(draft.trim());
        }}
        className={cx(
          'flex items-center rounded-full border transition-colors focus-within:border-ink-3',
          hero ? 'search-hero h-[54px] border-line-2 bg-surface pr-1.5 pl-4 md:h-[60px] md:pr-2 md:pl-5' : 'border-line-2 bg-surface pl-4', !hero && (mobile ? 'h-[58px] shrink-0 pr-1.5' : 'h-11 pr-1'),
        )}
      >
        <Search size={hero || mobile ? 19 : 16} aria-hidden className={cx('search-glass mr-2.5 shrink-0 text-ink-3', isDesktop && !hero && !mobile && 'max-[500px]:hidden')} />
        <input
          id="search-input"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setOpen(true);
          }}
          onFocus={(e) => {
            setFocused(true);
            setOpen(true);
            if (!hero) e.target.select();
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' && items.length) {
              e.preventDefault();
              setOpen(true);
              setActive((a) => (a + 1) % items.length);
            } else if (e.key === 'ArrowUp' && items.length) {
              e.preventDefault();
              setOpen(true);
              setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
            } else if ((e.key === 'Delete' || e.key === 'Backspace') && e.shiftKey && active >= 0 && items[active]?.kind === 'recent') {
              e.preventDefault();
              useExplore.getState().forgetRecent(items[active].text);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              if (showList && !mobile) setOpen(false);
              else if (draft && hero) setDraft('');
              else close();
            }
          }}
          placeholder={mobile ? 'Sonido, país o época' : hero ? 'Estilo, país o época…' : isDesktop ? 'Buscar…' : 'Buscar música…'}
          enterKeyHint="search"
          title="Escríbelo como lo dirías: «punk escocés de los 70», «para dormir, sin voz»"
          aria-keyshortcuts="Control+k Meta+k"
          aria-label="Qué quieres escuchar"
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 && items[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className={cx('min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3', hero ? 'text-lead md:text-lead' : 'text-lead md:text-body')}
        />
        {draft && (focused || mobile) && (
          <button type="button" aria-label="Borrar" title="Borrar" onMouseDown={(e) => e.preventDefault()} onClick={() => setDraft('')} className="grid size-9 shrink-0 place-items-center text-ink-3 hover:text-ink">
            <X size={16} />
          </button>
        )}
        {!hero && <PlaceChip compact className="mr-1 max-w-[46%] !shrink max-lg:hidden" />}
        {!mobile && <FilterButton hero={hero} text={draft} />}
        {(hero || mobile) && (
          <button type="submit" onMouseDown={(e) => e.preventDefault()} title="Buscar" aria-label="Buscar" className={cx('ml-1 grid size-11 shrink-0 place-items-center rounded-full transition-colors', mobile ? 'bg-ink text-paper' : 'border border-line-2 bg-sunken text-ink hover:bg-line-2')}>
            {running ? <Spinner size={16} /> : <ArrowRight size={19} aria-hidden />}
          </button>
        )}
      </form>
      {hero && <PlaceChip className="mt-3 ml-1 max-w-full" />}

      {(mobile || showList) && <div className="search-panel" data-scroll>
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Sugerencias"
          className={mobile ? undefined : 'absolute inset-x-0 top-full z-40 mt-2 max-h-[min(420px,50dvh)] animate-fade overflow-y-auto rounded-2xl border border-line-2 bg-surface p-1.5 shadow-card'}
          onMouseDown={(e) => e.preventDefault()}
        >
          {items.map((item, i) => {
            const Icon = KIND_ICON[item.kind];
            return (
              <li key={`${item.kind}:${item.text}:${item.place?.id ?? ''}`} className="flex items-center" role="none">
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                  className={cx('flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-body text-ink', i === active && 'bg-sunken')}
                >
                  <Icon size={15} aria-hidden className={cx('shrink-0', item.place ? 'text-place' : 'text-ink-3')} />
                  <span className="min-w-0 flex-1 truncate">{item.text}</span>
                  {item.detail && <span className="shrink-0 text-note text-ink-3">{item.detail}</span>}
                </div>
                {item.kind === 'recent' && (
                  <IconButton size="sm" label={`Olvidar «${item.text}»`} onClick={() => useExplore.getState().forgetRecent(item.text)}>
                    <X size={14} />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {mobile && !draft.trim() && <SearchStart examples={EXAMPLES} onPick={(idea) => choose({ text: idea, kind: 'example' })} onLeave={close} />}
      </div>}
    </div>
  );
}

/* ─────────────── Filtros ─────────────── */

/** El lugar puesto en los filtros sigue ahí en la próxima búsqueda: se ve y se quita de un toque. */
function PlaceChip({ className, compact }: { className?: string; compact?: boolean }) {
  const countryCode = useExplore((s) => s.criteria.countryCode);
  const area = useExplore((s) => s.criteria.area);
  if (!countryCode && !area) return null;
  const label = filterChip(filterFrom(countryCode, area)!);
  // Arriba hay poco sitio: «Menos Chile» se entiende igual.
  const short = compact ? label.replace(/^Todos menos (.)/, 'Menos $1') : label;
  return (
    <button
      type="button"
      title={`Quitar el filtro de lugar: ${label}`}
      aria-label={`Quitar el filtro de lugar: ${label}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => useExplore.getState().setCriteria({ countryCode: '', area: undefined, scene: '' })}
      className={cx('inline-flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-full border border-line-2 px-3 text-note text-ink-2 transition-colors hover:border-ink-3 hover:text-ink', className)}
    >
      <Earth size={13} aria-hidden className="shrink-0 text-place" />
      <span className="truncate">{short}</span>
      <X size={13} aria-hidden className="shrink-0" />
    </button>
  );
}

/** Lo que la frase ya dice del lugar y la época: se muestra como entendido, sin tocar nada. */
function useReading(text: string) {
  return useMemo(() => {
    const read = text.trim() ? interpret(text) : null;
    const region = regionById(read?.regionId);
    const places = (read?.places ?? []).map((c) => countryByCode(c)?.name).filter(Boolean);
    return { place: read?.area && !places.length ? describeFilter(read.area) : region ? region.label : places.length && places.length < 3 ? places.join(' o ') : '', decade: read?.decade ? `Años ${read.decade.slice(2)}` : '' };
  }, [text]);
}

export function Choice({ on, children, onClick, className }: { on: boolean; children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cx('num rounded-full border px-3.5 text-label transition-colors', on ? 'border-transparent bg-line-2 font-medium text-ink' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink', className ?? 'h-9')}>
      {children}
    </button>
  );
}

export function Field({ label, aside, quiet, children }: { label: string; aside?: string; quiet?: boolean; children: ReactNode }) {
  return (
    <fieldset className="mt-5 first:mt-0">
      <legend className="mb-2 text-note text-ink-2">{label}{aside && <span className={cx('ml-2', quiet ? 'text-ink-3' : 'text-ink')}>{aside}</span>}</legend>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </fieldset>
  );
}

type Change = (patch: Partial<Criteria>, options?: { pinPopularity?: boolean }) => void;

/** Cuántas, qué tan conocidas, de dónde y de cuándo. */
export function FilterFields({ text, change, only }: { text: string; change: Change; /** Los que sirven a esta búsqueda. */ only?: AskField[] }) {
  const [picking, setPicking] = useState(false);
  const placeAnchor = useRef<HTMLButtonElement>(null);
  const criteria = useExplore((s) => s.criteria);
  const reading = useReading(text);
  const scenes = SCENES[criteria.countryCode] ?? [];
  const sceneOptions = useMemo<ComboOption[]>(() => scenes.map((s) => ({ value: s.label, label: s.label })), [scenes]);
  const count = snapCount(criteria.count);
  const chosen = filterFrom(criteria.countryCode, criteria.area);
  const has = (field: AskField) => !only || only.includes(field);
  return (
    <>
      {has('count') && <Field label="Cuántas canciones">
        {COUNT_CHOICES.map((n) => <Choice key={n} on={count === n} onClick={() => change({ count: n })}>{n}</Choice>)}
      </Field>}
      {has('popularity') && <Field label="Qué tan conocidas" aside={popularityInfo(criteria.popularity).hint.toLowerCase()} quiet>
        {POPULARITY.map((p) => <Choice key={p.id} on={criteria.popularity === p.id} onClick={() => change({ popularity: p.id }, { pinPopularity: true })}>{p.label}</Choice>)}
      </Field>}
      {has('place') && <Field label="De dónde" aside={!chosen && reading.place ? `la frase ya dice ${reading.place}` : undefined}>
        <button
          ref={placeAnchor}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={picking}
          aria-label={`Países: ${chosen ? filterChip(chosen) : 'Cualquier país'}`}
          onClick={() => setPicking(!picking)}
          className={cx('inline-flex h-9 max-w-full items-center gap-2 rounded-lg border px-3 text-label transition-colors hover:border-ink-3 hover:text-ink', chosen ? 'border-ink-3 font-medium text-ink' : 'border-line-2 text-ink-2')}
        >
          <span className="truncate">{chosen ? filterChip(chosen) : 'Cualquier país'}</span>
          <ChevronDown size={13} aria-hidden className="shrink-0 opacity-60" />
        </button>
        <PlacePicker commitOnClose anchor={placeAnchor.current} open={picking} onClose={() => setPicking(false)} value={chosen} onDone={(filter) => {
          const patch = patchFrom(filter);
          if (JSON.stringify(patchFrom(chosen)) !== JSON.stringify(patch)) change({ ...patch, scene: '' });
        }} />
        {sceneOptions.length > 0 && <Combobox label="Estilo" placeholder="Cualquier estilo" value={criteria.scene} options={sceneOptions} onChange={(scene) => change({ scene })} emptyLabel="Cualquier estilo" searchable={false} width={240} />}
      </Field>}
      {has('decade') && <Field label="De cuándo" aside={!criteria.decade && reading.decade ? `la frase ya dice ${reading.decade.toLowerCase()}` : undefined}>
        {DECADES.map((d) => <Choice key={d} on={criteria.decade === d} onClick={() => change({ decade: criteria.decade === d ? '' : d })} className="h-8 px-3">{d}</Choice>)}
      </Field>}
    </>
  );
}

/** Cuántos filtros hay puestos. */
export function useFiltersOn(): number {
  const c = useExplore((s) => s.criteria);
  const pinned = useExplore((s) => s.popularityPinned);
  return [filterFrom(c.countryCode, c.area), c.scene, c.decade, snapCount(c.count) !== DEFAULT_COUNT, pinned].filter(Boolean).length;
}
export const clearFilters = (text: string, change: Change) => change({ countryCode: '', area: undefined, scene: '', decade: '', count: DEFAULT_COUNT, popularity: inferredPopularity(text) }, { pinPopularity: false });

/** Los filtros del escritorio. Con resultados a la vista, cambiar algo busca de nuevo. En el teléfono se confirman antes de buscar (`AskSheet`). */
function FilterButton({ hero, text }: { hero: boolean; text: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const criteriaText = useExplore((s) => s.criteria.text);
  const onResults = useUi((s) => s.view === 'explore' && s.pane === 'results');
  const autoRun = onResults && !hero && text === criteriaText;
  const active = useFiltersOn();
  const change: Change = (patch, options) => {
    useExplore.getState().setCriteria(patch, options);
    // Cambiar varios seguidos es una sola búsqueda.
    if (autoRun && hasAnyFilter(useExplore.getState().criteria)) useExplore.getState().runSoon();
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={active ? `Filtros, ${active} en uso` : 'Filtros'}
        title="Cantidad, popularidad, lugar y época"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          searchInput()?.blur();
          setOpen(!open);
        }}
        className={cx('num relative grid shrink-0 place-items-center rounded-full transition-colors hover:bg-sunken hover:text-ink', hero ? 'size-11' : 'size-9', active ? 'text-ink' : 'text-ink-3')}
      >
        <SlidersHorizontal size={hero ? 18 : 16} aria-hidden />
        {active > 0 && <span aria-hidden className={cx('absolute size-1.5 rounded-full bg-ink', hero ? 'top-2 right-2' : 'top-1.5 right-1.5')} />}
      </button>
      <Floating focusInside anchor={anchor.current} open={open} onClose={() => setOpen(false)} align="end" width={416} className="rounded-2xl p-5">
        <FilterFields text={text} change={change} />
        <div className="sticky -bottom-5 mt-5 -mb-5 flex items-center justify-between border-t border-line bg-surface py-4">
          <button type="button" disabled={!active} onClick={() => clearFilters(text, change)} className="text-label text-ink-2 hover:text-ink disabled:opacity-40">Quitar filtros</button>
          <Button variant="primary" size="sm" onClick={() => {
            setOpen(false);
            if (autoRun) anchor.current?.focus({ preventScroll: true });
            else if (searchInput()) searchInput()!.form?.requestSubmit();
            else askPhrase('');
          }}>{autoRun ? 'Listo' : 'Buscar'}</Button>
        </div>
      </Floating>
    </>
  );
}
