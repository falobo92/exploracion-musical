import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookMarked, Info, Check, ChevronDown, Ellipsis, ExternalLink, Play, RefreshCw, Route, Share, SlidersHorizontal, Sparkles, Square } from '@/components/icons';
import { centuryMeant } from '@shared/searchIntent';
import { DEFAULT_CHOICES, resolveChoice } from '@shared/aiModels';
import type { MusicBrainzStatus } from '@shared/bridge';
import { regionById } from '@shared/regions';
import type { Popularity, Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { askNew, askPhrase } from '@/lib/askFirst';
import { cx } from '@/lib/cx';
import { nameWidth } from '@/lib/nameWidth';
import { hasAnyFilter, POPULARITY, popularityInfo } from '@/lib/discovery';
import { retryArtistVerification } from '@/lib/enrich';
import { cleanStory, type ExploreNote } from '@/lib/exploreRun';
import { formatAgo, plural } from '@/lib/format';
import { openPlaceId } from '@/lib/go';
import { interpret } from '@/lib/interpret';
import { WHY_OUT, type LeftOut } from '@/lib/leftOut';
import { TRACK_SORT_OPTIONS, sortTracks, type TrackSort } from '@/lib/sortTracks';
import { trackTrust } from '@/lib/trust';
import { bridge, isDesktop } from '@/platform/bridge';
import { openSearch } from '@/lib/openSearch';
import { SiftButton } from '../phone/SiftSheet';
import { NO_SIFT, UNPLACED, options as siftOptions, sift, siftCount, type Option as SiftOption } from '@/lib/sift';
import { useAsked, useHeard, useOrder, useSifted } from '@/hooks/useShown';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useActiveAi } from '@/stores/accounts';
import { shownQuery, useExplore } from '@/stores/explore';
import { usePlayer } from '@/stores/player';
import { setAiChoice, useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { AiLine } from '@/components/atlas/AiLine';
import { MissingData } from './MissingData';
import { placesOf, tracksIn, useCityOf, type ResultPlace } from '@/hooks/useSpots';
import { listenToCity } from '@/lib/cityMusic';
import { countryOfTrack, useLibrary } from '@/stores/library';
import { TrackList, byTrust, removeItem, type Asked } from '@/components/tracks';
import { PASS_LABEL } from '@/components/PassTo';
import { MADNESS_FLAVORS } from '@/lib/madness';
import { SheetHead, SheetTitle, useInSheet } from '@/components/MobileSheet';
import { Choice, Field } from '@/components/Search';
import { Button, Combobox, IconButton, Menu, Modal, type MenuItem } from '@/components/ui';

/** Las acciones de la lista en el teléfono: una con su nombre y las demás en redondo, para que quepan a 320 px. */
const CHIP = 'sheet-main inline-flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-line-2 px-4 text-label font-medium text-ink active:bg-sunken disabled:opacity-45';
const ROUND = 'flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-full border border-line-2 text-label text-ink active:bg-sunken';
const capitalize = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const paragraphsOf = (note: ExploreNote) => cleanStory(note.story).split('\n\n').filter(Boolean);

/** La historia editorial visible de entrada (2–3 líneas limpias, desplegable si es larga). */
function SelectionStory({ note, mobile }: { note: ExploreNote; mobile: boolean }) {
  const [open, setOpen] = useState(false);
  if (note.storyStatus !== 'done') return null;
  const paragraphs = paragraphsOf(note);
  if (!paragraphs.length) return null;
  const source = note.source;
  const content = (
    <>
      <div className="prose-note py-1.5">{paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
      {source && <p className="mb-2 text-note text-ink-3">
        {source.url ? <button type="button" className="link hover:text-ink" onClick={() => void bridge.system.openExternal(source.url!)}>{source.label}</button> : source.label}
      </p>}
    </>
  );
  if (!mobile) {
    return (
      <div className="mt-6 max-w-[60ch] [@media(max-height:800px)]:mt-3">
        <div className={cx('prose-note text-label leading-relaxed text-ink-2', !open && 'line-clamp-3')}>
          {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-note text-ink-3">
          {(paragraphs.length > 1 || paragraphs[0].length > 180) && (
            <button type="button" className="link min-h-6 hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Leer menos' : 'Leer contexto completo'}
            </button>
          )}
          {(paragraphs.length > 1 || paragraphs[0].length > 180) && source && <span aria-hidden>·</span>}
          {source && (
            source.url
              ? <button type="button" className="link min-h-6 hover:text-ink" onClick={() => void bridge.system.openExternal(source.url!)}>{source.label}</button>
              : <span>{source.label}</span>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      <button type="button" aria-label="Sobre esta selección" title="Historia" aria-haspopup="dialog" aria-expanded={open}
        className={ROUND}
        onClick={() => setOpen(true)}>
        <Info size={17} aria-hidden />
      </button>
      <Modal open={open} title={note.title} onClose={() => setOpen(false)}>
        <article className="selection-text">{content}</article>
      </Modal>
    </>
  );
}

/** Avisos durante la búsqueda, incluso si no hay historia. */
function NoteStatus({ note }: { note: ExploreNote }) {
  const ai = useActiveAi();
  const saved = useSettings((s) => (ai ? s.aiChoices[ai.id] : undefined));
  const effort = ai ? resolveChoice(ai, saved).effort : undefined;
  const slow = Boolean(ai && effort && ['high', 'xhigh', 'max'].includes(effort) && /tiempo|tardó|dejó de responder/i.test(note.aiProblem ?? ''));
  return (
    <>
      {note.aiProblem && (
        <p className={cx('mt-3 text-label', note.aiEmpty ? 'text-ink-3' : 'text-warn')}>
          {note.aiProblem}{' '}
          {note.aiEmpty ? null : slow ? (
            <button type="button" className="link" onClick={() => {
              const quick = DEFAULT_CHOICES[ai!.id];
              setAiChoice(ai!.id, { model: quick.model, effort: quick.effort });
              void useExplore.getState().run(undefined, { fresh: true });
            }}>
              Usar el modo rápido y reintentar
            </button>
          ) : (
            <button type="button" className="link" onClick={() => useUi.getState().showSettings('ai')}>Revisar en Ajustes</button>
          )}
        </p>
      )}
      {note.storyStatus === 'loading' && <p className="mt-3 text-label text-ink-3" aria-live="polite">{ai ? `${ai.label} está escribiendo la nota…` : 'Buscando contexto…'}</p>}
    </>
  );
}

/** El estado de MusicBrainz mientras quedan artistas por comprobar. */
function useCatalogStatus(active: boolean): { status?: MusicBrainzStatus; seconds: number } {
  const [status, setStatus] = useState<MusicBrainzStatus>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const read = bridge.musicbrainz.status;
    if (!active || !read) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const next = await read().catch(() => undefined);
      if (!alive) return;
      setNow(Date.now());
      setStatus(next);
      timer = setTimeout(poll, next?.open ? 1000 : 5000);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active]);
  return { status, seconds: status?.open && status.retryAt ? Math.max(0, Math.ceil((status.retryAt - now) / 1000)) : 0 };
}

/** Cuántas hay y cuántas están comprobadas. */
function countOf(tracks: Track[], asked: Asked, running: boolean, where = ''): string {
  const count = plural(tracks.length, 'canción', 'canciones');
  const strict = Boolean(asked.strictPremise || asked.strictName || asked.strictCountries?.length || asked.strictRegion || asked.strictGenres?.length || asked.strictPeriod || asked.conditions);
  if (!strict || !tracks.length) return count;
  const levels = tracks.map((t) => trackTrust(t, asked).level);
  const checked = levels.filter((l) => l === 'checked').length;
  const near = tracks.filter((t) => t.match?.near && !t.kept);
  if (near.length) return [count, checked && `${checked} ${checked === 1 ? 'comprobada' : 'comprobadas'}`, `${near.length} con toques de ${near[0].match!.near}`].filter(Boolean).join(', ');
  const strong = levels.filter((l) => l === 'strong').length;
  if (strong || levels.includes('maybe')) return [count, checked && `${checked} con fuentes`, strong && `${strong} muy ${strong === 1 ? 'afín' : 'afines'}`].filter(Boolean).join(', ');
  if (checked === tracks.length) return `${count}, todas comprobadas${where}`;
  if (checked) return `${count}, ${checked} ${checked === 1 ? 'comprobada' : 'comprobadas'}${where}`;
  return running ? count : `${count}, ninguna comprobada todavía`;
}

/** Una línea que dice cuánto se puede confiar en la lista, y qué hacer si falta algo. */
function Standing({ tracks, asked, running, short, stalled, lands, requested, rest, fallback }: { tracks: Track[]; asked: Asked; running: boolean; short: boolean; /** Quedó corta porque YouTube dejó de contestar. */ stalled?: boolean; /** De cuántos países son. */ lands: number; requested: number; /** Solo lo que falta: la cuenta ya está en la cabecera. */ rest?: boolean; /** Lo que se dice en su línea cuando no falta nada. */ fallback?: string }) {
  const unplaced = tracks.filter((t) => t.countryUnchecked).length;
  const { status, seconds } = useCatalogStatus(running || unplaced > 0);
  const again = !running && unplaced > 0 && !seconds;
  if (rest && (running || !short) && !again && !(status?.open && !running && unplaced > 0)) return fallback ? <p className="text-label text-ink-3">{fallback}</p> : null;
  return (
    <p className={cx('num text-ink-2', rest ? 'text-label' : 'text-body')}>
      {!rest && <>{countOf(tracks, asked, running, asked.strictPremise ? ' con fuentes' : ' en catálogos')}{lands > 1 && ` de ${lands} países`}.</>}
      {!running && short && ` Pediste ${requested}: ${stalled ? 'YouTube dejó de contestar antes de completarlas.' : 'no encontré más que se acerquen a lo que buscas.'}`}
      {status?.open && !running && unplaced > 0 && ` MusicBrainz no responde ahora${seconds > 5 ? `; vuelve en ${seconds} s` : ''}.`}
      {again && <> {unplaced} con país sin confirmar (<b className="font-semibold text-warn">?</b>). <button type="button" className="link hover:text-ink" onClick={() => retryArtistVerification(tracks)}>Comprobar</button></>}
    </p>
  );
}

/** Otras búsquedas a un toque: por dónde seguir, o la otra lectura de lo que se escribió. */
function Directions({ items, title, className }: { items?: Array<{ label: string; text: string }>; title: string; className?: string }) {
  if (!items?.length) return null;
  return (
    <section className={className}>
      <h2 className="text-label text-ink-3">{title}</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.map((d) => <button key={d.text} type="button" onClick={() => askPhrase(d.text)} className="min-h-10 rounded-full border border-line-2 px-4 text-left text-label text-ink-2 transition-colors hover:border-ink-3 hover:text-ink active:bg-sunken">{d.label}</button>)}
      </div>
    </section>
  );
}

/** Cómo se llegó a esta lista. Al final, para quien quiera saberlo. */
function Method({ note }: { note: ExploreNote }) {
  if (!note.method && !note.selection) return null;
  return (
    <details className="group mt-9 border-t border-line pt-4 text-label">
      <summary className="min-h-8 cursor-pointer content-center text-ink-2 hover:text-ink max-md:min-h-11">Cómo se eligieron</summary>
      {note.selection && <p className="mt-2 max-w-[68ch] text-ink-2">{note.selection}</p>}
      {note.method && <p className="mt-2 max-w-[68ch] whitespace-pre-line text-ink-2">{note.method}</p>}
      {note.sceneSources?.length ? <p className="mt-2 text-ink-3">Fuentes: {note.sceneSources.join(', ')}.</p> : null}
    </details>
  );
}

/** Lo que la búsqueda encontró y no dejó en la lista: se puede escuchar, y agregar si interesa. */
function LeftOutList({ rows, open, onToggle, label }: { rows: LeftOut[]; open: boolean; onToggle: (open: boolean) => void; label: string }) {
  const groups = WHY_OUT.map((g) => ({ ...g, tracks: rows.filter((r) => r.why === g.why).map((r) => r.track) })).filter((g) => g.tracks.length);
  return (
    <details id="left-out" open={open} onToggle={(e) => onToggle(e.currentTarget.open)} className="group mt-9 scroll-mt-4 border-t border-line pt-4">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-lead font-medium text-ink">
        Quedaron fuera <span className="num font-normal text-ink-3">{rows.length}</span>
        <ChevronDown size={16} className="ml-auto text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {open && groups.map((g) => (
        <section key={g.label} className="mt-4">
          <h3 className="mb-1 text-label text-ink-3">{g.label}</h3>
          <TrackList
            tracks={g.tracks}
            label={`${label}: quedaron fuera`}
            meta={(t) => <button type="button" className="link text-note text-ink-2 hover:text-ink" aria-label={`Agregar ${t.title} a la lista`} onClick={() => useExplore.getState().keep(t.id)}>Agregar a la lista</button>}
          />
        </section>
      ))}
    </details>
  );
}

