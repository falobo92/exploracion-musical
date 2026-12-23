import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookMarked, BookOpen, Check, ChevronDown, Ellipsis, ExternalLink, Play, RefreshCw, Share, SlidersHorizontal, Sparkles, Square } from 'lucide-react';
import { centuryMeant } from '@shared/searchIntent';
import { DEFAULT_CHOICES, resolveChoice } from '@shared/aiModels';
import type { MusicBrainzStatus } from '@shared/bridge';
import { regionById } from '@shared/regions';
import type { Popularity, Track } from '@shared/types';
import { countryByCode } from '@/data/countries';
import { askNew, askPhrase } from '@/lib/askFirst';
import { cx } from '@/lib/cx';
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
import { useAsked, useSifted } from '@/hooks/useShown';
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
import { useLibrary } from '@/stores/library';
import { TrackList, byTrust, removeItem, type Asked } from '@/components/tracks';
import { PASS_LABEL } from '@/components/PassTo';
import { SheetHead, SheetTitle } from '@/components/MobileSheet';
import { Button, IconButton, Menu, Modal, type MenuItem } from '@/components/ui';

/** Las acciones de la lista en el teléfono: una fila que se desliza. */
const CHIP = 'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line-2 px-4 text-[14px] font-medium text-ink active:bg-sunken disabled:opacity-45';
const capitalize = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const paragraphsOf = (note: ExploreNote) => cleanStory(note.story).split('\n\n').filter(Boolean);

/** La historia se lee en una hoja aparte en el teléfono para no desplazar la lista. */
function SelectionStory({ note, mobile }: { note: ExploreNote; mobile: boolean }) {
  const [open, setOpen] = useState(false);
  if (note.storyStatus !== 'done') return null;
  const paragraphs = paragraphsOf(note);
  if (!paragraphs.length) return null;
  const source = note.source;
  const content = (
    <>
      <div className="prose-note py-2">{paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
      {source && <p className="mb-3 text-[13.5px] text-ink-3">
        {source.url ? <button type="button" className="link hover:text-ink" onClick={() => void bridge.system.openExternal(source.url!)}>{source.label}</button> : source.label}
      </p>}
    </>
  );
  if (!mobile) return (
    <details className="group mt-3 border-b border-line pb-2">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-[14px] font-medium text-ink-2 hover:text-ink">
        <BookOpen size={16} aria-hidden /> Sobre esta selección
        <ChevronDown size={16} className="ml-auto transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {content}
    </details>
  );
  return (
    <>
      <button type="button" aria-label="Sobre esta selección" aria-haspopup="dialog" aria-expanded={open}
        className={CHIP}
        onClick={() => setOpen(true)}>
        <BookOpen size={16} aria-hidden />Historia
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
        <p className={cx('mt-3 text-[14.5px]', note.aiEmpty ? 'text-ink-3' : 'text-warn')}>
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
      {note.storyStatus === 'loading' && <p className="mt-3 text-[14.5px] text-ink-3" aria-live="polite">{ai ? `${ai.label} está escribiendo la nota…` : 'Buscando contexto…'}</p>}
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
  const strict = Boolean(asked.strictPremise || asked.strictName || asked.strictCountries?.length || asked.strictRegion || asked.strictGenres?.length || asked.strictPeriod);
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
function Standing({ tracks, asked, running, short, requested, rest }: { tracks: Track[]; asked: Asked; running: boolean; short: boolean; requested: number; /** Solo lo que falta: la cuenta ya está en la cabecera. */ rest?: boolean }) {
  const unplaced = tracks.filter((t) => t.countryUnchecked).length;
  const { status, seconds } = useCatalogStatus(running || unplaced > 0);
  const again = !running && unplaced > 0 && !seconds;
  if (rest && (running || !short) && !again && !(status?.open && !running && unplaced > 0)) return null;
  return (
    <p className={cx('num text-ink-2', rest ? 'text-[14.5px]' : 'text-[15.5px]')}>
      {!rest && <>{countOf(tracks, asked, running, asked.strictPremise ? ' con fuentes' : ' en catálogos')}.</>}
      {!running && short && ` Pediste ${requested}: no encontré más que se acerquen a lo que buscas.`}
      {status?.open && !running && unplaced > 0 && ` MusicBrainz no responde ahora${seconds > 5 ? `; vuelve en ${seconds} s` : ''}.`}
      {again && <> <button type="button" className="link hover:text-ink" onClick={() => retryArtistVerification(tracks)}>Comprobar las que faltan</button></>}
    </p>
  );
}

/** Otras búsquedas a un toque: por dónde seguir, o la otra lectura de lo que se escribió. */
function Directions({ items, title, className }: { items?: Array<{ label: string; text: string }>; title: string; className?: string }) {
  if (!items?.length) return null;
  return (
    <section className={className}>
      <h2 className="text-[14.5px] text-ink-3">{title}</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.map((d) => <button key={d.text} type="button" onClick={() => askPhrase(d.text)} className="min-h-10 rounded-full border border-line-2 px-4 text-left text-[14.5px] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink active:bg-sunken">{d.label}</button>)}
      </div>
    </section>
  );
}

/** Cómo se llegó a esta lista. Al final, para quien quiera saberlo. */
function Method({ note }: { note: ExploreNote }) {
  if (!note.method && !note.selection) return null;
  return (
    <details className="group mt-9 border-t border-line pt-4 text-[14px]">
      <summary className="cursor-pointer text-ink-2 hover:text-ink">Cómo se eligieron</summary>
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
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-[16px] font-medium text-ink">
        Quedaron fuera <span className="num font-normal text-ink-3">{rows.length}</span>
        <ChevronDown size={16} className="ml-auto text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      {open && groups.map((g) => (
        <section key={g.label} className="mt-4">
          <h3 className="mb-1 text-[14px] text-ink-3">{g.label}</h3>
          <TrackList
            tracks={g.tracks}
            label={`${label}: quedaron fuera`}
            meta={(t) => <button type="button" className="link text-[13.5px] text-ink-2 hover:text-ink" aria-label={`Agregar ${t.title} a la lista`} onClick={() => useExplore.getState().keep(t.id)}>Agregar a la lista</button>}
          />
        </section>
      ))}
    </details>
  );
}

