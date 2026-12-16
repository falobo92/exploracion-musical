import { useEffect, useState } from 'react';
import { ChevronLeft, Download, FolderOpen, Heart, ListEnd, Pencil, Play, RefreshCw, Save, Shuffle, ThumbsUp, Trash2 } from 'lucide-react';
import type { PlaylistSummary, ServiceId, Track } from '@shared/types';
import { shuffle } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { describeCriteria } from '@/lib/discovery';
import { cx } from '@/lib/cx';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { countryOfTrack, useLibrary, type SavedExploration } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { removeItem, TrackList } from '@/components/tracks';
import { Button, Cover, EmptyState, IconButton, SectionTitle, Sonar } from '@/components/ui';

type Tab = 'favorites' | 'saved' | 'youtube' | 'spotify';

function ListActions({ tracks, label }: { tracks: Track[]; label: string }) {
  const player = usePlayer.getState();
  return (
    <>
      <Button variant="primary" size="sm" disabled={!tracks.length} icon={<Play size={14} className="fill-abyss" />} onClick={() => player.playList(tracks, 0, label)}>
        Reproducir
      </Button>
      <IconButton size="sm" label="Aleatorio" disabled={!tracks.length} onClick={() => player.playList(shuffle(tracks), 0, label)}>
        <Shuffle size={15} />
      </IconButton>
      <IconButton size="sm" label="Añadir a la cola" disabled={!tracks.length} onClick={() => player.enqueue(tracks, 'end')}>
        <ListEnd size={15} />
      </IconButton>
      <IconButton size="sm" label="Guardar como lista" disabled={!tracks.length} onClick={() => useUi.getState().openDialog('save', label, tracks)}>
        <Save size={15} />
      </IconButton>
      <IconButton size="sm" label="Exportar" disabled={!tracks.length} onClick={() => useUi.getState().openDialog('export', label, tracks)}>
        <Download size={15} />
      </IconButton>
    </>
  );
}

function Favorites() {
  const favorites = useLibrary((s) => s.favorites);
  if (!favorites.length)
    return (
      <EmptyState icon={<Heart size={22} />} title="Aún no hay favoritas">
        Toca el corazón en cualquier canción (o pulsa <span className="font-mono text-foam">L</span> mientras suena) y quedará aquí, en este equipo.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <SectionTitle kicker={`${favorites.length} canciones`} title="Favoritas">
        <ListActions tracks={favorites} label="Favoritas" />
      </SectionTitle>
      <TrackList tracks={favorites} label="Favoritas" menuExtra={(t) => [removeItem('Quitar de favoritas', () => useLibrary.getState().toggleFavorite(t))]} />
    </div>
  );
}

function SavedCard({ entry }: { entry: SavedExploration }) {
  const cache = useLibrary((s) => s.artistCountry);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.name);
  const commit = () => {
    if (draft.trim()) useLibrary.getState().renameExploration(entry.id, draft.trim());
    setEditing(false);
  };
  const flags = [...new Set(entry.tracks.map((t) => countryOfTrack(t, cache)).filter(Boolean))].slice(0, 8);
  return (
    <div className="group flex flex-col gap-3 rounded-2xl border border-kelp/60 bg-deep/50 p-4 transition-colors hover:border-sonar/40">
      <div className="flex items-start gap-3">
        <div className="grid grid-cols-2 gap-0.5 overflow-hidden rounded-lg">
          {entry.tracks.slice(0, 4).map((t) => (
            <Cover key={t.id} src={t.thumbnail} alt={`${t.artist} ${t.title}`} size={26} rounded="rounded-none" />
          ))}
        </div>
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
              className="w-full rounded-md border border-sonar/60 bg-hull px-2 py-0.5 text-[14px] font-semibold outline-none"
            />
          ) : (
            <h3 className="truncate text-[14px] font-semibold">{entry.name}</h3>
          )}
          <div className="font-mono text-[10.5px] text-fog">
            {entry.tracks.length} pistas · {new Date(entry.createdAt).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })}
          </div>
          <div className="mt-1 truncate text-[12px] text-mist">{describeCriteria(entry.criteria)}</div>
        </div>
      </div>
      {flags.length > 0 && <div className="flex gap-1 text-[15px] leading-none">{flags.map((c) => <span key={c} title={countryByCode(c)?.name}>{countryByCode(c)?.flag}</span>)}</div>}
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="primary" icon={<Play size={13} className="fill-abyss" />} onClick={() => usePlayer.getState().playList(entry.tracks, 0, entry.name)}>
          Reproducir
        </Button>
        <Button
          size="sm"
          icon={<FolderOpen size={13} />}
          onClick={() => {
            useExplore.getState().showTracks(entry.tracks, entry.name, entry.criteria);
            useUi.getState().setView('explore');
          }}
        >
          Abrir
        </Button>
        <span className="flex-1" />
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
              action: { label: 'Deshacer', run: () => useLibrary.setState({ saved: [removed, ...useLibrary.getState().saved] }) },
            });
          }}
        >
          <Trash2 size={14} />
        </IconButton>
      </div>
    </div>
  );
}

