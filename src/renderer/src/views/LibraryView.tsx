import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bookmark, Compass, Heart, History as HistoryIcon, ListMusic, Pencil, Play, RefreshCw, Share, Shuffle, Trash2 } from 'lucide-react';
import type { PlaylistSummary, ServiceId, Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { EMPTY_CRITERIA, describeCriteria } from '@/lib/discovery';
import { plural } from '@/lib/format';
import { cx } from '@/lib/cx';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary, type HistoryEntry, type SavedExploration } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { usePassport } from '@/hooks/useAtlas';
import { removeItem, TrackList } from '@/components/tracks';
import { Button, Cover, EmptyState, IconButton, Spinner } from '@/components/ui';

type Tab = 'favorites' | 'saved' | 'history' | 'youtube' | 'spotify';

function ExploreButton() {
  return (
    <Button variant="primary" icon={<Compass size={16} />} onClick={() => useUi.getState().setView('explore')}>
      Explorar música
    </Button>
  );
}

function ListHeader({ title, subtitle, tracks, label, children }: { title: string; subtitle?: string; tracks: Track[]; label: string; children?: React.ReactNode }) {
  const player = usePlayer.getState();
  return (
    <div className="mb-2 flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
      <div className="min-w-0">
        <h2 className="text-[15px] font-medium text-ink">{title}</h2>
        {subtitle && <p className="text-[12.5px] text-ink-3">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-1.5">
        {children}
        <IconButton size="sm" label="Exportar" disabled={!tracks.length} onClick={() => useUi.getState().openDialog('export', label, tracks)}>
          <Share size={15} />
        </IconButton>
        <IconButton size="sm" label="Aleatorio" disabled={!tracks.length} onClick={() => player.playList(shuffle(tracks), 0, label)}>
          <Shuffle size={15} />
        </IconButton>
        <Button variant="primary" size="sm" disabled={!tracks.length} icon={<Play size={13} className="fill-current" />} onClick={() => player.playList(tracks, 0, label)}>
          Reproducir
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
      <EmptyState title="Aún no hay favoritas" icon={<Heart size={28} />} action={<ExploreButton />}>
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
    <div className="group flex items-center gap-4 border-b border-line py-3">
      <button type="button" onClick={open} className="grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-md" aria-label={`Abrir ${entry.name}`}>
        {Array.from({ length: 4 }, (_, i) => entry.tracks[i]).map((t, i) =>
          t ? <Cover key={t.id} src={t.thumbnail} alt="" size={22} rounded="rounded-none" /> : <div key={i} className="size-[22px] bg-sunken" />,
        )}
      </button>
      <div className="min-w-0 flex-1">
        {editing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="w-full rounded-md border border-accent bg-surface px-2 py-0.5 text-[14px] text-ink outline-none"
          />
        ) : (
          <button type="button" onClick={open} className="block max-w-full truncate text-left text-[14px] font-medium text-ink hover:text-accent">
            {entry.name}
          </button>
        )}
        <div className="truncate text-[12.5px] text-ink-3">
          {[
            plural(entry.tracks.length, 'canción', 'canciones'),
            new Date(entry.createdAt).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }),
            describeCriteria(criteria),
            places.join(', '),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
      <div className="flex shrink-0 items-center opacity-60 transition-opacity group-hover:opacity-100">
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
      <EmptyState title="Nada guardado todavía" icon={<Bookmark size={28} />} action={<ExploreButton />}>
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

function History() {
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
      <EmptyState title="Sin historial" icon={<HistoryIcon size={28} />} action={<ExploreButton />}>
        Lo que escuches más de 30 segundos queda aquí, y su país se marca en el mapa.
      </EmptyState>
    );

  const all = history.map((h) => h.track);
  return (
    <>
      <ListHeader
        title="Historial"
        subtitle={`${plural(history.length, 'escucha', 'escuchas')} · música de ${plural(passport.size, 'país', 'países')}`}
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
            <div className="kicker mb-1 mt-3 first-letter:uppercase">{g.label}</div>
            <TrackList
              tracks={g.entries.map((e) => e.track)}
              label="Historial"
              header={false}
              meta={(_, i) => <span className="text-[12px] text-ink-3">{new Date(g.entries[i].playedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</span>}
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
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenList | null>(null);
  const [reload, setReload] = useState(0);
  const name = service === 'youtube' ? 'YouTube Music' : 'Spotify';

  useEffect(() => {
    if (!isDesktop || !account.connected) return;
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

  const openList = (title: string, load: () => Promise<Track[]>) => {
    setOpen({ title, tracks: null });
    load()
      .then((tracks) => setOpen({ title, tracks }))
      .catch((e) => setOpen({ title, tracks: [], error: errorMessage(e) }));
  };

  if (!isDesktop)
    return <EmptyState title={`${name} está en la app de escritorio`}>En el navegador no se usan cuentas. Abre Atlas Sónico en el escritorio para ver tus listas.</EmptyState>;
  if (!account.connected)
    return (
      <EmptyState
        title={`Conecta ${name}`}
        icon={<ListMusic size={28} />}
        action={
          <Button variant="primary" disabled={busy === service} onClick={() => void useAccounts.getState().login(service)}>
            {busy === service ? 'Esperando el inicio de sesión…' : `Iniciar sesión en ${name}`}
          </Button>
        }
      >
        Se abre la página oficial de {name}. La sesión queda guardada solo en este equipo, sin claves de API.
      </EmptyState>
    );

  if (open) {
    return (
      <>
        <button type="button" onClick={() => setOpen(null)} className="mb-3 inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">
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
              Abrir en Explorar
            </Button>
          )}
        </ListHeader>
        {open.error && <p className="text-[13px] text-danger">{open.error}</p>}
        {open.tracks ? (
          <TrackList tracks={open.tracks} label={open.title} />
        ) : (
          <div className="flex items-center gap-2 py-8 text-[13px] text-ink-3">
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
      subtitle: [l.author, l.count].filter(Boolean).join(' · '),
      thumb: l.thumbnail,
      onOpen: () => openList(l.title, () => (service === 'youtube' ? bridge.ytm.playlistTracks(l.id, 300) : bridge.spotify.playlistTracks(l.id, 300))),
    });
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-[12.5px] text-ink-3">{account.name ? `Conectado como ${account.name}` : 'Conectado'}</p>
        <IconButton size="sm" label="Actualizar" onClick={() => setReload((r) => r + 1)}>
          <RefreshCw size={15} />
        </IconButton>
      </div>
      {error && <p className="text-[13px] text-danger">{error}</p>}
      {!lists && !error && (
        <div className="flex items-center gap-2 py-6 text-[13px] text-ink-3">
          <Spinner /> Leyendo tu biblioteca…
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-6">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={c.onOpen} className="group flex flex-col gap-2 text-left">
            <div className="aspect-square w-full overflow-hidden rounded-lg bg-sunken">
              {c.thumb ? (
                <img src={c.thumb} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
              ) : (
                <div className="grid size-full place-items-center bg-accent/10 font-display text-[40px] text-accent">♥</div>
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-ink group-hover:text-accent">{c.title}</div>
              {c.subtitle && <div className="truncate text-[12px] text-ink-3">{c.subtitle}</div>}
            </div>
          </button>
        ))}
      </div>
    </>
  );
}

export function LibraryView() {
  const [tab, setTab] = useState<Tab>('favorites');
  const favorites = useLibrary((s) => s.favorites.length);
  const saved = useLibrary((s) => s.saved.length);
  const history = useLibrary((s) => s.history.length);
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'favorites', label: 'Favoritas', count: favorites },
    { id: 'saved', label: 'Guardadas', count: saved },
    { id: 'history', label: 'Historial', count: history },
    { id: 'youtube', label: 'YouTube Music' },
    { id: 'spotify', label: 'Spotify' },
  ];
  return (
    <div data-scroll className="h-full overflow-y-auto [container:library/size]">
      <div className="mx-auto max-w-[1100px] px-5 py-6 sm:px-8 sm:pt-8">
        <h1 className="font-display text-[44px] leading-none text-ink">Biblioteca</h1>
        <div role="tablist" aria-label="Biblioteca" className="mt-5 flex flex-wrap gap-x-1.5 gap-y-2 border-b border-line pb-4 sm:gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cx('inline-flex h-9 shrink-0 items-center rounded-full border px-3 text-[13px] font-medium transition-colors sm:px-4', tab === t.id ? 'border-accent/30 bg-accent/10 text-accent' : 'border-line bg-surface text-ink-2 hover:border-line-2 hover:text-ink')}
            >
              {t.label}
              {t.count ? <span className="ml-1.5 text-[12px] font-normal text-ink-3">{t.count}</span> : null}
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label} className="mt-6 animate-fade" key={tab}>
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
