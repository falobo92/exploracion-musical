import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Earth, Ellipsis, ExternalLink, Pause, Pencil, Play, RefreshCw, Route, Share, Shuffle, Sparkles, Trash2, X } from '@/components/icons';
import type { PlaylistSummary, SavedStation, ServiceId, Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { EMPTY_CRITERIA, describeCriteria, popularityInfo } from '@/lib/discovery';
import { plural } from '@/lib/format';
import { askAgain, askSurprise } from '@/lib/askFirst';
import { stationsByRecency } from '@/lib/librarySync';
import { nameWidth } from '@/lib/nameWidth';
import { cx } from '@/lib/cx';
import { choiceKeys } from '@/lib/choiceKeys';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useMusicAccounts } from '@/stores/desk';
import { useAccounts } from '@/stores/accounts';
import { useExplore, type PastSearch } from '@/stores/explore';
import { countryOfTrack, useLibrary, type HistoryEntry, type SavedExploration } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useRadio } from '@/stores/radio';
import { useUi, type LibraryTab } from '@/stores/ui';
import { usePassport } from '@/hooks/useAtlas';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { removeItem, TrackList } from '@/components/tracks';
import { Emblem, type EmblemName } from '@/components/Emblem';
import { Record, Sleeve } from '@/components/Record';
import { StationHeart } from '@/components/StationHeart';
import { PASS_LABEL } from '@/components/PassTo';
import { Artwork, Button, EmptyState, Flag, IconButton, Menu, SleevePrint, Spinner, type MenuItem } from '@/components/ui';

/** Desde un cajón vacío: buscar, o dejar que salga cualquier cosa. */
function ExploreButtons() {
  return (
    <div className="flex flex-wrap gap-2.5 max-md:[&>button]:min-h-11">
      <Button variant="primary" onClick={() => {
        useUi.getState().setView('explore');
        useUi.getState().setPane('places');
        useUi.getState().setMapContinent(null);
      }}>
        Buscar música
      </Button>
      <Button onClick={() => askSurprise()}>
        Al azar
      </Button>
    </div>
  );
}

const emptyArt = (name: EmblemName) => <div className="empty-print"><Emblem name={name} /></div>;

/** En el teléfono: qué hay, lo secundario tras los tres puntos y un botón grande para escuchar, como en la hoja del atlas. */
function PhoneListHeader({ title, subtitle, tracks, label, more = [], children }: { title: string; subtitle?: string; tracks: Track[]; label: string; more?: MenuItem[]; children?: React.ReactNode }) {
  const [menu, setMenu] = useState(false);
  const dots = useRef<HTMLButtonElement>(null);
  const mine = usePlayer((s) => s.label === label && s.queue.length > 0);
  const playing = usePlayer((s) => mine && s.wants);
  const player = usePlayer.getState();
  return (
    <div className="mb-4">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1 pr-1">
          <h2 className="headline line-clamp-2 text-title leading-[1.1] text-ink">{title}</h2>
          {subtitle && <p className="num mt-1 truncate text-label text-ink-3">{subtitle}</p>}
        </div>
        <button ref={dots} type="button" aria-label="Más opciones de la lista" aria-haspopup="menu" aria-expanded={menu} disabled={!tracks.length} onClick={() => setMenu(!menu)}
          className="grid size-11 shrink-0 place-items-center rounded-full text-ink-2 active:bg-sunken disabled:opacity-40"><Ellipsis size={20} aria-hidden /></button>
        <button type="button" aria-label="Aleatorio" disabled={!tracks.length} onClick={() => player.playList(shuffle(tracks), 0, label)}
          className="mr-1 grid size-11 shrink-0 place-items-center rounded-full bg-sunken text-ink transition-transform active:scale-95 disabled:opacity-40"><Shuffle size={17} aria-hidden /></button>
        <button type="button" aria-label={playing ? 'Pausar' : 'Escuchar todo'} disabled={!tracks.length} onClick={() => (mine ? player.toggle() : player.playList(tracks, 0, label))}
          className="grid size-[52px] shrink-0 place-items-center rounded-full bg-cta text-cta-ink transition-transform active:scale-95 disabled:opacity-40">
          {playing ? <Pause size={21} aria-hidden className="fill-current" /> : <Play size={21} aria-hidden className="ml-0.5 fill-current" />}
        </button>
      </div>
      {children && <div className="mt-3 flex flex-wrap gap-2">{children}</div>}
      <Menu anchor={dots.current} open={menu} onClose={() => setMenu(false)} items={[
        { label: PASS_LABEL, icon: <ExternalLink size={16} />, onSelect: () => useUi.getState().openDialog('pass', label, tracks) },
        ...(tracks.length > 1 ? [{ label: 'Hacer un viaje', icon: <Route size={16} />, onSelect: () => useUi.getState().openDialog('journey', label, tracks) }] : []),
        { label: 'Exportar', icon: <Share size={16} />, onSelect: () => useUi.getState().openDialog('export', label, tracks) },
        ...more,
      ]} />
    </div>
  );
}