/** De dónde son las canciones: el mismo reparto que se ve en el globo, en un solo control. */
function PlaceFilter({ places, all, chosen }: { places: ResultPlace[]; all: number; chosen: string | null }) {
  const options = useMemo(() => places.map((p) => ({ value: p.id, label: p.name, hint: String(p.tracks.length) })), [places]);
  if (places.length < 2) return null;
  return (
    <Combobox
      className="h-8 border-0 !px-0"
      value={chosen ?? ''}
      options={options}
      placeholder="Todos los lugares"
      label="Ver solo las canciones de un lugar"
      emptyLabel={`Todos los lugares (${all})`}
      searchPlaceholder="Buscar un lugar…"
      searchable={places.length > 9}
      onChange={(id) => useUi.getState().setResultPlace(id || null)}
    />
  );
}

const REACH: Record<Popularity, string> = { hidden: 'hasta 50 mil', cult: '50 mil a 1 M', any: 'sin filtro', known: 'más de 1 M' };

function choosePopularity(id: Popularity): void {
  const store = useExplore.getState();
  if (id === store.criteria.popularity) return;
  if (store.note?.similarTo && store.base) return void store.similar(store.base.tracks, store.base.title, id);
  // Con una lista abierta solo se elige cómo será la parecida.
  if (store.note?.list) return store.setCriteria({ popularity: id });
  void store.run({ popularity: id });
}