function Saved() {
  const saved = useLibrary((s) => s.saved);
  if (!saved.length)
    return (
      <EmptyState icon={<Save size={22} />} title="Sin exploraciones guardadas">
        Cuando una exploración te guste, usa «Guardar» y elige «En Atlas Sónico». Quedan aquí con sus filtros para volver a ellas.
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <SectionTitle kicker={`${saved.length} guardadas`} title="Exploraciones" />
      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {saved.map((s) => (
          <SavedCard key={s.id} entry={s} />
        ))}
      </div>
    </div>
  );
}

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
    return (
      <EmptyState title={`Tu ${name} vive en la app de escritorio`}>
        En el modo navegador no se usan cuentas. Abre Atlas Sónico en el escritorio para ver tus listas.
      </EmptyState>
    );
  if (!account.connected)
    return (
      <EmptyState
        title={`Conecta ${name}`}
        action={
          <Button variant="primary" disabled={busy === service} onClick={() => void useAccounts.getState().login(service)}>
            {busy === service ? 'Esperando inicio de sesión…' : `Iniciar sesión en ${name}`}
          </Button>
        }
      >
        Se abre la página oficial de {name}; tu sesión queda guardada solo en este equipo. No se usa ninguna clave de API.
      </EmptyState>
    );

  if (open) {
    return (
      <div className="flex flex-col gap-3">
        <button type="button" onClick={() => setOpen(null)} className="label-mono flex items-center gap-1 self-start hover:text-sonar">
          <ChevronLeft size={13} /> Tus listas de {name}
        </button>
        <SectionTitle kicker={open.tracks ? `${open.tracks.length} canciones` : 'Cargando'} title={open.title}>
          {open.tracks && <ListActions tracks={open.tracks} label={open.title} />}
          {open.tracks && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                useExplore.getState().showTracks(open.tracks!, open.title);
                useUi.getState().setView('explore');
              }}
            >
              Ver en el mapa
            </Button>
          )}
        </SectionTitle>
        {open.error && <p className="text-[13px] text-coral">{open.error}</p>}
        {open.tracks ? (
          <TrackList tracks={open.tracks} label={open.title} />
        ) : (
          <div className="flex items-center gap-2 py-8 font-mono text-[12px] text-mist">
            <Sonar /> Leyendo la lista…
          </div>
        )}
      </div>
    );
  }

  const cards: Array<{ key: string; title: string; subtitle?: string; thumb?: string; icon?: React.ReactNode; onOpen: () => void }> = [];
  if (service === 'youtube') {
    cards.push({ key: 'LM', title: 'Canciones que te gustan', subtitle: 'YouTube Music', icon: <ThumbsUp size={22} />, onOpen: () => openList('Canciones que te gustan', () => bridge.ytm.likedSongs(300)) });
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
    <div className="flex flex-col gap-3">
      <SectionTitle kicker={account.name ? `Conectado como ${account.name}` : 'Conectado'} title={`Tus listas de ${name}`}>
        <IconButton size="sm" label="Actualizar" onClick={() => setReload((r) => r + 1)}>
          <RefreshCw size={15} />
        </IconButton>
      </SectionTitle>
      {error && <p className="text-[13px] text-coral">{error}</p>}
      {!lists && !error && (
        <div className="flex items-center gap-2 py-6 font-mono text-[12px] text-mist">
          <Sonar /> Leyendo tu biblioteca…
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        {cards.map((c) => (
          <button key={c.key} type="button" onClick={c.onOpen} className="group flex flex-col gap-2 rounded-2xl border border-transparent p-2 text-left transition-colors hover:border-kelp hover:bg-hull/60">
            <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-reef">
              {c.thumb ? (
                <img src={c.thumb} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-105" />
              ) : (
                <div className="grid size-full place-items-center bg-[radial-gradient(circle_at_30%_20%,rgb(13_223_242/0.35),transparent_60%)] text-sonar">{c.icon}</div>
              )}
              <span className="absolute bottom-2 right-2 grid size-9 translate-y-2 place-items-center rounded-full bg-sonar text-abyss opacity-0 shadow-glow transition-all group-hover:translate-y-0 group-hover:opacity-100">
                <Play size={15} className="ml-0.5 fill-abyss" />
              </span>
            </div>
            <div className="min-w-0 px-0.5">
              <div className="truncate text-[13px] font-medium">{c.title}</div>
              {c.subtitle && <div className="truncate text-[11.5px] text-fog">{c.subtitle}</div>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function LibraryView() {
  const [tab, setTab] = useState<Tab>('favorites');
  const favorites = useLibrary((s) => s.favorites.length);
  const saved = useLibrary((s) => s.saved.length);
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'favorites', label: 'Favoritas', count: favorites },
    { id: 'saved', label: 'Exploraciones', count: saved },
    { id: 'youtube', label: 'YouTube Music' },
    { id: 'spotify', label: 'Spotify' },
  ];
  return (
    <div data-scroll className="h-full overflow-y-auto p-4 md:p-6">
      <div className="label-mono mb-2">Biblioteca</div>
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-kelp/50">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cx('relative shrink-0 px-3 pb-3 pt-1 text-[14px] transition-colors', tab === t.id ? 'text-foam' : 'text-fog hover:text-mist')}
          >
            {t.label}
            {t.count ? <span className="ml-1.5 font-mono text-[11px] text-fog">{t.count}</span> : null}
            {tab === t.id && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-sonar shadow-[0_0_10px_rgb(13_223_242)]" />}
          </button>
        ))}
      </div>
      <div className="animate-rise" key={tab}>
        {tab === 'favorites' && <Favorites />}
        {tab === 'saved' && <Saved />}
        {tab === 'youtube' && <ServiceLibrary service="youtube" />}
        {tab === 'spotify' && <ServiceLibrary service="spotify" />}
      </div>
    </div>
  );
}