/** De dónde son las canciones: el mismo reparto que se ve en el globo, para quedarse con un lugar. */
function PlaceFilter({ places, all, chosen }: { places: ResultPlace[]; all: number; chosen: string | null }) {
  const [more, setMore] = useState(false);
  if (places.length < 2) return null;
  const shown = more ? places : places.slice(0, 7);
  const chip = (id: string | null, name: string, count: number) => (
    <button
      key={id ?? 'todo'}
      type="button"
      aria-pressed={chosen === id}
      onClick={() => useUi.getState().setResultPlace(chosen === id ? null : id)}
      onPointerEnter={() => id && useUi.getState().setHoverPlace(id.split('|')[0])}
      onPointerLeave={() => useUi.getState().setHoverPlace(null)}
      className={cx('flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[14px] transition-colors', chosen === id ? 'border-ink bg-ink font-medium text-paper' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink')}
    >
      {name}<span className="num opacity-65">{count}</span>
    </button>
  );
  return (
    <div role="group" aria-label="Ver solo las canciones de un lugar" className="place-chips mt-5 flex flex-wrap gap-1.5">
      {chip(null, 'Todo', all)}
      {shown.map((p) => chip(p.id, p.name, p.tracks.length))}
      {places.length > shown.length && <button type="button" className="h-9 px-2 text-[14px] text-ink-3 hover:text-ink" onClick={() => setMore(true)}>{places.length - shown.length} más</button>}
    </div>
  );
}

const REACH: Record<Popularity, string> = { hidden: 'hasta 50 mil', cult: '50 mil a 1 M', any: 'sin filtro', known: 'más de 1 M' };

/** Qué tan conocida se quiere la música. Se cambia aquí mismo y la búsqueda (o la lista parecida) se rehace. */
function PopularityPick({ running, chip }: { running: boolean; chip?: boolean }) {
  const popularity = useExplore((s) => s.criteria.popularity);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const choose = (id: Popularity) => {
    const store = useExplore.getState();
    if (id === popularity) return;
    if (store.note?.similarTo && store.base) return void store.similar(store.base.tracks, store.base.title, id);
    // Con una lista abierta solo se elige cómo será la parecida.
    if (store.note?.list) return store.setCriteria({ popularity: id });
    void store.run({ popularity: id });
  };
  return (
    <div className="shrink-0 text-[14px]">
      {chip ? <button ref={anchor} type="button" className={CHIP} aria-label={`Popularidad: ${popularityInfo(popularity).label}`} aria-haspopup="menu" aria-expanded={open} disabled={running} onClick={() => setOpen(!open)}>
        <SlidersHorizontal size={16} aria-hidden />{popularity === 'any' ? 'Popularidad' : popularityInfo(popularity).label}
      </button> : <button ref={anchor} type="button" aria-haspopup="menu" aria-expanded={open} disabled={running} onClick={() => setOpen(!open)} className="inline-flex min-h-8 items-center gap-1.5 text-ink-3 hover:text-ink disabled:opacity-50">
        Popularidad: <span className="font-medium text-ink">{popularityInfo(popularity).label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>}
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} items={POPULARITY.map((p): MenuItem => ({ label: p.label, hint: REACH[p.id], icon: p.id === popularity ? <Check size={15} /> : <span />, onSelect: () => choose(p.id) }))} />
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
export const againLabel = (note: ExploreNote | null) => (note?.forYou ? 'Otra mezcla' : note?.novelty ? 'Otro país' : note?.similarTo ? 'Otra parecida' : 'Otras canciones');

export function Results() {
  const mobile = useIsMobile();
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
    : note?.forYou || note?.novelty || note?.city || canRepeat
      ? { label: again, icon: <RefreshCw size={15} />, disabled: running, onSelect: repeatSearch }
      : null;
  const pass = { label: PASS_LABEL, icon: <ExternalLink size={15} />, onSelect: () => useUi.getState().openDialog('pass', title, displayed) };
  const popularityPick = !note?.forYou && !note?.city;
  const shortcuts = [another, !isDesktop ? pass : null].filter((item): item is MenuItem => item !== null);
  const heading = running && !note ? capitalize(text) || 'Buscando' : title;
  const save = () => useUi.getState().openDialog('save', title, displayed);
  const moreMenu = (
    <>
      <IconButton ref={more} size={mobile ? 'lg' : 'md'} label={mobile ? 'Más opciones de la lista' : 'Ordenar y exportar'} active={menu} onClick={() => setMenu(!menu)}><Ellipsis size={mobile ? 20 : 18} /></IconButton>
      <Menu anchor={more.current} open={menu} align={mobile ? 'end' : 'start'} onClose={() => setMenu(false)} items={[
        ...(mobile && !isDesktop ? [pass] : []),
        ...(results.length > 1 ? sorts.map((o): MenuItem => ({ label: o.label, icon: sort === o.value ? <Check size={15} /> : undefined, disabled: running, onSelect: () => setSort(o.value) })) : []),
        { label: 'Exportar la lista', icon: <Share size={15} />, divider: true, onSelect: () => useUi.getState().openDialog('export', title, displayed, { query: shownQuery(), note }) },
      ]} />
    </>
  );
  return (
    <>
      {!mobile && <button type="button" className="mb-3 flex min-h-8 items-center gap-2 text-[14px] text-ink-2 hover:text-accent-text" onClick={returnToMap}>
        <ArrowLeft size={16} aria-hidden />{home ? 'Volver al atlas' : 'Volver al lugar'}
      </button>}
      {mobile ? (
        <SheetHead>
          <SheetTitle title={heading} list={title} onPlay={displayed.length ? listen : undefined} aside={displayed.length > 0 && moreMenu}
            detail={running ? <span aria-live="polite">{progress || 'Buscando…'}</span> : results.length ? countOf(results, asked, false) : undefined} />
        </SheetHead>
      ) : <h1 className={cx('results-title display text-ink', title.length > 34 ? 'text-[clamp(30px,3vw,44px)]' : 'text-[clamp(36px,4vw,58px)]')}>{heading}</h1>}
      {mobile && (displayed.length > 0 || running) && (
        <div className="sheet-actions">
          {running && <button type="button" className={CHIP} onClick={() => useExplore.getState().cancel()}><Square size={13} className="fill-current" aria-hidden />Detener</button>}
          {displayed.length > 0 && <>
            {results.length > 1 && <SiftButton className={CHIP} />}
            <button type="button" className={CHIP} onClick={save}><BookMarked size={16} aria-hidden />Guardar</button>
            {another && <button type="button" className={CHIP} disabled={another.disabled} onClick={another.onSelect}>{another.icon}{another.label}</button>}
            {story}
            {popularityPick && <PopularityPick running={running} chip />}
          </>}
        </div>
      )}
      <div className={mobile ? 'mt-1' : 'mt-4'}>
        {results.length > 0 && <Standing rest={mobile} tracks={results} asked={asked} running={running} short={Boolean((note?.strictGenres?.length || note?.strictPremise) && results.length < requested)} requested={requested} />}
        {leftOut.length > 0 && !running && results.length < requested && (
          <p className="text-[14.5px] text-ink-3">
            <button type="button" className="link hover:text-ink" onClick={openOut}>{leftOut.length === 1 ? 'Ver la que quedó fuera' : `Ver las ${leftOut.length} que quedaron fuera`}</button>
          </p>
        )}
        {read && <p className="mt-1 text-[14.5px] text-ink-3">{read}</p>}
        {note?.alternatives?.map((a) => (
          <p key={a.text} className="mt-1 text-[14.5px] text-ink-3">¿Buscabas <button type="button" className="link hover:text-ink" onClick={() => askPhrase(a.text)}>{a.label}</button>?</p>
        ))}
        {!running && results.length > 0 && (note?.cachedAt || note?.knowledge) && (
          <p className="mt-1 text-[14px] text-ink-3">
            {note.knowledge ? 'Armada con canciones que ya se comprobaron en otras búsquedas.' : `Guardada ${formatAgo(note.cachedAt!)}.`}{' '}
            <button type="button" className="link hover:text-ink" onClick={() => void useExplore.getState().run(undefined, { fresh: true })}>Buscar de nuevo</button>
          </p>
        )}
      </div>
      {running && !mobile && (
        <div className="mt-4 flex items-center gap-3 text-[14.5px] text-ink-2" aria-live="polite">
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
          <div className="results-actions mt-5 flex flex-wrap items-center gap-2 max-[361px]:gap-1">
            <Button variant="primary" size="lg" icon={<Play size={16} className="fill-current" />} onClick={listen}>Escuchar</Button>
            <Button size="lg" onClick={save}>Guardar</Button>
            {moreMenu}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            {shortcuts.map((item) => <Button key={item.label} icon={item.icon} disabled={item.disabled} onClick={item.onSelect}>{item.label}</Button>)}
            {popularityPick && <PopularityPick running={running} />}
          </div>
        </>
      )}
      {note && <NoteStatus note={note} />}
      {!mobile && story}
      {displayed.length > 0 ? (
        <>
          {!mobile && <PlaceFilter places={spread} all={results.length} chosen={displayed.length < results.length ? only : null} />}
          <TrackList tracks={displayed} label={title} asked={asked} className={mobile ? 'mt-2' : 'mt-5'} menuExtra={(t) => (t.kept ? [removeItem('Sacar de la lista', () => useExplore.getState().keep(t.id, false))] : [])} />
          {!running && <Directions items={note?.directions} title="Seguir por aquí" className="mt-9" />}
          {!running && <MissingData key={`datos-${title}`} tracks={results} />}
          {leftOut.length > 0 && !running && <LeftOutList rows={leftOut} open={showOut} onToggle={setShowOut} label={title} />}
          {places.length > 0 && !region && (
            <p className="mt-8 flex flex-wrap items-baseline gap-x-4 gap-y-1.5 text-[16px]">
              <span className="text-[14.5px] text-ink-3">Seguir por</span>
              {places.slice(0, 6).map((c) => <button key={c.code} type="button" className="text-ink-2 hover:text-accent-text" onClick={() => openPlaceId(c.code)}>{c.name}</button>)}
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
        <div className="mt-6 text-[16px] leading-relaxed text-ink-2">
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
