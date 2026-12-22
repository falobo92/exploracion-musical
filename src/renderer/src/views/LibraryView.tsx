import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Disc3, ExternalLink, Heart, Pencil, Play, RefreshCw, Share, Shuffle, Sparkles, Trash2, X } from 'lucide-react';
import type { PlaylistSummary, ServiceId, Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { EMPTY_CRITERIA, describeCriteria, popularityInfo } from '@/lib/discovery';
import { plural } from '@/lib/format';
import { cx } from '@/lib/cx';
import { choiceKeys } from '@/lib/choiceKeys';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useMusicAccounts } from '@/stores/desk';
import { useAccounts } from '@/stores/accounts';
import { useExplore, type PastSearch } from '@/stores/explore';
import { countryOfTrack, useLibrary, type HistoryEntry, type SavedExploration } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi, type LibraryTab } from '@/stores/ui';
import { usePassport } from '@/hooks/useAtlas';
import { removeItem, TrackList } from '@/components/tracks';
import { Record, Sleeve } from '@/components/Record';
import { DiscoveryArt, type Mix } from '@/components/atlas/DiscoveryArt';
import { PASS_LABEL } from '@/components/PassTo';
import { Button, EmptyState, IconButton, Spinner } from '@/components/ui';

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
      <Button onClick={() => {
        useUi.getState().setView('explore');
        void useExplore.getState().surprise();
      }}>
        Al azar
      </Button>
    </div>
  );
}

const emptyArt = (icon: React.ReactNode) => <Record alt="" size={144} out={0.34} blank={icon} />;
const collection = (mix: Mix) => <div className="w-36 [transform:rotate(-6deg)]"><DiscoveryArt mix={mix} /></div>;

function ListHeader({ title, subtitle, tracks, label, children }: { title: string; subtitle?: string; tracks: Track[]; label: string; children?: React.ReactNode }) {
  const player = usePlayer.getState();
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 max-md:gap-2">
      <div className="min-w-0">
        <h2 className="kicker text-[15px]">{title}</h2>
        {subtitle && <p className="num text-[13.5px] text-ink-3">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 max-md:w-full max-md:gap-2 max-md:[&>button]:min-h-11 max-md:[&>button[aria-label]]:min-w-11">
        {children}
        {!isDesktop && (
          <IconButton size="sm" label={PASS_LABEL} disabled={!tracks.length} onClick={() => useUi.getState().openDialog('pass', label, tracks)}>
            <ExternalLink size={15} />
          </IconButton>
        )}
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

function Favorites() {
  const favorites = useLibrary((s) => s.favorites);
  if (!favorites.length)
    return (
      <EmptyState title="Aún no hay favoritas" art={collection('personal')} action={<ExploreButtons />}>
        Toca el corazón junto al título de una canción para guardarla aquí.
      </EmptyState>
    );
  return (
    <>
      <ListHeader title="Favoritas" subtitle={plural(favorites.length, 'canción', 'canciones')} tracks={favorites} label="Favoritas" />
      <TrackList tracks={favorites} label="Favoritas" menuExtra={(t) => [removeItem('Quitar de favoritas', () => useLibrary.getState().toggleFavorite(t))]} />
    </>
  );
}

/* ─────────────── Guardadas ─────────────── */

function SavedRow({ entry }: { entry: SavedExploration }) {
  const cache = useLibrary((s) => s.artistCountry);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.name);
  const commit = () => {
    if (draft.trim()) useLibrary.getState().renameExploration(entry.id, draft.trim());
    setEditing(false);
  };
  const criteria = { ...EMPTY_CRITERIA, ...entry.criteria };
  const places = [...new Set(entry.tracks.map((t) => countryOfTrack(t, cache)).filter(Boolean))]
    .slice(0, 4)
    .map((c) => countryByCode(c)?.name)
    .filter(Boolean);
  const open = () => {
    useExplore.getState().showTracks(entry.tracks, entry.name, criteria);
    useUi.getState().setView('explore');
  };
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
            className="w-full rounded-md border border-ink bg-surface px-2 py-0.5 text-[15px] text-ink outline-none max-md:text-[16px]"
          />
        ) : (
          <button type="button" onClick={open} className="display block max-w-full truncate pb-0.5 text-left text-[18px] text-ink hover:underline sm:text-[23px]">
            {entry.name}
          </button>
        )}
        <div className="truncate text-[13.5px] text-ink-3">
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
          onClick={() => {
            const removed = entry;
            useLibrary.getState().removeExploration(entry.id);
            useUi.getState().toast(`«${removed.name}» eliminada`, 'info', {
              action: { label: 'Deshacer', run: () => useLibrary.getState().restoreExploration(removed) },
            });
          }}
        >
          <Trash2 size={14} />
        </IconButton>
        <IconButton size="sm" label="Reproducir" onClick={() => usePlayer.getState().playList(entry.tracks, 0, entry.name)}>
          <Play size={14} className="fill-current" />
        </IconButton>
      </div>
    </div>
  );
}

