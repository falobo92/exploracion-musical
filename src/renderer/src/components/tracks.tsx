import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, Earth, Ellipsis, ExternalLink, Heart, ListEnd, ListStart, Play, Radio, Search, Sparkles, ThumbsUp, Trash2 } from 'lucide-react';
import type { Track } from '@shared/types';
import { formatDuration, normalize } from '@shared/text';
import { countryByCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { trackUrl } from '@/lib/export';
import { formatViews } from '@/lib/format';
import { bridge, errorMessage, isDesktop } from '@/platform/bridge';
import { useAccounts } from '@/stores/accounts';
import { useExplore } from '@/stores/explore';
import { artistKey, countryOfTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { Cover, Equalizer, IconButton, Menu, type MenuItem } from './ui';

export function trackMenuItems(track: Track, extra: MenuItem[] = []): MenuItem[] {
  const player = usePlayer.getState();
  const ui = useUi.getState();
  const library = useLibrary.getState();
  const yt = useAccounts.getState().accounts.youtube;
  const fav = library.isFavorite(track.id);
  const country = countryOfTrack(track, library.artistCountry);
  const artist = track.artist.split(',')[0];
  return [
    { label: 'Reproducir ahora', icon: <Play size={15} />, onSelect: () => player.playTrack(track) },
    { label: 'Reproducir a continuación', icon: <ListStart size={15} />, onSelect: () => player.enqueue([track], 'next') },
    { label: 'Añadir a la cola', icon: <ListEnd size={15} />, onSelect: () => player.enqueue([track], 'end') },
    { label: 'Radio a partir de esta', icon: <Radio size={15} />, onSelect: () => void player.startRadio(track), disabled: !isDesktop },
    {
      label: fav ? 'Quitar de favoritas' : 'Guardar en favoritas',
      icon: <Heart size={15} className={fav ? 'fill-accent text-accent' : ''} />,
      onSelect: () => {
        const added = useLibrary.getState().toggleFavorite(track);
        ui.toast(added ? 'Guardada en favoritas' : 'Quitada de favoritas', 'success');
      },
      divider: true,
    },
    {
      label: 'Me gusta en YouTube Music',
      icon: <ThumbsUp size={15} />,
      disabled: !isDesktop || !yt.connected || !track.videoId,
      onSelect: () =>
        void bridge.ytm
          .rate(track.videoId!, 'like')
          .then(() => ui.toast('Marcada como «Me gusta» en tu YouTube Music', 'success'))
          .catch((e) => ui.toast(errorMessage(e), 'error')),
    },
    {
      label: 'Sobre la canción y curiosidades',
      icon: <Sparkles size={15} />,
      onSelect: () => ui.showInfo(track),
    },
    {
      label: `Más como ${artist}`,
      icon: <Search size={15} />,
      onSelect: () => {
        ui.setView('explore');
        void useExplore.getState().run({ text: `música parecida a ${artist}`, countryCode: '', scene: '' });
      },
    },
    {
      label: country ? `Ver ${countryByCode(country)?.name ?? country} en el mapa` : 'País desconocido',
      icon: <Earth size={15} />,
      disabled: !country,
      onSelect: () => {
        ui.setMapCountry(country!);
        ui.setView('map');
      },
    },
    { label: 'Abrir en YouTube Music', icon: <ExternalLink size={15} />, onSelect: () => void bridge.system.openExternal(trackUrl(track)), divider: true },
    {
      label: track.spotifyUri ? 'Abrir en Spotify' : 'Buscar en Spotify',
      icon: <ExternalLink size={15} />,
      onSelect: () => void bridge.spotify.open(track.spotifyUri ? { uri: track.spotifyUri } : { query: `${track.artist} ${track.title}` }).catch((e) => ui.toast(errorMessage(e), 'error')),
    },
    {
      label: 'Copiar enlace',
      icon: <Copy size={15} />,
      onSelect: () =>
        void navigator.clipboard
          .writeText(trackUrl(track))
          .then(() => ui.toast('Enlace copiado', 'success'))
          .catch(() => ui.toast('No pude copiar el enlace', 'error')),
    },
    ...extra,
  ];
}

export function removeItem(label: string, onSelect: () => void): MenuItem {
  return { label, icon: <Trash2 size={15} />, onSelect, danger: true, divider: true };
}

interface RowProps {
  track: Track;
  index: number;
  active: boolean;
  playing: boolean;
  favorite: boolean;
  country?: string;
  /** El país está comprobado (no es solo el de la búsqueda). */
  countrySure?: boolean;
  onPlay: (track: Track) => void;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  meta?: ReactNode;
}

const TrackRow = memo(function TrackRow({ track, index, active, playing, favorite, country, countrySure = true, onPlay, menuExtra, meta }: RowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const resolvable = Boolean(track.videoId) || isDesktop;
  const placeName = countryByCode(country)?.name;
  const place = placeName && !countrySure ? `${placeName}?` : placeName;
  const cityLabel = track.city && (!placeName || !normalize(placeName).includes(normalize(track.city))) ? track.city : undefined;
  const placeTitle = placeName && !countrySure
    ? `País sin verificar${cityLabel ? ` (${cityLabel})` : ''}: es el de la búsqueda, no se pudo comprobar el del artista`
    : cityLabel
      ? `${placeName ? `${placeName} · ` : ''}${cityLabel}`
      : undefined;
  const why = track.origin === 'ai' && track.note && !track.note.startsWith('Búsqueda') ? track.note : undefined;

  return (
    <div
      role="row"
      tabIndex={0}
      data-track-id={track.id}
      title={track.note && !why ? track.note : undefined}
      onDoubleClick={(event) => {
        if (resolvable && !(event.target as HTMLElement).closest('button')) onPlay(track);
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === 'Enter' && resolvable) onPlay(track);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cx(
        'group relative grid items-center gap-2 border-b border-line px-1 py-2.5 transition-colors last:border-b-0 @lg:gap-3.5',
        'grid-cols-[40px_minmax(0,1fr)_auto] @lg:grid-cols-[24px_40px_minmax(0,1fr)_auto] @2xl:grid-cols-[28px_40px_minmax(0,1fr)_120px_64px_44px_auto]',
        active ? 'bg-accent/[0.08]' : 'hover:bg-sunken/70 focus-visible:bg-sunken/70',
      )}
    >
      <button
        type="button"
        onClick={() => onPlay(track)}
        disabled={!resolvable}
        aria-label={`Reproducir ${track.title}`}
        className="num hidden h-8 place-items-center text-[12px] text-ink-3 @lg:grid"
      >
        <span className={cx(active ? 'hidden' : 'group-hover:hidden')}>{index + 1}</span>
        {active ? playing ? <Equalizer /> : <Play size={14} className="fill-accent text-accent" /> : <Play size={14} className="hidden fill-ink text-ink group-hover:block" />}
      </button>
      <button
        type="button"
        onClick={() => onPlay(track)}
        disabled={!resolvable}
        tabIndex={-1}
        aria-label={`Escuchar ${track.title}`}
        className="relative rounded-md"
      >
        <Cover src={track.thumbnail} alt={`${track.artist} ${track.title}`} size={40} />
        {active && playing && <span className="absolute inset-0 grid place-items-center rounded-md bg-black/65 @lg:hidden"><Equalizer /></span>}
      </button>
      <div className="min-w-0">
        <button
          type="button"
          className={cx('block max-w-full truncate text-left text-[14px] font-medium enabled:hover:text-accent', active && 'text-accent')}
          title={track.title}
          onClick={() => onPlay(track)}
          disabled={!resolvable}
        >
          {track.title}
        </button>
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] text-ink-2">
          <span className="truncate">{track.artist}</span>
          {track.year && (
            <span className="num shrink-0 text-ink-3" title={track.estimatedYear ? 'Año sugerido por la IA, sin confirmar en el catálogo' : undefined}>
              · {track.year}{track.estimatedYear ? '?' : ''}
            </span>
          )}
          {place && (
            <span className="max-w-[42%] shrink-0 truncate text-ink-3 @max-[380px]:hidden @2xl:hidden" title={placeTitle}>
              · {place}
            </span>
          )}
        </div>
        {meta ?? (
          <>
            {track.about && <div className="mt-0.5 line-clamp-1 text-[12.5px] text-ink-3">{track.about}</div>}
            {why && <div className="mt-0.5 line-clamp-2 font-serif text-[13px] italic leading-snug text-ink-2">{why}</div>}
          </>
        )}
      </div>
      <div className={cx('hidden truncate text-[13px] @2xl:block', countrySure ? 'text-ink-3' : 'text-ink-3/60')} title={placeTitle}>
        {place ?? ''}
      </div>
      <div className="num hidden text-right text-[12.5px] text-ink-3 @2xl:block" title={track.views !== undefined ? `${track.views.toLocaleString('es')} reproducciones en YouTube` : undefined}>
        {formatViews(track.views)}
      </div>
      <div className="num hidden text-right text-[12.5px] text-ink-3 @2xl:block">{formatDuration(track.durationSec)}</div>
      <div className="flex items-center">
        <IconButton
          size="sm"
          label={favorite ? 'Quitar de favoritas' : 'Guardar en favoritas'}
          onClick={() => useLibrary.getState().toggleFavorite(track)}
          className={cx(!favorite && 'text-ink-3')}
        >
          <Heart size={15} className={favorite ? 'fill-accent text-accent' : ''} />
        </IconButton>
        <IconButton ref={moreRef} size="sm" label="Más opciones" onClick={() => setMenuOpen((o) => !o)} active={menuOpen}>
          <Ellipsis size={16} />
        </IconButton>
        <Menu anchor={moreRef.current} open={menuOpen} onClose={() => setMenuOpen(false)} items={menuOpen ? trackMenuItems(track, menuExtra?.(track, index)) : []} />
      </div>
    </div>
  );
});

export function TrackList({
  tracks,
  label,
  menuExtra,
  meta,
  className,
  header = true,
}: {
  tracks: Track[];
  /** Nombre de la cola cuando se reproduce desde esta lista. */
  label: string;
  menuExtra?: (track: Track, index: number) => MenuItem[];
  meta?: (track: Track, index: number) => ReactNode;
  className?: string;
  header?: boolean;
}) {
  const current = usePlayer((s) => s.queue[s.index]?.id);
  const status = usePlayer((s) => s.state.status);
  const favorites = useLibrary((s) => s.favorites);
  const cache = useLibrary((s) => s.artistCountry);
  const favIds = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const onPlay = useCallback((track: Track) => usePlayer.getState().playTrack(track, tracks, label), [tracks, label]);

  return (
    <div role="table" className={cx('@container flex flex-col', className)}>
      {header && (
        <div role="row" className="kicker hidden grid-cols-[28px_40px_minmax(0,1fr)_120px_64px_44px_auto] gap-3.5 border-b border-line px-1 pb-2 @2xl:grid">
          <span className="text-center">#</span>
          <span />
          <span>Canción</span>
          <span>Lugar</span>
          <span className="text-right" title="Reproducciones en YouTube">Escuchas</span>
          <span className="text-right">Dur.</span>
          <span className="w-16" />
        </div>
      )}
      {tracks.map((track, i) => (
        <TrackRow
          key={`${track.id}-${i}`}
          track={track}
          index={i}
          active={current === track.id}
          playing={current === track.id && (status === 'playing' || status === 'buffering')}
          favorite={favIds.has(track.id)}
          country={countryOfTrack(track, cache)}
          countrySure={Boolean(track.countryCode || cache[artistKey(track.artist)])}
          onPlay={onPlay}
          menuExtra={menuExtra}
          meta={meta?.(track, i)}
        />
      ))}
    </div>
  );
}