function ListHeader({ title, subtitle, tracks, label, children }: { title: string; subtitle?: string; tracks: Track[]; label: string; children?: React.ReactNode }) {
  const player = usePlayer.getState();
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 max-md:gap-2">
      <div className="min-w-0">
        <h2 className="kicker text-body">{title}</h2>
        {subtitle && <p className="num text-note text-ink-3">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 max-md:w-full max-md:gap-2 max-md:[&>button]:min-h-11 max-md:[&>button[aria-label]]:min-w-11">
        {children}
        {!isDesktop && (
          <IconButton size="sm" label={PASS_LABEL} disabled={!tracks.length} onClick={() => useUi.getState().openDialog('pass', label, tracks)}>
            <ExternalLink size={15} />
          </IconButton>
        )}
        <IconButton size="sm" label="Hacer un viaje" disabled={tracks.length < 2} onClick={() => useUi.getState().openDialog('journey', label, tracks)}>
          <Route size={15} />
        </IconButton>
        <IconButton size="sm" label="Exportar" disabled={!tracks.length} onClick={() => useUi.getState().openDialog('export', label, tracks)}>
          <Share size={15} />
        </IconButton>
        <IconButton size="sm" label="Aleatorio" disabled={!tracks.length} onClick={() => player.playList(shuffle(tracks), 0, label)}>
          <Shuffle size={15} />
        </IconButton>
        <Button variant="primary" size="sm" disabled={!tracks.length} icon={<Play size={13} className="fill-current" />} onClick={() => player.playList(tracks, 0, label)}>
          Escuchar todo
        </Button>
      </div>
    </div>
  );
}

/* ─────────────── Favoritas ─────────────── */

