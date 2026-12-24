import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Minus, Search, X } from '@/components/icons';
import { normalize } from '@shared/text';
import { COUNTRIES, countryByName, type ContinentCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { AREAS, CONTINENT_LIST, allowedCodes, cleanFilter, continentCodes, describeFilter, filterOf, ofPlace, type PlaceFilter } from '@/lib/placeFilter';
import { useUi } from '@/stores/ui';
import { Button, Floating } from './ui';

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es');
const LANDS = COUNTRIES.filter((c) => c.continent !== 'AN').sort(byName);
/** Zonas que no son un continente entero: aparecen al buscarlas («Caribe», «Balcanes»). */
const ZONES = AREAS.filter((a) => !CONTINENT_LIST.some((c) => c.label === a.label)).map((a) => ({ ...a, label: a.label.replace(/^(?:el|los) /, '').replace(/^./, (l) => l.toUpperCase()) }));

type State = 'on' | 'off' | 'some';

/** Una casilla: con una equis cuando lo marcado es lo que no se quiere. */
function Mark({ state, except }: { state: State; except: boolean }) {
  const Icon = state === 'some' ? Minus : except ? X : Check;
  return (
    <span aria-hidden className={cx('grid size-[19px] shrink-0 place-items-center rounded-sm border transition-colors', state === 'off' ? 'border-ink-3' : except ? 'border-ink bg-ink text-paper' : 'border-accent bg-cta text-cta-ink')}>
      {state !== 'off' && <Icon size={13} strokeWidth={3} />}
    </span>
  );
}

function Row({ name, state, except, onToggle, inner, hint }: { name: string; state: State; except: boolean; onToggle: () => void; inner?: boolean; hint?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={state === 'some' ? 'mixed' : state === 'on'} onClick={onToggle} className={cx('flex min-h-10 w-full min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 text-left hover:bg-sunken max-md:min-h-11', inner ? 'text-label text-ink-2' : 'text-body font-medium text-ink')}>
      <Mark state={state} except={except} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {hint && <span className="num shrink-0 text-note font-normal text-ink-3">{hint}</span>}
    </button>
  );
}

interface PlacePickerProps {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  value?: PlaceFilter;
  onDone: (filter: PlaceFilter | undefined) => void;
  /** Lo que hace el botón de abajo. */
  action?: string;
  /** En los filtros, cerrar ya deja puesto lo marcado; fuera de ellos solo cuenta el botón. */
  commitOnClose?: boolean;
  align?: 'start' | 'end';
}

/** De dónde pueden ser los artistas: continentes enteros, países sueltos, o todos menos los marcados. */
export function PlacePicker(props: PlacePickerProps) {
  // Se monta al abrir: siempre parte de lo que hay puesto.
  return props.open ? <Panel {...props} /> : null;
}

function Panel({ anchor, onClose, value, onDone, action = 'Listo', commitOnClose, align }: PlacePickerProps) {
  const [mode, setMode] = useState<PlaceFilter['mode']>(value?.mode ?? 'only');
  const [codes, setCodes] = useState(() => new Set(value?.codes));
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ContinentCode | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const except = mode === 'except';
  const filter = useMemo(() => cleanFilter(filterOf(mode, codes)), [mode, codes]);
  const everything = codes.size > 0 && !filter;

  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, []);

  // El globo enciende de dónde puede ser la música mientras se elige.
  useEffect(() => useUi.getState().setPicking(filter ? allowedCodes(filter) : null), [filter]);
  useEffect(() => () => useUi.getState().setPicking(null), []);

  const stateOf = (group: string[]): State => {
    const on = group.filter((c) => codes.has(c)).length;
    return on === 0 ? 'off' : on === group.length ? 'on' : 'some';
  };
  const toggle = (group: string[]) => {
    const next = new Set(codes);
    const full = stateOf(group) === 'on';
    for (const code of group) if (full) next.delete(code); else next.add(code);
    setCodes(next);
  };

  const q = normalize(query);
  const matches = useMemo(() => {
    if (!q) return null;
    const starts = (name: string) => normalize(name).split(/[\s(-]+/).some((word, i, all) => all.slice(i).join(' ').startsWith(q));
    const alias = countryByName(q)?.code;
    return {
      zones: [...CONTINENT_LIST.map((c) => ({ label: c.label, codes: continentCodes(c.code) })), ...ZONES].filter((z) => starts(z.label)),
      lands: LANDS.filter((c) => c.code === alias || starts(c.name) || starts(c.nameEn)),
    };
  }, [q]);

  const done = () => {
    onDone(filter);
    onClose();
  };
  const close = () => (commitOnClose ? done() : onClose());

  /** Flechas para recorrer las casillas sin pasar por cada una con el tabulador. */
  const onArrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, [role="checkbox"]')];
    const next = all[all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
  };

  const summary = everything
    ? except ? 'Así no queda ningún país' : 'Cualquier país'
    : filter
      ? `Artistas ${ofPlace(describeFilter(filter))}`
      : except ? 'Marca los que no quieres' : 'Cualquier país';

  return (
    <Floating focusInside anchor={anchor} open onClose={close} align={align} width={384} className="flex flex-col !overflow-hidden rounded-2xl !p-0 max-md:shadow-2xl">
      <div className="shrink-0 px-4 pt-4">
        <div className="flex gap-1 rounded-full border border-line-2 p-1" role="group" aria-label="Qué hacer con los países marcados">
          {([['only', 'Solo estos'], ['except', 'Todos menos estos']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)} className={cx('h-9 flex-1 rounded-full text-label transition-colors', mode === id ? 'bg-line-2 font-medium text-ink' : 'text-ink-2 hover:text-ink')}>{label}</button>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onArrows}>
        <div className="mx-4 mt-3 flex shrink-0 items-center gap-2.5 border-b border-line-2 px-1">
          <Search size={15} aria-hidden className="text-ink-3" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              // Con un solo país posible (o el nombre exacto), Intro lo marca y deja escribir el siguiente.
              const first = matches && (matches.lands.find((c) => normalize(c.name) === q)?.code ?? (matches.zones.length ? undefined : matches.lands[0]?.code));
              const group = first ? [first] : matches?.zones[0]?.codes;
              if (!group) return;
              toggle(group);
              setQuery('');
            }}
            aria-label="Buscar país o región"
            placeholder="Buscar país o región"
            className="h-11 min-w-0 flex-1 bg-transparent text-lead text-ink outline-none placeholder:text-ink-3 md:text-body"
          />
          {query && <button type="button" aria-label="Borrar" onClick={() => setQuery('')} className="grid size-8 place-items-center text-ink-3 hover:text-ink"><X size={15} /></button>}
        </div>
        <div role="group" aria-label={except ? 'Países que no quieres' : 'Países que quieres'} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2.5 py-2 md:max-h-[336px]">
          {matches ? (
            <>
              {matches.zones.map((z) => <Row key={z.label} name={z.label} state={stateOf(z.codes)} except={except} onToggle={() => toggle(z.codes)} hint={`${z.codes.length} países`} />)}
              {matches.lands.map((c) => <Row key={c.code} inner name={c.name} state={stateOf([c.code])} except={except} onToggle={() => toggle([c.code])} />)}
              {!matches.zones.length && !matches.lands.length && <p className="px-2.5 py-5 text-label text-ink-3">No hay ningún país con ese nombre.</p>}
            </>
          ) : CONTINENT_LIST.map((c) => {
            const group = continentCodes(c.code);
            const open = expanded === c.code;
            const some = group.filter((code) => codes.has(code)).length;
            return (
              <div key={c.code}>
                <div className="flex items-center">
                  <Row name={c.label} state={stateOf(group)} except={except} onToggle={() => toggle(group)} hint={some && some < group.length ? `${some} de ${group.length}` : `${group.length}`} />
                  <button type="button" aria-expanded={open} aria-label={`${open ? 'Ocultar' : 'Ver'} los países de ${c.label}`} onClick={() => setExpanded(open ? null : c.code)} className="grid size-10 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-sunken hover:text-ink max-md:size-11">
                    <ChevronDown size={16} aria-hidden className={cx('transition-transform', open && 'rotate-180')} />
                  </button>
                </div>
                {open && (
                  <div className="mb-1.5 ml-[19px] border-l border-line-2 pl-2">
                    {LANDS.filter((l) => l.continent === c.code).map((l) => <Row key={l.code} inner name={l.name} state={stateOf([l.code])} except={except} onToggle={() => toggle([l.code])} />)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3">
        <p className="min-w-0 flex-1 text-label leading-snug text-ink-2" aria-live="polite">
          <span className="line-clamp-2">{summary}</span>
          {codes.size > 0 && <button type="button" className="link text-note text-ink-3 hover:text-ink" onClick={() => setCodes(new Set())}>Quitar todo</button>}
        </p>
        <Button variant="primary" size="sm" className="max-md:min-h-11 max-md:px-5" disabled={(everything && except) || (!commitOnClose && !filter)} onClick={done}>{action}</Button>
      </div>
    </Floating>
  );
}