function Saved() {
  const saved = useLibrary((s) => s.saved);
  if (!saved.length)
    return (
      <EmptyState title="Nada guardado todavía" art={collection('world')} action={<ExploreButtons />}>
        Elige «Guardar» y luego «En Atlas Sónico» para volver a una exploración con su nota y sus filtros.
      </EmptyState>
    );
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
  return (
    <>
      <div role="group" aria-label="Qué historial ver" className="mb-5 flex flex-wrap gap-1.5">
        {([['heard', 'Canciones escuchadas', heard], ['searches', 'Búsquedas', searches]] as const).map(([id, label, count]) => (
          <button key={id} type="button" aria-pressed={part === id} onClick={() => setPart(id)} className={cx('h-9 rounded-full border px-3.5 text-[14px] transition-colors max-md:h-11', part === id ? 'border-ink bg-ink text-paper' : 'border-line-2 text-ink-2 hover:border-ink-3 hover:text-ink')}>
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
  const [confirmClear, setConfirmClear] = useState(false);
  if (!searches.length)
    return (
      <EmptyState title="Sin búsquedas" art={collection('random')} action={<ExploreButtons />}>
        Lo que busques, con palabras o desde el mapa, queda aquí para volver a ello.
      </EmptyState>
    );
  const days = new Map<string, PastSearch[]>();
  for (const s of searches) days.set(dayLabel(s.at), [...(days.get(dayLabel(s.at)) ?? []), s]);
  const open = (s: PastSearch) => {
    void useExplore.getState().run({ ...EMPTY_CRITERIA, area: undefined, ...s.criteria });
    useUi.getState().setView('explore');
  };
  const forget = (s: PastSearch) => {
    useExplore.getState().forgetSearch(s.key);
    useUi.getState().toast(`«${s.title}» olvidada`, 'info', { action: { label: 'Deshacer', run: () => useExplore.getState().restoreSearch(s) } });
  };
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-[26px] text-ink">Búsquedas</h2>
        {confirmClear ? (
          <Button size="sm" variant="danger" onBlur={() => setConfirmClear(false)} onClick={() => useExplore.getState().clearSearches()}>¿Borrar todas?</Button>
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
                  <span className="block truncate text-[16px] text-ink group-hover:underline first-letter:uppercase">{s.title}</span>
                  <span className="block truncate text-[13.5px] text-ink-3">
                    {[
                      s.found !== undefined && (s.found ? plural(s.found, 'canción', 'canciones') : 'sin resultados'),
                      s.criteria.popularity !== 'any' && popularityInfo(s.criteria.popularity).label.toLowerCase(),
                      s.uses > 1 && `${s.uses} veces`,
                    ].filter(Boolean).join(', ')}
                  </span>
                </button>
                <span className="num shrink-0 text-[13px] text-ink-3">{new Date(s.at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>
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
      <EmptyState title="Sin historial" art={collection('random')} action={<ExploreButtons />}>
        Lo que escuches más de 30 segundos queda aquí, y su país se marca en el mapa.
      </EmptyState>
    );

  const all = history.map((h) => h.track);
  return (
    <>
      <ListHeader
        title="Historial"
        subtitle={`${plural(history.length, 'escucha', 'escuchas')}, música de ${plural(passport.size, 'país', 'países')}`}
        tracks={all.slice(0, 200)}
        label="Historial"
      >
        {confirmClear ? (
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              useLibrary.getState().clearHistory();
              setConfirmClear(false);
            }}
            onBlur={() => setConfirmClear(false)}
          >
            ¿Borrar todo?
          </Button>
        ) : (
          <IconButton size="sm" label="Borrar historial" onClick={() => setConfirmClear(true)}>
            <Trash2 size={15} />
          </IconButton>
        )}
      </ListHeader>
      <div className="flex flex-col gap-6">
        {groups.map((g) => (
          <section key={g.label + g.entries[0].playedAt}>
            <div className="kicker mb-1.5 mt-3 first-letter:uppercase">{g.label}</div>
            <TrackList
              tracks={g.entries.map((e) => e.track)}
              label="Historial"
              meta={(_, i) => <span className="num text-[13px] text-ink-3">{new Date(g.entries[i].playedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>}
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
  tracks: Track[] | null;
  error?: string;
}

function ServiceLibrary({ service }: { service: ServiceId }) {
  const account = useAccounts((s) => s.accounts[service]);
  const busy = useAccounts((s) => s.busy);
  const [lists, setLists] = useState<PlaylistSummary[] | null>(null);
  const linked = useMusicAccounts();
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
    setOpen({ title, tracks: null });
    load()
      .then((tracks) => id === request.current && setOpen({ title, tracks }))
      .catch((e) => id === request.current && setOpen({ title, tracks: [], error: errorMessage(e) }));
  };
  const closeList = () => {
    request.current++;
    setOpen(null);
  };

  if (!linked)
    return <EmptyState title={`${name} está en tu computador`} art={emptyArt(<Disc3 size={32} aria-hidden />)}>Tus listas se ven aquí cuando el computador está encendido, con Atlas abierto y unido a la web.</EmptyState>;
  if (!account.connected)
    return (
      <EmptyState
        title={`Conecta ${name}`}
        art={emptyArt(<Disc3 size={32} aria-hidden />)}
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
    return (
      <>
        <button type="button" onClick={closeList} className="mb-3 inline-flex items-center gap-1.5 text-[13.5px] text-ink-3 hover:text-ink">
          <ArrowLeft size={14} /> Tus listas de {name}
        </button>
        <ListHeader title={open.title} subtitle={open.tracks ? plural(open.tracks.length, 'canción', 'canciones') : 'Cargando…'} tracks={open.tracks ?? []} label={open.title}>
          {open.tracks && open.tracks.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                useExplore.getState().showTracks(open.tracks!, open.title);
                useUi.getState().setView('explore');
              }}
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
        </ListHeader>
        {open.error && <p className="text-[14px] text-danger">{open.error}</p>}
        {open.tracks ? (
          <TrackList tracks={open.tracks} label={open.title} />
        ) : (
          <div className="flex items-center gap-2 py-8 text-[14px] text-ink-3">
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
        <p className="text-[13.5px] text-ink-3">{account.name ? `Conectado como ${account.name}` : 'Conectado'}</p>
        <IconButton size="sm" label="Actualizar" onClick={() => setReload((r) => r + 1)}>
          <RefreshCw size={15} />
        </IconButton>
      </div>
      {error && <p className="text-[14px] text-danger">{error}</p>}
      {!lists && !error && (
        <div className="flex items-center gap-2 py-6 text-[14px] text-ink-3">
          <Spinner /> Leyendo tu biblioteca…
        </div>
      )}
      {/* El disco asoma poco: que no pise la carpeta de al lado. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-7 gap-y-7 [--peek:15%] max-md:grid-cols-2 max-md:gap-4">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={c.onOpen} className="group flex flex-col gap-2.5 text-left">
            <Record src={c.thumb} alt={c.title} blank={c.thumb ? undefined : <Heart size={26} aria-hidden />} />
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-medium text-ink group-hover:underline">{c.title}</div>
              {c.subtitle && <div className="truncate text-[13px] text-ink-3">{c.subtitle}</div>}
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
    <div data-scroll className="lamp h-full min-h-0 overflow-y-auto overscroll-y-contain [container:library/size]">
      <div className="mx-auto max-w-[1146px] px-5 pt-5 pb-10 md:px-9 max-md:px-4 max-md:pt-3 max-md:pb-6">
        <header className="pb-6 max-md:pb-3">
          <h1 className="display text-[clamp(40px,4vw,60px)] text-ink max-md:text-[30px]">Biblioteca</h1>
        </header>
        <div role="tablist" onKeyDown={choiceKeys} aria-label="Biblioteca" className="flex flex-wrap gap-x-2 gap-y-1 border-b border-line pb-3 max-md:grid max-md:grid-cols-6 max-md:gap-1.5 max-md:pb-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`library-tab-${t.id}`}
              aria-controls={tab === t.id ? 'library-panel' : undefined}
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              className={cx('inline-flex h-10 shrink-0 items-center rounded-full px-3 text-[14px] tracking-[-0.01em] transition-colors md:px-4 md:text-[15px] max-md:col-span-2 max-md:justify-center max-md:h-11 max-md:px-1.5 max-md:nth-[4]:col-span-3 max-md:last:col-span-3', tab === t.id ? 'bg-sunken font-semibold text-ink' : 'text-ink-2 hover:bg-sunken/60 hover:text-ink')}
            >
              {t.label}
              {t.count ? <span className="num ml-2 text-[14px] font-normal text-ink-3 max-md:ml-1 max-md:text-[12px]">{t.count}</span> : null}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="library-panel" aria-labelledby={`library-tab-${tab}`} className="mt-6 animate-fade max-md:mt-4" key={tab}>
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