function Stations({ stations }: { stations: SavedStation[] }) {
  const active = useRadio((s) => s.active?.id);
  const status = useRadio((s) => s.status);
  return (
    <section aria-label="Emisoras" className="mt-8">
      <h2 className="kicker mb-1.5 text-body">Emisoras</h2>
      <ul>
        {stations.map((station) => {
          const mine = active === station.id;
          const going = mine && (status === 'playing' || status === 'loading');
          return (
            <li key={station.id} className="flex items-center gap-2 border-b border-line">
              <button type="button" aria-label={`${going ? 'Pausar' : 'Escuchar'} ${station.name}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2.5 text-left"
                onClick={() => (mine && status !== 'error' ? useRadio.getState().toggle() : useRadio.getState().playSaved(station))}>
                <span className="size-11 shrink-0 overflow-hidden rounded-sm bg-sunken"><Artwork size="row" src={station.favicon} className="size-full object-contain" fallback={<SleevePrint name={station.name} />} /></span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-body font-medium', mine ? 'text-accent-text' : 'text-ink')}>{station.name}</span>
                  <span className="flex items-center gap-2 text-note text-ink-3">{station.countryCode && <Flag code={station.countryCode} height={11} />}<span className="truncate">{countryByCode(station.countryCode)?.name ?? station.country}</span></span>
                </span>
                <span aria-hidden className="grid size-9 shrink-0 place-items-center text-ink-2">
                  {mine && status === 'loading' ? <Spinner size={15} /> : going ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
                </span>
              </button>
              <StationHeart station={station} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Favorites() {
  const favorites = useLibrary((s) => s.favorites);
  const cache = useLibrary((s) => s.artistCountry);
  const mobile = useIsMobile();
  const places = useMemo(() => new Set(favorites.map((t) => countryOfTrack(t, cache)).filter(Boolean)).size, [favorites, cache]);
  const record = useLibrary((s) => s.stations);
  const stations = useMemo(() => stationsByRecency(record), [record]);
  if (!favorites.length && stations.length) return <Stations stations={stations} />;
  if (!favorites.length)
    return (
      <EmptyState as="h2" title="Aún no hay favoritas" art={emptyArt('heart')} action={<ExploreButtons />}>
        Toca el corazón junto al título de una canción para guardarla aquí.
      </EmptyState>
    );
  return (
    <>
      {mobile
        ? <PhoneListHeader title={plural(favorites.length, 'canción', 'canciones')} subtitle={places ? `Música de ${plural(places, 'país', 'países')}` : undefined} tracks={favorites} label="Favoritas" />
        : <ListHeader title="Favoritas" subtitle={plural(favorites.length, 'canción', 'canciones')} tracks={favorites} label="Favoritas" />}
      <TrackList tracks={favorites} label="Favoritas" menuExtra={(t) => [removeItem('Quitar de favoritas', () => useLibrary.getState().toggleFavorite(t))]} />
      {stations.length > 0 && <Stations stations={stations} />}
    </>
  );
}

/* ─────────────── Guardadas ─────────────── */

function openSaved(entry: SavedExploration) {
  useExplore.getState().showTracks(entry.tracks, entry.name, { ...EMPTY_CRITERIA, ...entry.criteria });
  useUi.getState().setView('explore');
}

function removeSaved(entry: SavedExploration) {
  useLibrary.getState().removeExploration(entry.id);
  useUi.getState().toast(`«${entry.name}» eliminada`, 'info', {
    action: { label: 'Deshacer', run: () => useLibrary.getState().restoreExploration(entry) },
  });
}

/** En el teléfono, cada lista es un montón de discos con su nombre completo debajo. */
function SavedCard({ entry }: { entry: SavedExploration }) {
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const dots = useRef<HTMLButtonElement>(null);
  const mine = usePlayer((s) => s.label === entry.name && s.queue.length > 0);
  const playing = usePlayer((s) => mine && s.wants);
  const date = new Date(entry.createdAt);
  const day = date.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  const commit = () => {
    if (draft?.trim()) useLibrary.getState().renameExploration(entry.id, draft.trim());
    setDraft(null);
  };
  return (
    <article className="min-w-0" aria-label={entry.name}>
      <div className="relative">
        <button type="button" onClick={() => openSaved(entry)} aria-label={`Abrir ${entry.name}`} className="record-pile block w-full">
          {entry.tracks.slice(0, 3).map((t) => <Sleeve key={t.id} src={t.thumbnail} videoId={t.videoId} alt={`${t.artist} ${t.title}`} />)}
        </button>
        <button type="button" aria-label={playing ? `Pausar ${entry.name}` : `Escuchar ${entry.name}`} onClick={() => (mine ? usePlayer.getState().toggle() : usePlayer.getState().playList(entry.tracks, 0, entry.name))}
          className={cx('absolute right-2 bottom-2 z-[4] grid size-11 place-items-center rounded-full transition-transform active:scale-92', mine ? 'bg-cta text-cta-ink' : 'bg-black/60 text-white backdrop-blur-md')}>
          {playing ? <Pause size={18} aria-hidden className="fill-current" /> : <Play size={18} aria-hidden className="ml-0.5 fill-current" />}
        </button>
      </div>
      <div className="mt-2.5 flex items-start">
        <div className="min-w-0 flex-1">
          {draft !== null ? (
            <input autoFocus aria-label="Nombre de la lista" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setDraft(null); }}
              className="w-full rounded-lg border border-ink bg-surface px-2 py-1 text-lead text-ink outline-none" />
          ) : (
            <button type="button" tabIndex={-1} onClick={() => openSaved(entry)} className={cx('block w-full text-left text-body leading-[1.25] font-semibold tracking-[-0.012em]', mine ? 'text-accent-text' : 'text-ink')}><span className="line-clamp-2 [overflow-wrap:anywhere]">{entry.name}</span></button>
          )}
          <p className="num mt-0.5 truncate text-note text-ink-3">{plural(entry.tracks.length, 'canción', 'canciones')}, {day}</p>
        </div>
        <button ref={dots} type="button" aria-label={`Opciones de ${entry.name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}
          className="-mt-2.5 -mr-2.5 grid size-11 shrink-0 place-items-center rounded-full text-ink-3 active:bg-sunken"><Ellipsis size={18} aria-hidden /></button>
      </div>
      <Menu anchor={dots.current} open={menu} onClose={() => setMenu(false)} items={[
        { label: 'Abrir en el atlas', icon: <Earth size={16} />, onSelect: () => openSaved(entry) },
        { label: PASS_LABEL, icon: <ExternalLink size={16} />, onSelect: () => useUi.getState().openDialog('pass', entry.name, entry.tracks) },
        { label: 'Renombrar', icon: <Pencil size={16} />, onSelect: () => setDraft(entry.name) },
        removeItem('Eliminar', () => removeSaved(entry)),
      ]} />
    </article>
  );
}

function SavedRow({ entry }: { entry: SavedExploration }) {
  const cache = useLibrary((s) => s.artistCountry);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const commit = () => {
    if (draft.trim()) useLibrary.getState().renameExploration(entry.id, draft.trim());
    setEditing(false);
  };
  const criteria = { ...EMPTY_CRITERIA, ...entry.criteria };
  const places = [...new Set(entry.tracks.map((t) => countryOfTrack(t, cache)).filter(Boolean))]
    .slice(0, 4)
    .map((c) => countryByCode(c)?.name)
    .filter(Boolean);
  const open = () => openSaved(entry);
  const menuItems: MenuItem[] = [
    ...(entry.tracks.length > 1 ? [{ label: 'Hacer un viaje', icon: <Route size={15} />, onSelect: () => useUi.getState().openDialog('journey', entry.name, entry.tracks) }] : []),
    { label: PASS_LABEL, icon: <ExternalLink size={15} />, onSelect: () => useUi.getState().openDialog('pass', entry.name, entry.tracks) },
  ];
  return (
    <div className="group flex flex-wrap items-center gap-2 border-b border-line py-3 sm:gap-4 max-md:[&>div:last-child>button]:size-11">
      <button type="button" onClick={open} className="fan mr-3 size-11 sm:mr-10 sm:size-14" aria-label={`Abrir ${entry.name}`}>
        {entry.tracks.slice(0, 3).map((t) => <Sleeve key={t.id} src={t.thumbnail} videoId={t.videoId} alt={`${t.artist} ${t.title}`} />)}
      </button>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            aria-label="Nombre de la lista"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="w-full rounded-md border border-ink bg-surface px-2 py-0.5 text-body text-ink outline-none max-md:text-lead"
          />
        ) : (
          <button type="button" onClick={open} className="headline block max-w-full truncate pb-0.5 text-left text-lead text-ink hover:underline sm:text-title">
            {entry.name}
          </button>
        )}
        <div className="truncate text-note text-ink-3">
          {[
            plural(entry.tracks.length, 'canción', 'canciones'),
            new Date(entry.createdAt).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }),
            describeCriteria(criteria),
            places.join(', '),
          ]
            .filter(Boolean)
            .join(', ')}
        </div>
      </div>
      <div className="flex shrink-0 items-center text-ink-3">
        <IconButton
          size="sm"
          label="Renombrar"
          onClick={() => {
            setDraft(entry.name);
            setEditing(true);
          }}
        >
          <Pencil size={14} />
        </IconButton>
        <IconButton
          size="sm"
          label="Eliminar"
          onClick={() => removeSaved(entry)}
        >
          <Trash2 size={14} />
        </IconButton>
        <IconButton ref={moreRef} size="sm" label={`Más opciones de ${entry.name}`} active={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <Ellipsis size={15} />
        </IconButton>
        <Menu anchor={moreRef.current} open={menuOpen} onClose={() => setMenuOpen(false)} items={menuItems} />
        <IconButton size="sm" label="Reproducir" onClick={() => usePlayer.getState().playList(entry.tracks, 0, entry.name)}>
          <Play size={14} className="fill-current" />
        </IconButton>
      </div>
    </div>
  );
}

function Saved() {
  const saved = useLibrary((s) => s.saved);
  const mobile = useIsMobile();
  if (!saved.length)
    return (
      <EmptyState as="h2" title="Nada guardado todavía" art={emptyArt('bookmark')} action={<ExploreButtons />}>
        Elige «Guardar» y luego «En Atlas Sónico» para volver a una exploración con su nota y sus filtros.
      </EmptyState>
    );
  if (mobile) return <div className="saved-grid">{saved.map((s) => <SavedCard key={s.id} entry={s} />)}</div>;
  return (
    <div>
      {saved.map((s) => (
        <SavedRow key={s.id} entry={s} />
      ))}
    </div>
  );
}

/* ─────────────── Historial ─────────────── */

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  if (diff < 7) return d.toLocaleDateString('es-CL', { weekday: 'long' });
  return d.toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

/** Historial: lo que has escuchado o lo que has buscado. */
function History() {
  const searches = useExplore((s) => s.searches.length);
  const heard = useLibrary((s) => s.history.length);
  const [part, setPart] = useState<'heard' | 'searches'>(!heard && searches ? 'searches' : 'heard');
  const mobile = useIsMobile();
  if (mobile) return (
    <>
      <div role="group" aria-label="Qué historial ver" className="mb-5 grid grid-cols-2 rounded-full bg-surface p-1">
        {([['heard', 'Canciones'], ['searches', 'Búsquedas']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={part === id} onClick={() => setPart(id)} className={cx('h-10 rounded-full text-label transition-colors', part === id ? 'bg-sunken font-semibold text-ink' : 'text-ink-3')}>{label}</button>
        ))}
      </div>
      {part === 'heard' ? <Heard /> : <Searches />}
    </>
  );
  return (
    <>
      <div role="group" aria-label="Qué historial ver" className="mb-5 flex flex-wrap gap-1.5">
        {([['heard', 'Canciones escuchadas', heard], ['searches', 'Búsquedas', searches]] as const).map(([id, label, count]) => (
          <button key={id} type="button" aria-pressed={part === id} onClick={() => setPart(id)} className={cx('h-9 rounded-full border px-3.5 text-label transition-colors max-md:h-11', part === id ? 'border-transparent bg-line-2 text-ink' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink')}>
            {label} <span className="num opacity-60">{count}</span>
          </button>
        ))}
      </div>
      {part === 'heard' ? <Heard /> : <Searches />}
    </>
  );
}

function Searches() {
  const searches = useExplore((s) => s.searches);
  const mobile = useIsMobile();
  const [confirmClear, setConfirmClear] = useState(false);
  if (!searches.length)
    return (
      <EmptyState as="h2" title="Sin búsquedas" art={emptyArt('search')} action={<ExploreButtons />}>
        Lo que busques, con palabras o desde el mapa, queda aquí para volver a ello.
      </EmptyState>
    );
  const days = new Map<string, PastSearch[]>();
  for (const s of searches) days.set(dayLabel(s.at), [...(days.get(dayLabel(s.at)) ?? []), s]);
  const open = (s: PastSearch) => {
    askAgain(s.title, s.criteria);
  };
  const forget = (s: PastSearch) => {
    useExplore.getState().forgetSearch(s.key);
    useUi.getState().toast(`«${s.title}» olvidada`, 'info', { action: { label: 'Deshacer', run: () => useExplore.getState().restoreSearch(s) } });
  };
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="headline text-heading text-ink max-md:text-title">{mobile ? plural(searches.length, 'búsqueda', 'búsquedas') : 'Búsquedas'}</h2>
        {confirmClear ? (
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="danger" onClick={() => { useExplore.getState().clearSearches(); setConfirmClear(false); }}>Borrar todas</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>Cancelar</Button>
          </div>
        ) : (
          <IconButton size="sm" label="Borrar las búsquedas" onClick={() => setConfirmClear(true)}><Trash2 size={15} /></IconButton>
        )}
      </div>
      {[...days].map(([day, list]) => (
        <section key={day}>
          <div className="kicker mb-1 mt-5 first-letter:uppercase">{day}</div>
          <ul>
            {list.map((s) => (
              <li key={s.key} className="group flex items-center gap-3 border-b border-line">
                <button type="button" onClick={() => open(s)} className="min-w-0 flex-1 py-3 text-left">
                  <span className="block truncate text-lead text-ink group-hover:underline first-letter:uppercase">{s.title}</span>
                  <span className="block truncate text-note text-ink-3">
                    {[
                      s.found !== undefined && (s.found ? plural(s.found, 'canción', 'canciones') : 'sin resultados'),
                      s.criteria.popularity !== 'any' && popularityInfo(s.criteria.popularity).label.toLowerCase(),
                      s.uses > 1 && `${s.uses} veces`,
                    ].filter(Boolean).join(', ')}
                  </span>
                </button>
                <span className="num shrink-0 text-note text-ink-3">{new Date(s.at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>
                <IconButton size="sm" className="max-md:size-11" label={`Olvidar «${s.title}»`} onClick={() => forget(s)}><X size={14} /></IconButton>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Heard() {
  const history = useLibrary((s) => s.history);
  const passport = usePassport();
  const mobile = useIsMobile();
  const [limit, setLimit] = useState(120);
  const [confirmClear, setConfirmClear] = useState(false);
  const groups = useMemo(() => {
    const out: Array<{ label: string; entries: HistoryEntry[] }> = [];
    for (const h of history.slice(0, limit)) {
      const label = dayLabel(h.playedAt);
      const last = out[out.length - 1];
      if (last?.label === label) last.entries.push(h);
      else out.push({ label, entries: [h] });
    }
    return out;
  }, [history, limit]);

  if (!history.length)
    return (
      <EmptyState as="h2" title="Sin historial" art={emptyArt('clock')} action={<ExploreButtons />}>
        Lo que escuches más de 30 segundos queda aquí, y su país se marca en el mapa.
      </EmptyState>
    );

  const all = history.map((h) => h.track);
  const wipe = () => {
    useLibrary.getState().clearHistory();
    setConfirmClear(false);
  };
  return (
    <>
      {mobile ? (
        <PhoneListHeader title={plural(history.length, 'escucha', 'escuchas')} subtitle={`Música de ${plural(passport.size, 'país', 'países')}`} tracks={all.slice(0, 200)} label="Historial"
          more={[removeItem('Borrar historial', () => setConfirmClear(true))]}>
          {confirmClear && <>
            <Button variant="danger" onClick={wipe}>Borrar todo el historial</Button>
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>Cancelar</Button>
          </>}
        </PhoneListHeader>
      ) : <ListHeader
        title="Historial"
        subtitle={`${plural(history.length, 'escucha', 'escuchas')}, música de ${plural(passport.size, 'país', 'países')}`}
        tracks={all.slice(0, 200)}
        label="Historial"
      >
        {confirmClear ? (
          <>
            <Button size="sm" variant="danger" onClick={wipe}>Borrar todo</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>Cancelar</Button>
          </>
        ) : (
          <IconButton size="sm" label="Borrar historial" onClick={() => setConfirmClear(true)}>
            <Trash2 size={15} />
          </IconButton>
        )}
      </ListHeader>}
      <div className="flex flex-col gap-6 max-md:gap-3">
        {groups.map((g) => (
          <section key={g.label + g.entries[0].playedAt}>
            <div className="kicker mb-1.5 mt-3 first-letter:uppercase max-md:text-body">{g.label}</div>
            <TrackList
              tracks={g.entries.map((e) => e.track)}
              label="Historial"
              meta={mobile ? undefined : (_, i) => <span className="num text-note text-ink-3">{new Date(g.entries[i].playedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>}
            />
          </section>
        ))}
      </div>
      {history.length > limit && (
        <div className="mt-6 flex justify-center">
          <Button size="sm" onClick={() => setLimit((l) => l + 200)}>
            Mostrar más
          </Button>
        </div>
      )}
    </>
  );
}

/* ─────────────── Tus listas (YouTube Music / Spotify) ─────────────── */

interface OpenList {
  title: string;
  load: () => Promise<Track[]>;
  tracks: Track[] | null;
  error?: string;
}

function ServiceLibrary({ service }: { service: ServiceId }) {
  const account = useAccounts((s) => s.accounts[service]);
  const busy = useAccounts((s) => s.busy);
  const [lists, setLists] = useState<PlaylistSummary[] | null>(null);
  const linked = useMusicAccounts();
  const mobile = useIsMobile();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenList | null>(null);
  const [reload, setReload] = useState(0);
  const name = service === 'youtube' ? 'YouTube Music' : 'Spotify';

  useEffect(() => {
    if (!account.connected) return;
    let alive = true;
    setLists(null);
    setError(null);
    (service === 'youtube' ? bridge.ytm.myPlaylists() : bridge.spotify.myPlaylists())
      .then((l) => alive && setLists(l))
      .catch((e) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [service, account.connected, reload]);

  // Solo vale la respuesta de la última lista abierta: una lenta anterior no puede pisarla.
  const request = useRef(0);
  const openList = (title: string, load: () => Promise<Track[]>) => {
    const id = ++request.current;
    setOpen({ title, load, tracks: null });
    load()
      .then((tracks) => id === request.current && setOpen({ title, load, tracks }))
      .catch((e) => id === request.current && setOpen({ title, load, tracks: null, error: errorMessage(e) }));
  };
  const closeList = () => {
    request.current++;
    setOpen(null);
  };

  if (!linked)
    return <EmptyState as="h2" title={`${name} está en tu computador`} art={emptyArt('disc')}>Tus listas se ven aquí cuando el computador está encendido, con Atlas abierto y unido a la web.</EmptyState>;
  if (!account.connected)
    return (
      <EmptyState
        as="h2"
        title={`Conecta ${name}`}
        art={emptyArt('disc')}
        action={
          <Button
            variant="primary"
            disabled={busy === service}
            onClick={() => {
              // Spotify se conecta con tu propia app (PKCE): el formulario está en Ajustes.
              if (service === 'spotify') {
                useAccounts.getState().setSpotifyHelp(true);
                useUi.getState().showSettings('music');
              } else void useAccounts.getState().login(service);
            }}
          >
            {busy === service ? 'Esperando el inicio de sesión…' : service === 'spotify' ? 'Conectar Spotify' : `Iniciar sesión en ${name}`}
          </Button>
        }
      >
        {service === 'spotify'
          ? 'Se conecta con tu propia app de Spotify (gratis de crear; Spotify exige Premium). Los pasos están en Ajustes.'
          : `Se abre la página oficial de ${name}. La sesión queda guardada solo en este equipo, sin claves de API.`}
      </EmptyState>
    );

  if (open) {
    const inAtlas = () => {
      useExplore.getState().showTracks(open.tracks!, open.title);
      useUi.getState().setView('explore');
    };
    return (
      <>
        <button type="button" onClick={closeList} className="mb-3 inline-flex max-md:min-h-11 items-center gap-1.5 text-note text-ink-3 hover:text-ink">
          <ArrowLeft size={14} /> Tus listas de {name}
        </button>
        {mobile ? (
          <PhoneListHeader title={open.title} subtitle={open.tracks ? plural(open.tracks.length, 'canción', 'canciones') : 'Cargando…'} tracks={open.tracks ?? []} label={open.title}
            more={[
              { label: 'Abrir en el atlas', icon: <Earth size={16} />, onSelect: inAtlas },
              { label: 'Crear una parecida', icon: <Sparkles size={16} />, onSelect: () => { void useExplore.getState().similar(open.tracks!, open.title); useUi.getState().setView('explore'); } },
            ]} />
        ) : <ListHeader title={open.title} subtitle={open.tracks ? plural(open.tracks.length, 'canción', 'canciones') : 'Cargando…'} tracks={open.tracks ?? []} label={open.title}>
          {open.tracks && open.tracks.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={inAtlas}
            >
              Abrir en el atlas
            </Button>
          )}
          {open.tracks && open.tracks.length > 0 && (
            <Button
              size="sm"
              icon={<Sparkles size={14} />}
              onClick={() => {
                void useExplore.getState().similar(open.tracks!, open.title);
                useUi.getState().setView('explore');
              }}
            >
              Crear una parecida
            </Button>
          )}
        </ListHeader>}
        {open.error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-label text-danger">
            <span>{open.error}</span>
            <Button size="sm" onClick={() => openList(open.title, open.load)}>Reintentar</Button>
          </div>
        ) : open.tracks ? (
          <TrackList tracks={open.tracks} label={open.title} />
        ) : (
          <div className="flex items-center gap-2 py-8 text-label text-ink-3">
            <Spinner /> Leyendo la lista…
          </div>
        )}
      </>
    );
  }

  const cards: Array<{ key: string; title: string; subtitle?: string; thumb?: string; onOpen: () => void }> = [];
  if (service === 'youtube') {
    cards.push({ key: 'LM', title: 'Canciones que te gustan', subtitle: 'YouTube Music', onOpen: () => openList('Canciones que te gustan', () => bridge.ytm.likedSongs(300)) });
  }
  for (const l of lists ?? []) {
    cards.push({
      key: l.id,
      title: l.title,
      subtitle: [l.author, l.count].filter(Boolean).join(', '),
      thumb: l.thumbnail,
      onOpen: () => openList(l.title, () => (service === 'youtube' ? bridge.ytm.playlistTracks(l.id, 300) : bridge.spotify.playlistTracks(l.id, 300))),
    });
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-note text-ink-3">{account.name ? `Conectado como ${account.name}` : 'Conectado'}</p>
        <IconButton size="sm" label="Actualizar" onClick={() => setReload((r) => r + 1)}>
          <RefreshCw size={15} />
        </IconButton>
      </div>
      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-label text-danger">
          <span>{error}</span>
          <Button size="sm" onClick={() => setReload((r) => r + 1)}>Reintentar</Button>
        </div>
      )}
      {!lists && !error && (
        <div className="flex items-center gap-2 py-6 text-label text-ink-3">
          <Spinner /> Leyendo tu biblioteca…
        </div>
      )}
      {/* El disco asoma poco: que no pise la carpeta de al lado. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-7 gap-y-7 [--peek:15%] max-md:grid-cols-2 max-md:gap-4">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={c.onOpen} className="group flex flex-col gap-2.5 text-left">
            <Record src={c.thumb} alt={c.title} blank={c.thumb ? undefined : <Emblem name="heart" />} />
            <div className="min-w-0">
              <div className="truncate text-label font-medium text-ink group-hover:underline max-md:line-clamp-2 max-md:text-body max-md:leading-[1.25] max-md:font-semibold max-md:whitespace-normal">{c.title}</div>
              {c.subtitle && <div className="truncate text-note text-ink-3">{c.subtitle}</div>}
            </div>
          </button>
        ))}
      </div>
    </>
  );
}

export function LibraryView() {
  const tab = useUi((s) => s.libraryTab);
  const setTab = useUi((s) => s.setLibraryTab);
  const mobile = useIsMobile();
  const favorites = useLibrary((s) => s.favorites.length);
  const saved = useLibrary((s) => s.saved.length);
  const history = useLibrary((s) => s.history.length);
  const tabs: Array<{ id: LibraryTab; label: string; count?: number }> = [
    { id: 'favorites', label: 'Favoritas', count: favorites },
    { id: 'saved', label: 'Guardadas', count: saved },
    { id: 'history', label: 'Historial', count: history },
    { id: 'youtube', label: 'YouTube Music' },
    { id: 'spotify', label: 'Spotify' },
  ];
  return (
    <div data-scroll tabIndex={0} className="lamp h-full min-h-0 overflow-y-auto overscroll-y-contain md:[scrollbar-gutter:stable] focus-visible:outline-offset-[-3px] [container:library/size]">
      <div className="mx-auto max-w-[1146px] px-5 pt-5 pb-10 md:px-9 max-md:px-4 max-md:pt-3 max-md:pb-6">
        {!mobile && <header className="pb-6">
          <h1 style={nameWidth('Biblioteca')} className="headline text-page text-ink">Biblioteca</h1>
        </header>}
        <div role="tablist" onKeyDown={choiceKeys} aria-label="Biblioteca" className={mobile ? 'phone-chips' : 'flex flex-wrap gap-x-2 gap-y-1 border-b border-line pb-3'}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`library-tab-${t.id}`}
              aria-controls={tab === t.id ? 'library-panel' : undefined}
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={(e) => {
                setTab(t.id);
                e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
              }}
              className={mobile ? undefined : cx('inline-flex h-10 shrink-0 items-center rounded-full px-3 text-label tracking-[-0.01em] transition-colors md:px-4 md:text-body', tab === t.id ? 'bg-sunken font-semibold text-ink' : 'text-ink-2 hover:bg-sunken/60 hover:text-ink')}
            >
              {t.label}
              {t.count ? <span className="num ml-2 text-label font-normal text-ink-3">{t.count}</span> : null}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="library-panel" aria-labelledby={`library-tab-${tab}`} className="mt-6 animate-fade max-md:mt-3" key={tab}>
          {tab === 'favorites' && <Favorites />}
          {tab === 'saved' && <Saved />}
          {tab === 'history' && <History />}
          {tab === 'youtube' && <ServiceLibrary service="youtube" />}
          {tab === 'spotify' && <ServiceLibrary service="spotify" />}
        </div>
      </div>
    </div>
  );
}