const popularityItems = (chosen: Popularity) => POPULARITY.map((p, i): MenuItem => ({ label: p.label, hint: REACH[p.id], heading: i ? undefined : 'Buscar otra vez, por popularidad', checked: p.id === chosen, icon: p.id === chosen ? <Check size={15} /> : <span />, onSelect: () => choosePopularity(p.id) }));

const SIFT_MOST = 9;
function SiftGroup({ label, items, value, onPick }: { label: string; items: SiftOption[]; value: string; onPick: (value: string) => void }) {
  const [all, setAll] = useState(false);
  if (items.length < 2 && !value) return null;
  const shown = all ? items : items.filter((o, i) => i < SIFT_MOST || o.value === value);
  return (
    <Field label={label}>
      {shown.map((o) => <Choice key={o.value} on={o.value === value} onClick={() => onPick(o.value === value ? '' : o.value)}>{o.label}<span className="ml-1.5 opacity-65">{o.count}</span></Choice>)}
      {items.length > shown.length && <button type="button" className="px-2 text-label text-ink-2" onClick={() => setAll(true)}>{items.length - shown.length} más</button>}
    </Field>
  );
}

/** Hoja única de filtros en móvil que integra Popularidad junto con los filtros locales (sin doble hoja encadenada). */
function ResultsSiftButton({ className, showPopularity }: { className?: string; showPopularity: boolean }) {
  const [open, setOpen] = useState(false);
  const on = useUi((s) => siftCount(s.sift) + (s.resultPlace ? 1 : 0));
  const popularity = useExplore((s) => s.criteria.popularity);
  const running = useExplore((s) => s.status === 'running');
  const activeCount = on + (showPopularity && popularity !== 'any' ? 1 : 0);
  if (!showPopularity) return <SiftButton bare className={className} />;
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" aria-label={activeCount ? `Filtrar lo encontrado, ${activeCount} en uso` : 'Filtrar lo encontrado'} onClick={() => setOpen(true)}>
        <SlidersHorizontal size={16} aria-hidden className={activeCount ? 'text-place' : undefined} />{activeCount > 0 && <span className="num text-place">{activeCount}</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Filtrar lo encontrado">
        {open && <ResultsSiftBody showPopularity={showPopularity} running={running} popularity={popularity} onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function ResultsSiftBody({ showPopularity, running, popularity, onDone }: { showPopularity: boolean; running: boolean; popularity: Popularity; onDone: () => void }) {
  const results = useExplore((s) => s.results);
  const by = useUi((s) => s.sift);
  const place = useUi((s) => s.resultPlace);
  const cache = useLibrary((s) => s.artistCountry);
  const asked = useAsked();
  const heard = useHeard();
  const cityOf = useCityOf(results);
  const left = useOrder().length;
  const { styles, decades, sure, fresh, places } = useMemo(() => {
    const context = { asked, heard };
    const kept = sift(results, by, context);
    const rows = placesOf(results, cityOf, cache).map((p) => ({ value: p.id, label: p.name, count: tracksIn(kept, p.id, cityOf, cache, true).length }));
    const loose = tracksIn(kept, UNPLACED, cityOf, cache, true).length;
    const places: SiftOption[] = [...rows, { value: UNPLACED, label: 'Sin lugar', count: loose }].filter((o) => o.count || o.value === place);
    return { ...siftOptions(tracksIn(results, place, cityOf, cache), by, context), places };
  }, [results, by, place, cache, asked, heard, cityOf]);
  const set = useUi.getState().setSift;
  const total = tracksIn(results, place, cityOf, cache).length;
  return (
    <div className="phone-sheet">
      {showPopularity && (
        <Field label="Popularidad" aside={popularityInfo(popularity).hint.toLowerCase()} quiet>
          {POPULARITY.map((p) => (
            <Choice
              key={p.id}
              on={p.id === popularity}
              onClick={() => {
                if (!running) {
                  choosePopularity(p.id);
                  onDone();
                }
              }}
            >
              {p.label}
            </Choice>
          ))}
        </Field>
      )}
      <SiftGroup label="De dónde" items={places} value={place ?? ''} onPick={(id) => useUi.getState().setResultPlace(id || null)} />
      <SiftGroup label="Estilo" items={styles} value={by.style} onPick={(style) => set({ style })} />
      <SiftGroup label="Década" items={decades} value={by.decade} onPick={(decade) => set({ decade })} />
      {(by.sure || by.fresh || (sure > 0 && sure < total) || (fresh > 0 && fresh < total)) && (
        <Field label="Solo">
          {(by.sure || (sure > 0 && sure < total)) && <Choice on={by.sure} onClick={() => set({ sure: !by.sure })}>Con fuente que lo confirma<span className="ml-1.5 opacity-65">{sure}</span></Choice>}
          {(by.fresh || (fresh > 0 && fresh < total)) && <Choice on={by.fresh} onClick={() => set({ fresh: !by.fresh })}>Las que no he escuchado<span className="ml-1.5 opacity-65">{fresh}</span></Choice>}
        </Field>
      )}
      <div className="phone-sheet-end">
        {(siftCount(by) > 0 || place) && <button type="button" onClick={() => { set(NO_SIFT); useUi.getState().setResultPlace(null); }}>Quitar filtros</button>}
        <Button variant="primary" size="lg" className="flex-1" onClick={onDone}>Ver {plural(left, 'canción', 'canciones')}</Button>
      </div>
    </div>
  );
}

/** Qué tan conocida se quiere la música. Se cambia aquí mismo y la búsqueda (o la lista parecida) se rehace. */
function PopularityPick({ running }: { running: boolean }) {
  const popularity = useExplore((s) => s.criteria.popularity);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <div className="shrink-0 text-label">
      <button ref={anchor} type="button" aria-haspopup="menu" aria-expanded={open} disabled={running} onClick={() => setOpen(!open)} className="inline-flex min-h-8 items-center gap-1.5 text-ink-3 hover:text-ink disabled:opacity-50">
        <span className="sr-only">Popularidad: </span><span>{popularity === 'any' ? 'Popularidad' : popularityInfo(popularity).label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} items={popularityItems(popularity)} />
    </div>
  );
}

/** Otra vuelta de lo mismo, con otras canciones. */
export function repeatSearch(): void {
  const store = useExplore.getState();
  const { note } = store;
  if (note?.city) return void listenToCity(note.city.code, note.city.name, false);
  void (note?.forYou ? store.forYou() : note?.novelty ? store.discoverNew() : store.again());
}
export const againLabel = (note: ExploreNote | null) => (note?.madness ? 'Otra locura' : note?.forYou || note?.mix ? 'Otra mezcla' : note?.novelty ? 'Otro país' : note?.similarTo ? 'Otra parecida' : 'Otras canciones');

export function Results() {
  const mobile = useIsMobile();
  const inSheet = useInSheet();
  const results = useExplore((s) => s.results);
  const note = useExplore((s) => s.note);
  const status = useExplore((s) => s.status);
  const progress = useExplore((s) => s.progress);
  const error = useExplore((s) => s.error);
  const text = useExplore((s) => s.criteria.text);
  const popularity = useExplore((s) => s.criteria.popularity);
  const requested = useExplore((s) => s.criteria.count);
  const canRepeat = useExplore((s) => hasAnyFilter(s.criteria) || Boolean(s.base));
  const base = useExplore((s) => s.base);
  const running = status === 'running';
  const title = note?.title ?? 'Exploración';
  const [sort, setSort] = useState<TrackSort>('relevance');
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const leftOut = note?.leftOut ?? [];
  const [showOut, setShowOut] = useState(false);
  const openOut = () => {
    setShowOut(true);
    useUi.getState().setSheet('full');
    requestAnimationFrame(() => document.getElementById('left-out')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  useEffect(() => setSort('relevance'), [note?.title]);
  const cityOf = useCityOf(results);
  const cache = useLibrary((s) => s.artistCountry);
  const only = useUi((s) => s.resultPlace);
  const spread = useMemo(() => placesOf(results, cityOf, cache), [results, cityOf, cache]);
  const lands = useMemo(() => new Set(results.map((t) => countryOfTrack(t, cache)).filter(Boolean)).size, [results, cache]);
  const kept = useSifted(results);
  const displayed = useMemo(() => sortTracks(tracksIn(kept, only, cityOf, cache), sort), [kept, only, cityOf, cache, sort]);
  const meant = note?.strictPremise && centuryMeant(note.strictPremise);
  const asked = useAsked();
  // El tempo casi nunca se pide: ordenar por él solo se ofrece si hay datos.
  const sorts = useMemo(() => TRACK_SORT_OPTIONS.filter((o) => !o.value.startsWith('bpm') || results.filter((t) => t.bpm).length >= 3), [results]);
  // Con un continente entero, los países que de verdad salieron.
  const named = note?.strictLabel ? results.flatMap((t) => t.countryCode ?? []) : note?.countries ?? [];
  const places = [...new Set(named)].map((c) => countryByCode(c)).filter((c) => c !== undefined);
  const region = regionById(note?.strictRegion);
  // Se escucha en el orden en que se ve: primero lo comprobado.
  const listen = () => usePlayer.getState().playList(byTrust(displayed, asked).flatMap((g) => g.items.map((i) => displayed[i])), 0, title);
  // El lugar y la época que se entendieron, si el título no los dice ya.
  const summary = useMemo(() => text ? interpret(text)?.summary : undefined, [text]);
  const read = note && note.interpretation !== summary && (!note.forYou || results.length) ? note.interpretation : '';
  const home = useUi((s) => !s.mapCountry && !s.mapContinent);
  const returnToMap = () => useUi.getState().setPane('places');
  const personal = note?.forYou && !running && !results.length;
  // La historia y los datos pendientes deben tener identidades distintas aunque
  // procedan de la misma búsqueda. Las claves repetidas dejaban filas huérfanas.
  const story = note && <SelectionStory key={`historia-${note.title}`} note={note} mobile={mobile} />;
  const again = againLabel(note);

  const another: MenuItem | null = note?.list && base
    ? { label: 'Crear una parecida', icon: <Sparkles size={15} />, disabled: running, onSelect: () => void useExplore.getState().similar(base.tracks, base.title) }
    : note?.madness || note?.forYou || note?.novelty || note?.city || note?.mix || canRepeat
      ? { label: again, icon: <RefreshCw size={15} />, disabled: running, onSelect: repeatSearch }
      : null;
  const pass = { label: PASS_LABEL, icon: <ExternalLink size={15} />, onSelect: () => useUi.getState().openDialog('pass', title, displayed) };
  const popularityPick = !note?.madness && !note?.mix && !note?.forYou && !note?.city;
  const heading = running && !note ? capitalize(text) || 'Buscando' : title;
  const save = () => useUi.getState().openDialog('save', title, displayed);
  const moreMenu = (
    <>
      <IconButton ref={more} size="lg" label={mobile ? 'Más opciones de la lista' : 'Ordenar, pasar y exportar'} active={menu} onClick={() => setMenu(!menu)}><Ellipsis size={mobile ? 20 : 18} /></IconButton>
      <Menu anchor={more.current} open={menu} align={mobile ? 'end' : 'start'} onClose={() => setMenu(false)} items={[
        ...(lands > 1 ? [{ label: 'Hacer un viaje', icon: <Route size={15} />, disabled: running, onSelect: () => useUi.getState().openDialog('journey', title, displayed) }] : []),
        ...(!isDesktop ? [pass] : []),
        ...(results.length > 1 ? sorts.map((o, i): MenuItem => ({ label: o.label, checked: sort === o.value, ...(i ? {} : { heading: 'Ordenar', divider: true }), icon: sort === o.value ? <Check size={15} /> : undefined, disabled: running, onSelect: () => setSort(o.value) })) : []),
        { label: 'Exportar la lista', icon: <Share size={15} />, divider: true, onSelect: () => useUi.getState().openDialog('export', title, displayed, { query: shownQuery(), note }) },
      ]} />
    </>
  );
  return (
    <>
      {!mobile && <button type="button" className="mb-3 flex min-h-8 items-center gap-2 text-label text-ink-2 hover:text-ink [@media(max-height:800px)]:mb-1.5" onClick={returnToMap}>
        <ArrowLeft size={16} aria-hidden />{home ? 'Volver al atlas' : 'Volver al lugar'}
      </button>}
      {mobile && inSheet ? (
        <SheetHead>
          <SheetTitle title={heading} list={title} onPlay={displayed.length ? listen : undefined} aside={displayed.length > 0 && moreMenu}
            detail={running ? <span aria-live="polite">{progress || 'Buscando…'}</span> : results.length ? countOf(results, asked, false) : undefined} />
        </SheetHead>
      ) : mobile ? (
        <div className="mb-3 flex items-start justify-between gap-3 pt-1">
          <div className="min-w-0 flex-1">
            <h1 style={nameWidth(heading)} className={cx('results-title headline text-ink', title.length > 28 ? 'text-heading' : 'text-display')}>
              <span className="line-clamp-2 text-balance">{heading}</span>
            </h1>
            <p className="num mt-1 text-note text-ink-3" aria-live="polite">
              {running ? (progress || 'Buscando…') : results.length ? (note?.interpretation || countOf(results, asked, false)) : undefined}
            </p>
          </div>
          {displayed.length > 0 && moreMenu}
          {displayed.length > 0 && (
            <button type="button" onClick={listen} aria-label="Escuchar todo" className="grid size-12 shrink-0 place-items-center rounded-full bg-cta text-cta-ink">
              <Play size={20} className="ml-0.5 fill-current" aria-hidden />
            </button>
          )}
        </div>
      ) : (
        <h1 style={nameWidth(heading)} className={cx('results-title headline text-ink [@media(max-height:800px)]:text-display', title.length > 34 ? 'text-hero' : 'text-page')}>
          <span>{heading}</span>
        </h1>
      )}
      {note?.madness && (
        <div role="group" aria-label="Intensidad de Locura" className={cx('segments', mobile ? 'sheet-segments' : 'mt-4')}>
          {MADNESS_FLAVORS.map((f) => (
            <button key={f.id} type="button" disabled={running} aria-pressed={note.madness === f.id} title={f.hint} onClick={() => void useExplore.getState().madness(f.id)}>{f.label}</button>
          ))}
        </div>
      )}
      {mobile && (displayed.length > 0 || running) && (
        <div className="sheet-tools">
          {running && <button type="button" className={CHIP} onClick={() => useExplore.getState().cancel()}><Square size={13} className="shrink-0 fill-current" aria-hidden /><span className="truncate">Detener</span></button>}
          {displayed.length > 0 && <>
            {another && <button type="button" className={CHIP} disabled={another.disabled} onClick={another.onSelect}><span className="shrink-0">{another.icon}</span><span className="truncate">{another.label}</span></button>}
            {(results.length > 1 || popularityPick) && <ResultsSiftButton className={ROUND} showPopularity={popularityPick} />}
            <button type="button" className={ROUND} aria-label="Guardar la lista" title="Guardar" onClick={save}><BookMarked size={17} aria-hidden /></button>
            {story}
          </>}
        </div>
      )}
      <div className={mobile ? 'mt-1' : 'mt-4 [@media(max-height:800px)]:mt-2'}>
        {results.length > 0 && <Standing rest={mobile} fallback={mobile ? MADNESS_FLAVORS.find((f) => f.id === note?.madness)?.hint : undefined} tracks={results} asked={asked} running={running} short={Boolean((note?.strictGenres?.length || note?.strictPremise || note?.madness || note?.mix) && results.length < requested)} stalled={note?.stalled} lands={lands} requested={requested} />}
        {leftOut.length > 0 && !running && results.length < requested && (
          <p className="text-label text-ink-3">
            <button type="button" className="link hover:text-ink" onClick={openOut}>{leftOut.length === 1 ? 'Ver la que quedó fuera' : `Ver las ${leftOut.length} que quedaron fuera`}</button>
          </p>
        )}
        {read && <p className="mt-1 text-label text-ink-3">{read}</p>}
        {note?.alternatives?.map((a) => (
          <p key={a.text} className="mt-1 text-label text-ink-3">¿Buscabas <button type="button" className="link hover:text-ink" onClick={() => askPhrase(a.text)}>{a.label}</button>?</p>
        ))}
        {!running && results.length > 0 && (note?.cachedAt || note?.knowledge) && (
          <p className="mt-1 text-label text-ink-3">
            {note.knowledge ? 'Armada con canciones que ya se comprobaron en otras búsquedas.' : `Guardada ${formatAgo(note.cachedAt!)}.`}{' '}
            <button type="button" className="link hover:text-ink" onClick={() => void useExplore.getState().run(undefined, { fresh: true })}>Buscar de nuevo</button>
          </p>
        )}
      </div>
      {running && !mobile && (
        <div className="mt-4 flex items-center gap-3 text-label text-ink-2" aria-live="polite">
          <div className="loading-line h-1 w-14 shrink-0 rounded-full bg-line-2" />
          <span className="min-w-0 flex-1 truncate">{progress || 'Buscando…'}</span>
          <Button size="sm" onClick={() => useExplore.getState().cancel()}>Detener</Button>
        </div>
      )}
      <div role="status" className="sr-only" aria-atomic="true">
        {!running && (results.length ? `${title}. ${plural(results.length, 'canción', 'canciones')}.` : error || 'Sin resultados.')}
      </div>
      {!mobile && displayed.length > 0 && (
        <>
          <div className="results-actions mt-5 flex items-center gap-2 [@media(max-height:800px)]:mt-3">
            <Button variant="primary" size="lg" icon={<Play size={16} className="fill-current" />} onClick={listen}>Escuchar</Button>
            <Button size="lg" onClick={save}>Guardar</Button>
            {another && <IconButton size="lg" label={another.label} disabled={another.disabled} onClick={another.onSelect}><RefreshCw size={18} /></IconButton>}
            {moreMenu}
          </div>
        </>
      )}
      {note && <NoteStatus note={note} />}
      {!mobile && story}
      {displayed.length > 0 ? (
        <>
          {!mobile && (spread.length > 1 || popularityPick) && (
            <div className="list-head">
              <PlaceFilter places={spread} all={results.length} chosen={displayed.length < results.length ? only : null} />
              {popularityPick && <PopularityPick running={running} />}
            </div>
          )}
          <TrackList tracks={displayed} label={title} asked={asked} className={mobile ? 'mt-0' : 'mt-2'} menuExtra={(t) => (t.kept ? [removeItem('Sacar de la lista', () => useExplore.getState().keep(t.id, false))] : [])} />
          {!running && <Directions items={note?.directions} title="Seguir por aquí" className="mt-9" />}
          {!running && <MissingData key={`datos-${title}`} tracks={results} />}
          {leftOut.length > 0 && !running && <LeftOutList rows={leftOut} open={showOut} onToggle={setShowOut} label={title} />}
          {places.length > 0 && !region && (
            <p className="mt-8 flex flex-wrap items-baseline gap-x-4 gap-y-1.5 text-lead">
              <span className="text-label text-ink-3">Seguir por</span>
              {places.slice(0, 6).map((c) => <button key={c.code} type="button" className="max-md:min-h-11 text-ink-2 hover:text-ink" onClick={() => openPlaceId(c.code)}>{c.name}</button>)}
            </p>
          )}
          {note && <Method note={note} />}
          <AiLine />
        </>
      ) : running ? (
        <div className="mt-8 flex flex-col gap-3" aria-hidden>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-3.5" style={{ opacity: 1 - i * 0.15 }}>
              <div className="size-14 rounded-md bg-sunken" />
              <div className="flex-1"><div className="h-3.5 rounded-sm bg-sunken" style={{ width: `${58 - i * 5}%` }} /><div className="mt-2.5 h-3 w-1/4 rounded-sm bg-sunken" /></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6 text-lead leading-relaxed text-ink-2">
          <p>{error || (status === 'error' ? 'La búsqueda no terminó.' : 'Prueba con menos palabras o cambia los filtros.')}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {meant ? (
              <Button variant="primary" onClick={() => askPhrase(meant)}>Buscar «{meant}»</Button>
            ) : status === 'error' ? (
              <Button variant="primary" onClick={() => void (note?.city ? listenToCity(note.city.code, note.city.name) : personal ? useExplore.getState().forYou() : useExplore.getState().run())}>Reintentar</Button>
            ) : personal ? (
              <Button variant="primary" onClick={() => askNew()}>Descubrir un país nuevo</Button>
            ) : popularity !== 'any' ? (
              <Button variant="primary" onClick={() => void useExplore.getState().run({ popularity: 'any' })}>
                Quitar filtro de popularidad
              </Button>
            ) : null}
            <Button onClick={() => openSearch()}>Nueva búsqueda</Button>
          </div>
          <Directions items={note?.directions} title="Prueba por aquí" className="mt-7" />
          {leftOut.length > 0 && <LeftOutList rows={leftOut} open={showOut} onToggle={setShowOut} label={title} />}
        </div>
      )}
    </>
  );
}
